/**
 * Runtime data supply for ONE data-parallel replica, as a deterministic discrete-event simulation,
 * plus the stream-shuffle / resume-state model used by the same lab.
 *
 * Pipeline (teaching model, not a model of any particular library):
 *
 *   remote storage ──fetch──▶ loader worker ──decode / tokenize / collate (CPU)──▶ bounded batch queue
 *        ──host-to-device copy──▶ GPU consumes one batch per step for a fixed compute time
 *
 * Units: time in ms, sizes in MB, bandwidth in MB/s, rates in batches/s.
 *
 * Resources and how they are shared
 * - Request latency: each batch needs `requestsPerBatch` sequential requests. With more than
 *   `contentionLimit` workers in the request phase at once, every one of them progresses at
 *   `contentionLimit / n` of full speed (storage-side throttling).
 * - Read bandwidth: all concurrent transfers share `bandwidthMBps` equally.
 * - CPU: a decoding worker uses one core. With more decoding workers than cores, each gets `cores / n` of a core.
 * - Batch queue: at most `capacity` finished batches. A worker holding a finished batch while the queue is
 *   full is blocked (back-pressure) and starts no new work.
 * - Host-to-device copy: with `pinned` the copy of the next batch overlaps GPU compute (one staged batch on
 *   the device); without it the copy runs in the training loop and the GPU waits for it.
 */
import { shuffled } from './mix';
import { Rng, seedFrom } from './rng';

export interface LoaderConfig {
  /** Mean latency of one storage request (time to first byte), ms. */
  requestLatencyMs: number;
  /** Requests needed for one batch: many for small files, few for large shards. Bytes per batch stay the same. */
  requestsPerBatch: number;
  /**
   * Tail share of the latency, 0…1. A request costs `latency × (1 − jitter + jitter × X)` where X is
   * TAIL_FACTOR with probability 1/TAIL_FACTOR and 0 otherwise, so the mean is unchanged and only the spread grows.
   */
  jitter: number;
  /** Read bandwidth shared by all concurrent transfers of this replica, MB/s. */
  bandwidthMBps: number;
  /** Compressed size of one batch on storage, MB. */
  batchMB: number;
  /** Probability that a batch is served from the local cache (no request latency, no remote bandwidth). */
  cacheHitRate: number;
  /** Time to read one batch from the local cache, ms. */
  localReadMs: number;
  /** Loader worker processes. */
  workers: number;
  /** CPU cores available to the loader workers. */
  cores: number;
  /** CPU time to decompress, decode, tokenize-if-needed and collate one batch on one core, ms. */
  decodeMs: number;
  /** Concurrent requests the storage serves at full speed. */
  contentionLimit: number;
  /** Batch-queue (prefetch) capacity, batches. */
  capacity: number;
  /** Pinned host memory with an overlapped (non-blocking) host-to-device copy. */
  pinned: boolean;
  /** Host-to-device copy time of one batch, ms. */
  h2dMs: number;
  /** GPU compute time of one step, ms. Fixed: this model does not simulate the model's forward/backward. */
  stepMs: number;
  /** Steps to simulate. */
  steps: number;
  /** Resident memory of one worker process excluding the batch it is building, MB. */
  workerMemMB: number;
  seed: number;
}

export const TAIL_FACTOR = 20;
export const MAX_EVENTS = 5000;

export const LOADER_BOUNDS: Record<keyof Omit<LoaderConfig, 'pinned'>, [number, number]> = {
  requestLatencyMs: [0, 500],
  requestsPerBatch: [1, 64],
  jitter: [0, 1],
  bandwidthMBps: [1, 5000],
  batchMB: [0.1, 512],
  cacheHitRate: [0, 1],
  localReadMs: [0, 100],
  workers: [1, 32],
  cores: [1, 64],
  decodeMs: [1, 2000],
  contentionLimit: [1, 64],
  capacity: [1, 64],
  h2dMs: [0, 200],
  stepMs: [1, 2000],
  steps: [1, 300],
  workerMemMB: [0, 8192],
  seed: [0, 0xffffffff],
};

/** Default: slightly under-supplied by request latency, so the first run already shows data waits. */
export const DEFAULT_LOADER: LoaderConfig = {
  requestLatencyMs: 20,
  requestsPerBatch: 8,
  jitter: 0.3,
  bandwidthMBps: 200,
  batchMB: 16,
  cacheHitRate: 0,
  localReadMs: 4,
  workers: 3,
  cores: 8,
  decodeMs: 120,
  contentionLimit: 16,
  capacity: 4,
  pinned: true,
  h2dMs: 10,
  stepMs: 100,
  steps: 60,
  workerMemMB: 512,
  seed: 7,
};

const INT_KEYS = new Set(['requestsPerBatch', 'workers', 'cores', 'contentionLimit', 'capacity', 'steps', 'seed']);

/** Fill in defaults and clamp every parameter to its supported range. */
export function normalizeLoader(p: Partial<LoaderConfig> = {}): LoaderConfig {
  const out = { ...DEFAULT_LOADER, ...p } as LoaderConfig;
  for (const [k, [lo, hi]] of Object.entries(LOADER_BOUNDS) as [keyof typeof LOADER_BOUNDS, [number, number]][]) {
    let v = Number(out[k]);
    if (!Number.isFinite(v)) v = DEFAULT_LOADER[k];
    if (INT_KEYS.has(k)) v = Math.round(v);
    out[k] = Math.min(hi, Math.max(lo, v));
  }
  out.pinned = !!out.pinned;
  return out;
}

/* ---------- analytic steady state ---------- */

export type Bound = 'workers' | 'cpu' | 'bandwidth' | 'requests';

export interface Capacity {
  /** Hard upper bounds on the production rate, batches/s, one per resource. */
  bounds: Record<Bound, number>;
  /** min of the bounds, batches/s. No setting of the other parameters can beat it. */
  boundPerSec: number;
  binding: Bound;
  /**
   * Estimated steady-state production rate with all workers busy, batches/s: approximate mean-value
   * analysis of the closed network "W workers cycling through requests → link → CPU". At most `boundPerSec`.
   */
  estimatePerSec: number;
  /** What the GPU can consume when never starved, batches/s. */
  demandPerSec: number;
  /** Time of one consumption cycle, ms. */
  cycleMs: number;
  /** Estimate below demand: the GPU starves in steady state however large the buffer is. */
  underSupplied: boolean;
  /** Mean time one worker needs per batch when it shares nothing, ms. */
  soloFetchMs: number;
  soloBatchMs: number;
}

/**
 * Steady-state production capacity from mean service times.
 *
 * Hard bounds (h = cache hit rate, t_fetch = h · t_local + (1 − h)(requests · latency + batchMB / B)):
 *   workers:   W / (t_fetch + t_decode)                    every worker busy, nothing shared
 *   cpu:       cores / t_decode
 *   bandwidth: B / ((1 − h) · batchMB)
 *   requests:  contentionLimit / ((1 − h) · requests · latency)
 *
 * Estimate: Schweitzer's approximate mean-value analysis with W circulating workers. A station with m
 * servers is treated as a single queue with service time S/m plus a fixed delay S(m − 1)/m (Seidmann's
 * approximation), or as a pure delay when W ≤ m. The estimate assumes workers are not synchronised; a run
 * without jitter, where all workers hit the link at the same instant, is slower than the estimate.
 */
export function steadyCapacity(p: Partial<LoaderConfig> = {}): Capacity {
  const c = normalizeLoader(p);
  const miss = 1 - c.cacheHitRate;
  const latMs = c.requestsPerBatch * c.requestLatencyMs;
  const xferMs = (c.batchMB / c.bandwidthMBps) * 1000;
  const soloFetchMs = c.cacheHitRate * c.localReadMs + miss * (latMs + xferMs);
  const soloBatchMs = soloFetchMs + c.decodeMs;
  const bounds: Record<Bound, number> = {
    workers: (c.workers / soloBatchMs) * 1000,
    cpu: (c.cores / c.decodeMs) * 1000,
    bandwidth: miss > 0 ? c.bandwidthMBps / (miss * c.batchMB) : Infinity,
    requests: miss > 0 && latMs > 0 ? (c.contentionLimit / (miss * latMs)) * 1000 : Infinity,
  };
  let binding: Bound = 'workers';
  for (const b of ['cpu', 'bandwidth', 'requests'] as Bound[]) if (bounds[b] < bounds[binding]) binding = b;
  // Approximate MVA. Stations: [visit ratio, service ms, servers].
  const N = c.workers;
  const stations: [number, number, number][] = [
    [miss, latMs, c.contentionLimit],
    [miss, xferMs, 1],
    [1, c.decodeMs, c.cores],
  ];
  let delay = c.cacheHitRate * c.localReadMs;
  const queues: [number, number][] = [];
  for (const [v, S, m] of stations) {
    if (v <= 0 || S <= 0) continue;
    if (N <= m) delay += v * S;
    else {
      delay += (v * S * (m - 1)) / m;
      queues.push([v, S / m]);
    }
  }
  let q = queues.map(() => N / Math.max(1, queues.length));
  let x = 0;
  for (let it = 0; it < 500; it++) {
    const r = queues.map(([, s], k) => s * (1 + ((N - 1) / N) * q[k]));
    x = N / (delay + queues.reduce((sum, [v], k) => sum + v * r[k], 0));
    q = queues.map(([v], k) => x * v * r[k]);
  }
  const estimatePerSec = Math.min(x * 1000, bounds[binding]);
  const cycleMs = c.pinned ? Math.max(c.stepMs, c.h2dMs) : c.stepMs + c.h2dMs;
  const demandPerSec = 1000 / cycleMs;
  return { bounds, boundPerSec: bounds[binding], binding, estimatePerSec, demandPerSec, cycleMs, underSupplied: estimatePerSec < demandPerSec, soloFetchMs, soloBatchMs };
}

/** Host memory estimate, MB: a fixed 1024 MB for the training process, per-worker memory plus the batch each worker is building, and the queued batches. */
export function hostMemoryMB(p: Partial<LoaderConfig> = {}): number {
  const c = normalizeLoader(p);
  return 1024 + c.workers * (c.workerMemMB + c.batchMB) + (c.capacity + 1) * c.batchMB;
}

/* ---------- simulation ---------- */

export type WorkerState = 'request' | 'transfer' | 'cache_read' | 'decode' | 'blocked';
export type GpuState = 'compute' | 'wait_data' | 'h2d';
/** Why the GPU had no batch: pipeline still filling, sustained under-supply by fetch or by decode, or a short gap. */
export type WaitCause = 'startup' | 'fetch' | 'decode' | 'burst';

export interface WorkerSeg {
  worker: number;
  state: WorkerState;
  t0: number;
  t1: number;
  batch: number;
}

/**
 * Observations taken from the simulation state when a GPU wait begins. They decide `cause`:
 * - `startup`: no step has started yet (the pipeline is filling);
 * - `burst`: the workers' observed mean supply (`potentialPerSec`) covers demand, so this is a short gap;
 * - otherwise sustained under-supply, named after the phase that takes most of a batch's time: `fetch` or `decode`.
 */
export interface WaitExplain {
  t: number;
  cause: WaitCause;
  queueDepth: number;
  /** Workers in each state at that moment. */
  workersNow: Record<WorkerState, number>;
  /** Batches that entered the queue before this wait began; the means below are taken over them. */
  observedBatches: number;
  /** Mean observed time per batch so far, ms, by phase (includes slow-down from sharing). */
  meanRequestMs: number;
  meanTransferMs: number;
  meanCacheMs: number;
  meanDecodeMs: number;
  meanBlockedMs: number;
  /** Rate the workers would reach if none of them were ever blocked: workers / mean active time, batches/s. */
  potentialPerSec: number;
  demandPerSec: number;
  /** Observed ÷ unshared time: > 1 means the resource was shared or throttled. */
  requestSlowdown: number;
  transferSlowdown: number;
  decodeSlowdown: number;
}

export interface GpuSeg {
  state: GpuState;
  t0: number;
  t1: number;
  /** Step being computed, or the step that is waiting. */
  step: number;
  batch?: number;
  explain?: WaitExplain;
}

export interface LoaderEvent {
  t: number;
  type: 'batch_start' | 'cache_hit' | 'fetch_done' | 'decode_done' | 'blocked' | 'enqueue' | 'h2d_start' | 'h2d_done' | 'step_start' | 'step_done';
  batch: number;
  worker?: number;
}

export interface LoaderResult {
  config: LoaderConfig;
  capacity: Capacity;
  events: LoaderEvent[];
  workerSegs: WorkerSeg[];
  gpuSegs: GpuSeg[];
  /** H2D copies, whether or not the GPU was waiting for them. */
  h2dSegs: { t0: number; t1: number; batch: number }[];
  /** Queue depth as a step function: [time ms, depth after the change]. */
  queue: [number, number][];
  tEnd: number;
  stepsCompleted: number;
  /** Batches that entered the queue. */
  produced: number;
  /** Batches whose GPU step started. */
  consumed: number;
  inQueue: number;
  /** Taken from the queue but not yet consumed: in H2D or staged on the device (0 or 1). */
  staged: number;
  /** Finished batches still held by blocked workers (not counted as produced). */
  heldByBlocked: number;
  batchesStarted: number;
  cacheHits: number;
  gpuBusyFraction: number;
  producedPerSec: number;
  consumedPerSec: number;
  /** Steps/s after the first step, which removes the pipeline-fill time. */
  steadyStepsPerSec: number;
  /** Step time = interval between consecutive step completions, first step excluded; ms. */
  meanStepMs: number;
  p95StepMs: number;
  waitMsByCause: Record<WaitCause, number>;
  /** GPU time spent waiting on a host-to-device copy, ms. */
  gpuH2dMs: number;
  peakQueue: number;
  meanQueue: number;
  hostMemMB: number;
  /** Worker time by state summed over workers, ms. */
  workerMs: Record<WorkerState, number>;
  /** CPU work done ÷ (cores × time). */
  cpuUtil: number;
  /** MB transferred ÷ (bandwidth × time). */
  linkUtil: number;
  /** Requests whose latency fell in the tail. */
  tailRequests: number;
  /** True when the event cap stopped the run before `steps` steps. */
  truncated: boolean;
  /** Broken invariants; always empty unless the engine has a bug. */
  violations: string[];
}

interface Worker {
  state: WorkerState;
  remaining: number;
  batch: number;
  segStart: number;
  blockedAt: number;
  hit: boolean;
  /** Time spent on the current batch by phase. */
  acc: Record<WorkerState, number>;
}
interface BatchRec {
  enqueuedAt: number;
  acc: Record<WorkerState, number>;
}

const zeroStates = (): Record<WorkerState, number> => ({ request: 0, transfer: 0, cache_read: 0, decode: 0, blocked: 0 });
const EPS = 1e-9;

export function simulateLoader(p: Partial<LoaderConfig> = {}): LoaderResult {
  const c = normalizeLoader(p);
  const cap = steadyCapacity(c);
  const events: LoaderEvent[] = [];
  const workerSegs: WorkerSeg[] = [];
  const gpuSegs: GpuSeg[] = [];
  const h2dSegs: { t0: number; t1: number; batch: number }[] = [];
  const queueTrace: [number, number][] = [[0, 0]];
  const violations: string[] = [];
  const batches = new Map<number, BatchRec>();
  const consumedSet = new Set<number>();
  const queue: number[] = [];
  const workerMs = zeroStates();
  let t = 0;
  let nextBatch = 0;
  let cacheHits = 0;
  let tailRequests = 0;
  let produced = 0;
  let consumed = 0;
  let stepsDone = 0;
  let peakQueue = 0;
  let queueArea = 0;
  let cpuWork = 0;
  let mbMoved = 0;
  // GPU side
  const g: { computing: { batch: number; remaining: number } | null; h2d: { batch: number; remaining: number; t0: number } | null; staged: number | null } = { computing: null, h2d: null, staged: null };
  let gpuSeg: GpuSeg | null = null;
  const stepEnds: number[] = [];

  const ev = (type: LoaderEvent['type'], batch: number, worker?: number) => {
    if (events.length < MAX_EVENTS) events.push({ t, type, batch, worker });
  };

  const closeSeg = (w: Worker, i: number) => {
    if (t > w.segStart) workerSegs.push({ worker: i, state: w.state, t0: w.segStart, t1: t, batch: w.batch });
    w.segStart = t;
  };
  const startBatch = (w: Worker, i: number) => {
    const id = nextBatch++;
    const rng = new Rng(seedFrom(c.seed, `batch:${id}`));
    w.batch = id;
    w.acc = zeroStates();
    w.segStart = t;
    w.hit = rng.next() < c.cacheHitRate;
    ev('batch_start', id, i);
    if (w.hit) {
      cacheHits++;
      ev('cache_hit', id, i);
      w.state = 'cache_read';
      w.remaining = c.localReadMs;
    } else {
      let lat = 0;
      for (let k = 0; k < c.requestsPerBatch; k++) {
        const tail = rng.next() < 1 / TAIL_FACTOR;
        if (tail && c.jitter > 0) tailRequests++;
        lat += c.requestLatencyMs * (1 - c.jitter + c.jitter * (tail ? TAIL_FACTOR : 0));
      }
      w.state = 'request';
      w.remaining = lat;
    }
  };
  const workers: Worker[] = Array.from({ length: c.workers }, () => ({ state: 'request' as WorkerState, remaining: 0, batch: -1, segStart: 0, blockedAt: 0, hit: false, acc: zeroStates() }));
  workers.forEach((w, i) => startBatch(w, i));

  /** Advance a worker whose current phase has no work left. Zero-length phases are passed through. */
  const advance = (w: Worker, i: number) => {
    while (w.remaining <= EPS && w.state !== 'blocked') {
      closeSeg(w, i);
      if (w.state === 'request') {
        w.state = 'transfer';
        w.remaining = c.batchMB;
      } else if (w.state === 'transfer' || w.state === 'cache_read') {
        if (w.state === 'transfer') ev('fetch_done', w.batch, i);
        w.state = 'decode';
        w.remaining = c.decodeMs;
      } else {
        ev('decode_done', w.batch, i);
        if (queue.length >= c.capacity) ev('blocked', w.batch, i);
        w.state = 'blocked';
        w.blockedAt = t;
        w.remaining = Infinity;
      }
    }
  };

  const setQueue = () => {
    if (queue.length < 0 || queue.length > c.capacity) violations.push(`queue depth ${queue.length} outside 0…${c.capacity} at t=${t}`);
    peakQueue = Math.max(peakQueue, queue.length);
    queueTrace.push([t, queue.length]);
  };

  const explainWait = (): WaitExplain => {
    const now = zeroStates();
    for (const w of workers) now[w.state]++;
    // Every batch produced so far: the observed mean supply, not the momentary one.
    const recs = [...batches.values()];
    const n = recs.length;
    const mean = (k: WorkerState) => (n === 0 ? 0 : recs.reduce((s, b) => s + b.acc[k], 0) / n);
    const mReq = mean('request');
    const mXfer = mean('transfer');
    const mCache = mean('cache_read');
    const mDec = mean('decode');
    const active = mReq + mXfer + mCache + mDec;
    const potential = active > 0 ? (c.workers / active) * 1000 : 0;
    const missShare = n === 0 ? 1 : recs.filter((b) => b.acc.cache_read === 0 && (b.acc.request > 0 || b.acc.transfer > 0)).length / n;
    const nominalReq = c.requestsPerBatch * c.requestLatencyMs * missShare;
    const nominalXfer = (c.batchMB / c.bandwidthMBps) * 1000 * missShare;
    let cause: WaitCause;
    if (consumed === 0) cause = 'startup';
    else if (n > 0 && potential >= cap.demandPerSec) cause = 'burst';
    else cause = mReq + mXfer + mCache >= mDec ? 'fetch' : 'decode';
    return {
      t,
      cause,
      queueDepth: queue.length,
      workersNow: now,
      observedBatches: n,
      meanRequestMs: mReq,
      meanTransferMs: mXfer,
      meanCacheMs: mCache,
      meanDecodeMs: mDec,
      meanBlockedMs: mean('blocked'),
      potentialPerSec: potential,
      demandPerSec: cap.demandPerSec,
      requestSlowdown: nominalReq > 0 ? mReq / nominalReq : 1,
      transferSlowdown: nominalXfer > 0 ? mXfer / nominalXfer : 1,
      decodeSlowdown: n > 0 ? mDec / c.decodeMs : 1,
    };
  };

  const setGpu = () => {
    const state: GpuState = g.computing ? 'compute' : g.h2d ? 'h2d' : 'wait_data';
    if (gpuSeg && gpuSeg.state === state && (state !== 'compute' || gpuSeg.batch === g.computing?.batch)) return;
    if (gpuSeg) {
      gpuSeg.t1 = t;
      if (gpuSeg.t1 > gpuSeg.t0) gpuSegs.push(gpuSeg);
    }
    gpuSeg = { state, t0: t, t1: t, step: stepsDone, batch: g.computing?.batch ?? g.h2d?.batch };
    if (state === 'wait_data') gpuSeg.explain = explainWait();
  };

  /** Apply every state change that needs no time, in a fixed order, until nothing moves. */
  const settle = () => {
    for (let guard = 0; guard < 1000; guard++) {
      let moved = false;
      // Back-pressure release: the worker that has been blocked longest goes first; ties by index.
      while (queue.length < c.capacity) {
        let pick = -1;
        workers.forEach((w, i) => {
          if (w.state === 'blocked' && (pick < 0 || w.blockedAt < workers[pick].blockedAt)) pick = i;
        });
        if (pick < 0) break;
        const w = workers[pick];
        w.acc.blocked += t - w.blockedAt;
        closeSeg(w, pick);
        batches.set(w.batch, { enqueuedAt: t, acc: w.acc });
        queue.push(w.batch);
        produced++;
        ev('enqueue', w.batch, pick);
        setQueue();
        startBatch(w, pick);
        advance(w, pick);
        moved = true;
      }
      if (!g.h2d && g.staged === null && queue.length > 0 && (c.pinned || !g.computing)) {
        const b = queue.shift()!;
        setQueue();
        ev('h2d_start', b);
        if (c.h2dMs <= EPS) {
          g.staged = b;
          ev('h2d_done', b);
        } else g.h2d = { batch: b, remaining: c.h2dMs, t0: t };
        moved = true;
      }
      if (!g.computing && g.staged !== null && stepsDone + (g.computing ? 1 : 0) < c.steps) {
        if (!batches.has(g.staged)) violations.push(`batch ${g.staged} consumed before it was produced`);
        if (consumedSet.has(g.staged)) violations.push(`batch ${g.staged} consumed twice`);
        consumedSet.add(g.staged);
        g.computing = { batch: g.staged, remaining: c.stepMs };
        g.staged = null;
        consumed++;
        ev('step_start', g.computing.batch);
        moved = true;
      }
      if (!moved) break;
    }
    setGpu();
  };

  workers.forEach((w, i) => advance(w, i));
  settle();
  let loops = 0;
  let truncated = false;
  while (stepsDone < c.steps) {
    if (events.length >= MAX_EVENTS || ++loops > MAX_EVENTS * 2) {
      truncated = true;
      break;
    }
    const nReq = workers.filter((w) => w.state === 'request').length;
    const nXfer = workers.filter((w) => w.state === 'transfer').length;
    const nDec = workers.filter((w) => w.state === 'decode').length;
    const rate = (s: WorkerState) => (s === 'request' ? Math.min(1, c.contentionLimit / nReq) : s === 'transfer' ? c.bandwidthMBps / 1000 / nXfer : s === 'decode' ? Math.min(1, c.cores / nDec) : s === 'cache_read' ? 1 : 0);
    let dt = Infinity;
    for (const w of workers) if (w.state !== 'blocked') dt = Math.min(dt, w.remaining / rate(w.state));
    if (g.computing) dt = Math.min(dt, g.computing.remaining);
    if (g.h2d) dt = Math.min(dt, g.h2d.remaining);
    if (!Number.isFinite(dt)) {
      violations.push(`deadlock at t=${t}`);
      break;
    }
    dt = Math.max(0, dt);
    // Advance everything by dt.
    queueArea += queue.length * dt;
    for (const w of workers) {
      w.acc[w.state] += w.state === 'blocked' ? 0 : dt;
      workerMs[w.state] += dt;
      if (w.state === 'blocked') continue;
      const r = rate(w.state);
      if (w.state === 'decode') cpuWork += r * dt;
      if (w.state === 'transfer') mbMoved += r * dt;
      w.remaining -= r * dt;
      if (w.remaining < 1e-7) w.remaining = 0;
    }
    if (g.computing) g.computing.remaining -= dt;
    if (g.h2d) g.h2d.remaining -= dt;
    t += dt;
    // Completions in a fixed order: workers by index, then the copy, then the step.
    workers.forEach((w, i) => advance(w, i));
    if (g.h2d && g.h2d.remaining <= 1e-7) {
      h2dSegs.push({ t0: g.h2d.t0, t1: t, batch: g.h2d.batch });
      g.staged = g.h2d.batch;
      ev('h2d_done', g.h2d.batch);
      g.h2d = null;
    }
    if (g.computing && g.computing.remaining <= 1e-7) {
      ev('step_done', g.computing.batch);
      stepsDone++;
      stepEnds.push(t);
      g.computing = null;
    }
    if (stepsDone >= c.steps) break;
    settle();
  }
  // Close open segments at the end time.
  const lastSeg = gpuSeg as GpuSeg | null;
  if (lastSeg) {
    lastSeg.t1 = t;
    if (lastSeg.t1 > lastSeg.t0) gpuSegs.push(lastSeg);
  }
  workers.forEach((w, i) => closeSeg(w, i));
  queueTrace.push([t, queue.length]);

  const waitMsByCause: Record<WaitCause, number> = { startup: 0, fetch: 0, decode: 0, burst: 0 };
  let busy = 0;
  let gpuH2dMs = 0;
  for (const s of gpuSegs) {
    const d = s.t1 - s.t0;
    if (s.state === 'compute') busy += d;
    else if (s.state === 'h2d') gpuH2dMs += d;
    else if (s.explain) waitMsByCause[s.explain.cause] += d;
  }
  const stepTimes = stepEnds.slice(1).map((e, i) => e - stepEnds[i]);
  const sorted = stepTimes.slice().sort((a, b) => a - b);
  const stagedCount = (g.h2d ? 1 : 0) + (g.staged !== null ? 1 : 0);
  if (produced !== consumed + queue.length + stagedCount) violations.push(`conservation broken: produced ${produced} ≠ consumed ${consumed} + queued ${queue.length} + staged ${stagedCount}`);
  const sec = t / 1000;
  return {
    config: c,
    capacity: cap,
    events,
    workerSegs,
    gpuSegs,
    h2dSegs,
    queue: queueTrace,
    tEnd: t,
    stepsCompleted: stepsDone,
    produced,
    consumed,
    inQueue: queue.length,
    staged: stagedCount,
    heldByBlocked: workers.filter((w) => w.state === 'blocked').length,
    batchesStarted: nextBatch,
    cacheHits,
    gpuBusyFraction: t > 0 ? busy / t : 0,
    producedPerSec: sec > 0 ? produced / sec : 0,
    consumedPerSec: sec > 0 ? consumed / sec : 0,
    steadyStepsPerSec: stepEnds.length > 1 ? ((stepEnds.length - 1) / (stepEnds[stepEnds.length - 1] - stepEnds[0])) * 1000 : 0,
    meanStepMs: stepTimes.length ? stepTimes.reduce((a, b) => a + b, 0) / stepTimes.length : 0,
    p95StepMs: sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] : 0,
    waitMsByCause,
    gpuH2dMs,
    peakQueue,
    meanQueue: t > 0 ? queueArea / t : 0,
    hostMemMB: hostMemoryMB(c),
    workerMs,
    cpuUtil: t > 0 ? cpuWork / (c.cores * t) : 0,
    linkUtil: t > 0 ? mbMoved / ((c.bandwidthMBps * t) / 1000) : 0,
    tailRequests,
    truncated,
    violations,
  };
}

/** GPU wait on data after the first step, ms: fetch + decode + burst, without the pipeline-fill wait. */
export function dataWaitMs(r: LoaderResult): number {
  return r.waitMsByCause.fetch + r.waitMsByCause.decode + r.waitMsByCause.burst;
}

/** The stage that limits this run, read from the simulation result rather than from the configuration. */
export type Verdict = 'not_loader' | 'startup_only' | 'burst' | 'fetch' | 'decode';
export function verdict(r: LoaderResult): Verdict {
  const w = r.waitMsByCause;
  const sustained = w.fetch + w.decode;
  if (sustained === 0 && w.burst === 0) return w.startup > 0 && r.gpuBusyFraction < 0.9 ? 'startup_only' : 'not_loader';
  if (w.burst > sustained) return 'burst';
  return w.fetch >= w.decode ? 'fetch' : 'decode';
}

export interface ReplicaRun {
  replica: number;
  result: LoaderResult;
}
export interface ReplicasResult {
  replicas: ReplicaRun[];
  /** In synchronous data parallelism every replica steps together, so the slowest replica sets the pace. Steps/s. */
  syncStepsPerSec: number;
  slowest: number;
}
/**
 * Run several DP replicas, each with its own loader. Replica r uses seed `seedFrom(seed, 'replica:r')`
 * (replica 0 keeps the base seed) and optional per-replica overrides. Each replica is simulated on its own;
 * the coupling through the synchronous step is summarised by `syncStepsPerSec`, not simulated.
 */
export function runReplicas(base: Partial<LoaderConfig>, n: number, overrides: Partial<LoaderConfig>[] = []): ReplicasResult {
  const b = normalizeLoader(base);
  const count = Math.max(1, Math.min(8, Math.round(n)));
  const replicas: ReplicaRun[] = [];
  for (let r = 0; r < count; r++) replicas.push({ replica: r, result: simulateLoader({ ...b, seed: r === 0 ? b.seed : seedFrom(b.seed, `replica:${r}`), ...(overrides[r] ?? {}) }) });
  let slowest = 0;
  replicas.forEach((x, i) => {
    if (x.result.steadyStepsPerSec < replicas[slowest].result.steadyStepsPerSec) slowest = i;
  });
  return { replicas, syncStepsPerSec: replicas[slowest].result.steadyStepsPerSec, slowest };
}

/* ---------- stream shuffle and resume state ---------- */

/** What a loader checkpoint has to hold for the stream to continue as if nothing happened. */
export interface LoaderCheckpoint {
  epoch: number;
  seed: number;
  /** Next position of the underlying (pre-shuffle) stream. */
  cursor: number;
  /** Samples read from the stream but not yet emitted. */
  shuffleBuffer: number[];
  /** Random draws made so far; with a counter-based generator this is the whole RNG state. */
  rngDraws: number;
  /** Samples emitted by the shuffler but not yet consumed by the training step. */
  prefetched: number[];
}

export interface StreamConfig {
  /** Shards (files) in the stream; sample ids are grouped by shard: shard s holds ids s·perShard … (s+1)·perShard − 1. */
  shards: number;
  perShard: number;
  /** Shuffle-buffer size in samples; 1 means no shuffling. */
  buffer: number;
  /** `buffer`: sequential read through a shuffle buffer. `global`: one permutation of all ids (needs random access). */
  mode: 'buffer' | 'global';
  seed: number;
  epoch: number;
}
export interface ShufflerState {
  cursor: number;
  buffer: number[];
  draws: number;
}

const STREAM_MAX = 4096;
export function normalizeStream(p: StreamConfig): StreamConfig {
  const shards = Math.max(1, Math.min(64, Math.round(p.shards)));
  const perShard = Math.max(1, Math.min(Math.floor(STREAM_MAX / shards), Math.round(p.perShard)));
  return { ...p, shards, perShard, buffer: Math.max(1, Math.min(STREAM_MAX, Math.round(p.buffer))), seed: p.seed >>> 0, epoch: Math.max(0, Math.round(p.epoch)) };
}

/** Draw number k of an epoch, uniform in [0,1). Counter-based, so the RNG state is just k. */
function draw(seed: number, epoch: number, k: number): number {
  return new Rng(seedFrom(seed, `shuffle:${epoch}:${k}`)).next();
}

/**
 * One step of a shuffle buffer over the stream 0 … n−1: top the buffer up to `size`, emit a uniformly
 * chosen element, move the last element into its place. Returns null when the stream and buffer are empty.
 */
export function shufflerNext(st: ShufflerState, n: number, size: number, seed: number, epoch: number): { item: number; state: ShufflerState } | null {
  const buffer = st.buffer.slice();
  let cursor = st.cursor;
  while (buffer.length < size && cursor < n) buffer.push(cursor++);
  if (buffer.length === 0) return null;
  const j = Math.floor(draw(seed, epoch, st.draws) * buffer.length);
  const item = buffer[j];
  buffer[j] = buffer[buffer.length - 1];
  buffer.pop();
  return { item, state: { cursor, buffer, draws: st.draws + 1 } };
}

function drain(st: ShufflerState, n: number, size: number, seed: number, epoch: number, limit = Infinity): { out: number[]; state: ShufflerState } {
  const out: number[] = [];
  let s = st;
  while (out.length < limit) {
    const r = shufflerNext(s, n, size, seed, epoch);
    if (!r) break;
    out.push(r.item);
    s = r.state;
  }
  return { out, state: s };
}

export interface StreamResult {
  config: StreamConfig;
  n: number;
  /** Sample ids in the order they are emitted. */
  order: number[];
  /** Mean |output position − stream position|, in samples and as a fraction of n (a uniform permutation gives about 1/3). */
  meanDisplacement: number;
  normDisplacement: number;
  /** Largest number of positions a sample was emitted before its stream position. A shuffle buffer of size B can never exceed B − 1. */
  maxEarly: number;
  /** Mean number of distinct shards among `window` consecutive emitted samples. */
  shardsPerWindow: number;
  window: number;
  /** Fraction of adjacent emitted pairs that come from the same shard. */
  sameShardAdjacent: number;
}

export function shuffleStream(p: StreamConfig, window = 8): StreamResult {
  const c = normalizeStream(p);
  const n = c.shards * c.perShard;
  const order = c.mode === 'global' ? shuffled(Array.from({ length: n }, (_, i) => i), seedFrom(c.seed, `epoch:${c.epoch}`)) : drain({ cursor: 0, buffer: [], draws: 0 }, n, c.buffer, c.seed, c.epoch).out;
  let disp = 0;
  let maxEarly = 0;
  let same = 0;
  order.forEach((id, pos) => {
    disp += Math.abs(pos - id);
    maxEarly = Math.max(maxEarly, id - pos);
    if (pos > 0 && Math.floor(id / c.perShard) === Math.floor(order[pos - 1] / c.perShard)) same++;
  });
  const w = Math.min(window, n);
  let distinct = 0;
  let wins = 0;
  for (let i = 0; i + w <= n; i += w) {
    distinct += new Set(order.slice(i, i + w).map((id) => Math.floor(id / c.perShard))).size;
    wins++;
  }
  return { config: c, n, order, meanDisplacement: n ? disp / n : 0, normDisplacement: n ? disp / n / n : 0, maxEarly, shardsPerWindow: wins ? distinct / wins : 0, window: w, sameShardAdjacent: n > 1 ? same / (n - 1) : 0 };
}

/**
 * What is restored after a crash:
 * - `exact`: buffer, RNG draw counter and cursor as of the last CONSUMED sample; prefetched samples are produced again.
 * - `drop_prefetched`: the shuffler's own (producer-side) state; samples that were prefetched but not consumed are gone.
 * - `cursor_only`: the stream cursor without the buffer contents.
 * - `count_only`: only the number of consumed samples, used as the new stream position, with an empty buffer.
 * - `reseed`: buffer and cursor, but the RNG starts again from a different seed.
 */
export type ResumePolicy = 'exact' | 'drop_prefetched' | 'cursor_only' | 'count_only' | 'reseed';

export interface ResumeResult {
  /** Order of an uninterrupted epoch. */
  reference: number[];
  /** Samples consumed before the crash followed by samples consumed after the restore. */
  actual: number[];
  consumedBefore: number;
  /** Complete state at the crash; a policy restores part of it. */
  checkpoint: LoaderCheckpoint;
  /** Sample ids consumed more than once / never consumed, relative to one pass over the stream. */
  duplicates: number[];
  missing: number[];
  /** The continuation equals the uninterrupted run. */
  sameOrder: boolean;
}

/** Crash after `consumed` samples reached the trainer while `prefetch` more had been emitted, then resume under `policy`. Buffer mode only. */
export function resumeShuffle(p: StreamConfig, opts: { consumed: number; prefetch: number; policy: ResumePolicy }): ResumeResult {
  const c = normalizeStream({ ...p, mode: 'buffer' });
  const n = c.shards * c.perShard;
  const init: ShufflerState = { cursor: 0, buffer: [], draws: 0 };
  const reference = drain(init, n, c.buffer, c.seed, c.epoch).out;
  const k = Math.max(0, Math.min(n, Math.round(opts.consumed)));
  const pf = Math.max(0, Math.min(n - k, Math.round(opts.prefetch)));
  const atConsumer = drain(init, n, c.buffer, c.seed, c.epoch, k);
  const atProducer = drain(atConsumer.state, n, c.buffer, c.seed, c.epoch, pf);
  // The buffer as it stands after the top-up that precedes the next draw.
  const topUp = (s: ShufflerState): ShufflerState => {
    const buffer = s.buffer.slice();
    let cursor = s.cursor;
    while (buffer.length < c.buffer && cursor < n) buffer.push(cursor++);
    return { cursor, buffer, draws: s.draws };
  };
  const sc = topUp(atConsumer.state);
  const checkpoint: LoaderCheckpoint = { epoch: c.epoch, seed: c.seed, cursor: sc.cursor, shuffleBuffer: sc.buffer, rngDraws: sc.draws, prefetched: atProducer.out };
  let start: ShufflerState;
  let seed = c.seed;
  if (opts.policy === 'exact') start = sc;
  else if (opts.policy === 'drop_prefetched') start = atProducer.state;
  else if (opts.policy === 'cursor_only') start = { cursor: sc.cursor, buffer: [], draws: sc.draws };
  else if (opts.policy === 'count_only') start = { cursor: k, buffer: [], draws: k };
  else {
    start = sc;
    seed = seedFrom(c.seed, 'restart');
  }
  const after = drain(start, n, c.buffer, seed, c.epoch).out;
  const actual = atConsumer.out.concat(after);
  const count = new Map<number, number>();
  for (const id of actual) count.set(id, (count.get(id) ?? 0) + 1);
  const duplicates = [...count.entries()].filter(([, v]) => v > 1).map(([id]) => id).sort((a, b) => a - b);
  const missing: number[] = [];
  for (let i = 0; i < n; i++) if (!count.has(i)) missing.push(i);
  return { reference, actual, consumedBefore: k, checkpoint, duplicates, missing, sameOrder: actual.length === reference.length && actual.every((x, i) => x === reference[i]) };
}
