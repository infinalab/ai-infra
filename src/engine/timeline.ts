/**
 * Deterministic discrete-event model of optimizer steps on R data-parallel ranks.
 *
 * The run is an explicit activity graph. Every activity is a node with a duration and predecessors;
 * a node starts when all its predecessors have ended (start = max of predecessor ends). Each resource
 * runs one thing at a time because its activities are chained:
 *   - loader of rank r: produces one batch at a time, starts the next when the previous is taken (prefetch depth 1);
 *   - GPU of rank r:   take → H2D → forward → backward, per micro-batch, then optimizer step;
 *   - links:           one collective at a time; a collective involves every rank and runs at the slowest link.
 * Gradient synchronisation happens once per optimizer step, on the last micro-batch, in `buckets` pieces.
 * Bucket i becomes ready when fraction (i+1)/buckets of that backward pass is done. The first
 * round(overlap · buckets) buckets may be sent while backward is still running; the rest wait for backward to end.
 * Only the part of a collective that runs after a rank's backward has ended is "exposed" on that rank.
 * A rank that is ready while a collective cannot start yet (another rank's bucket is not ready) is in
 * "synchronisation wait". Waits are not nodes: they are the gaps the dependencies leave on a GPU lane.
 *
 * Step time therefore comes from the critical path of the graph. The "serial sum" and "perfect overlap max"
 * are reported as labelled baselines only.
 *
 * Units: milliseconds for time, bytes for sizes, bytes/s for bandwidth, tokens = sequence slots.
 * Not modelled: memory pressure, link contention with other jobs, multi-hop topologies, async checkpoint upload.
 */
import { Rng, seedFrom } from './rng';

export type SlowCause = 'none' | 'data' | 'cpu' | 'compute' | 'network';

export interface TimelineInput {
  /** DP replicas R (1..MAX_RANKS). */
  ranks: number;
  /** Optimizer steps simulated (1..MAX_STEPS, further limited by the segment cap). */
  steps: number;
  /** Gradient accumulation: micro-batches per optimizer step on each rank (1..4). */
  accum: number;
  /** Forward / backward time of one micro-batch, ms. */
  fwdMs: number;
  bwdMs: number;
  /** Host-to-device copy per micro-batch, ms. */
  h2dMs: number;
  /** Optimizer update, ms. */
  optMs: number;
  /** Loader production of one batch = storage read + CPU decode, ms. */
  readMs: number;
  decodeMs: number;
  /** Read-time jitter: each read takes readMs · (1 + jitter · u), u uniform in [0,1) from the seed. */
  jitter: number;
  seed: number;
  /** Rank that is slow (ignored when slowCause is 'none'). */
  slowRank: number;
  /**
   * Upstream reason the rank is slow:
   *  data    — its storage reads take slowFactor× longer;
   *  cpu     — its CPU decode and its H2D copy take slowFactor× longer (host threads are starved);
   *  compute — its forward, backward and optimizer take slowFactor× longer (e.g. thermal throttling);
   *  network — its link has 1/slowFactor of the bandwidth.
   */
  slowCause: SlowCause;
  slowFactor: number;
  /** Gradient bytes synchronised per optimizer step (whole model, all buckets). */
  gradBytes: number;
  /** Bandwidth of every healthy link, bytes/s. */
  bandwidth: number;
  /** Fixed latency per collective, ms. */
  latencyMs: number;
  buckets: number;
  /** Fraction of buckets allowed to start while backward is still running, 0..1. */
  overlap: number;
  /** Synchronous checkpoint pause, ms, taken by all ranks every `ckptEvery` optimizer steps (0 = never). */
  ckptMs: number;
  ckptEvery: number;
  /** Sequence slots per micro-batch on one rank. */
  tokensPerMicro: number;
  /** Share of slots that are not padding, and share of slots that carry a loss target (≤ nonPadFrac). */
  nonPadFrac: number;
  lossFrac: number;
}

export const TIMELINE_DEFAULTS: TimelineInput = {
  ranks: 4,
  steps: 6,
  accum: 1,
  fwdMs: 40,
  bwdMs: 80,
  h2dMs: 4,
  optMs: 10,
  readMs: 60,
  decodeMs: 40,
  jitter: 0.1,
  seed: 7,
  slowRank: 2,
  slowCause: 'none',
  slowFactor: 3,
  gradBytes: 2e9,
  bandwidth: 50e9,
  latencyMs: 1,
  buckets: 4,
  overlap: 0.5,
  ckptMs: 120,
  ckptEvery: 0,
  tokensPerMicro: 8192,
  nonPadFrac: 0.92,
  lossFrac: 0.9,
};

export const MAX_RANKS = 8;
export const MAX_STEPS = 30;
export const MAX_SEGMENTS = 5000;

export type NodeType = 'load' | 'take' | 'h2d' | 'fwd' | 'bwd' | 'coll' | 'opt' | 'ckpt';
export interface TNode {
  i: number;
  type: NodeType;
  /** −1 for collectives and checkpoints, which involve every rank. */
  rank: number;
  step: number;
  /** Micro-batch within the step (loader/GPU nodes), bucket index (coll), part index (bwd). */
  mb: number;
  part: number;
  start: number;
  end: number;
  preds: number[];
  critical: boolean;
  /** Loader nodes: the two components of the production time, ms. */
  read?: number;
  decode?: number;
  /** Collectives: rank whose bucket readiness set the start time, −1 if the previous collective did. */
  gate?: number;
  /** Collectives: started while at least one rank was still in backward. */
  overlapped?: boolean;
}

export type SegType = 'data_wait' | 'h2d' | 'fwd' | 'bwd' | 'comm_exposed' | 'sync_wait' | 'opt' | 'ckpt_barrier' | 'ckpt' | 'link';
export type SegKind = 'data' | 'compute' | 'comm' | 'control' | 'wait';
export interface TSeg {
  id: string;
  /** `r{rank}` for the GPU lane, `r{rank}.link` for the link lane. */
  lane: string;
  rank: number;
  step: number;
  mb: number;
  type: SegType;
  kind: SegKind;
  t0: number;
  t1: number;
  critical: boolean;
  /** True when the segment is a wait that `explainWait` can explain. */
  wait: boolean;
  /** Collective bucket this segment belongs to or waits for. */
  bucket?: number;
  /** Graph node this segment waits for (index into `nodes`). */
  waitsNode?: number;
}

export interface RankStats {
  rank: number;
  /** Total ms on the GPU lane by segment type. */
  dataWait: number;
  h2d: number;
  fwd: number;
  bwd: number;
  commExposed: number;
  syncWait: number;
  opt: number;
  ckpt: number;
  /** End of this rank's last activity, ms. */
  end: number;
  /** Mean loader components per batch, ms (the first, pre-warmed batch excluded). */
  loaderReadMs: number;
  loaderDecodeMs: number;
  /** Mean forward+backward time per micro-batch, ms. */
  computeMsPerMicro: number;
  /** Link bandwidth of this rank, bytes/s. */
  linkBandwidth: number;
}

export interface TimelineResult {
  input: TimelineInput;
  nodes: TNode[];
  segs: TSeg[];
  lanes: { id: string; rank: number; link: boolean }[];
  /** End of the last activity, ms. */
  total: number;
  /** Time at which each optimizer step (and its checkpoint, if any) is complete on all ranks, ms. */
  stepEnds: number[];
  /** stepEnds differences, ms. A step that ends with a checkpoint includes the pause. */
  stepTimes: number[];
  p50: number;
  p95: number;
  mean: number;
  /** Slots per second over the whole run, all ranks. */
  tokensPerSec: number;
  nonPadTokensPerSec: number;
  lossTokensPerSec: number;
  perRank: RankStats[];
  /** Collective time per step that is exposed on the rank that sees the most of it, mean over steps, ms. */
  exposedCommPerStep: number;
  /** Collective time per step, exposed or not, mean over steps, ms. */
  commPerStep: number;
  /** What one step's collectives would take at the healthy bandwidth, ms. Observed/nominal = 1 means the network is behaving. */
  commNominalPerStep: number;
  /** Mean sync wait per step on the ranks other than the one that waits least, ms. */
  syncWaitPerStep: number;
  checkpointPauseTotal: number;
  checkpoints: number;
  /** Labelled baselines for one optimizer step without checkpoint, ms. */
  baselines: {
    /** Every activity after the other, nothing overlaps. */
    serialSum: number;
    /** Loader, GPU and link streams overlap perfectly; the longest stream decides. */
    overlapMax: number;
  };
  /** Total ms on the critical path by node type (gaps cannot be on it by construction). */
  criticalByType: Record<NodeType, number>;
  /** Number of steps actually simulated (may be lower than requested because of the segment cap). */
  stepsRun: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
const clampInt = (x: number, lo: number, hi: number) => Math.round(clamp(x, lo, hi));
const EPS = 1e-6;

export function normalizeTimelineInput(raw: Partial<TimelineInput>): TimelineInput {
  const d = { ...TIMELINE_DEFAULTS, ...raw };
  const ranks = clampInt(d.ranks, 1, MAX_RANKS);
  const accum = clampInt(d.accum, 1, 4);
  const buckets = clampInt(d.buckets, 1, 8);
  const nonPadFrac = clamp(d.nonPadFrac, 0, 1);
  const perRankStep = 4 * accum + 3 * buckets + 4;
  const maxSteps = Math.max(1, Math.min(MAX_STEPS, Math.floor(MAX_SEGMENTS / (ranks * perRankStep))));
  const causes: SlowCause[] = ['none', 'data', 'cpu', 'compute', 'network'];
  return {
    ranks,
    steps: clampInt(d.steps, 1, maxSteps),
    accum,
    fwdMs: clamp(d.fwdMs, 1, 2000),
    bwdMs: clamp(d.bwdMs, 1, 4000),
    h2dMs: clamp(d.h2dMs, 0, 500),
    optMs: clamp(d.optMs, 0, 1000),
    readMs: clamp(d.readMs, 0, 5000),
    decodeMs: clamp(d.decodeMs, 0, 5000),
    jitter: clamp(d.jitter, 0, 2),
    seed: clampInt(d.seed, 0, 1e9),
    slowRank: clampInt(d.slowRank, 0, ranks - 1),
    slowCause: causes.includes(d.slowCause) ? d.slowCause : 'none',
    slowFactor: clamp(d.slowFactor, 1, 10),
    gradBytes: clamp(d.gradBytes, 0, 1e12),
    bandwidth: clamp(d.bandwidth, 1e6, 1e12),
    latencyMs: clamp(d.latencyMs, 0, 100),
    buckets,
    overlap: clamp(d.overlap, 0, 1),
    ckptMs: clamp(d.ckptMs, 0, 60000),
    ckptEvery: clampInt(d.ckptEvery, 0, MAX_STEPS),
    tokensPerMicro: clamp(d.tokensPerMicro, 1, 1e9),
    nonPadFrac,
    lossFrac: clamp(d.lossFrac, 0, nonPadFrac),
  };
}

/** Per-rank multipliers derived from the slow-rank setting. */
function factors(c: TimelineInput, r: number) {
  const on = c.slowCause !== 'none' && r === c.slowRank;
  const f = on ? c.slowFactor : 1;
  return {
    read: c.slowCause === 'data' ? f : 1,
    cpu: c.slowCause === 'cpu' ? f : 1,
    compute: c.slowCause === 'compute' ? f : 1,
    bandwidth: c.bandwidth / (c.slowCause === 'network' ? f : 1),
  };
}

/**
 * Time of one collective over `bytes` on R ranks, ms. Teaching model of a ring all-reduce: every rank
 * sends and receives 2(R−1)/R of the buffer, and the ring moves at the slowest link.
 */
export function collectiveMs(bytes: number, ranks: number, minBandwidth: number, latencyMs: number): number {
  if (ranks <= 1) return 0;
  return latencyMs + ((bytes * 2 * (ranks - 1)) / ranks / minBandwidth) * 1000;
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}
const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export function simulateTimeline(raw: Partial<TimelineInput>): TimelineResult {
  const c = normalizeTimelineInput(raw);
  const R = c.ranks;
  const nodes: TNode[] = [];
  const add = (type: NodeType, rank: number, step: number, mb: number, part: number, dur: number, preds: number[], extra: Partial<TNode> = {}): TNode => {
    const start = preds.reduce((m, p) => Math.max(m, nodes[p].end), 0);
    const n: TNode = { i: nodes.length, type, rank, step, mb, part, start, end: start + dur, preds, critical: false, ...extra };
    nodes.push(n);
    return n;
  };
  const fx = Array.from({ length: R }, (_, r) => factors(c, r));
  const minBw = Math.min(...fx.map((f) => f.bandwidth));
  const rngs = Array.from({ length: R }, (_, r) => new Rng(seedFrom(c.seed, `read.r${r}`)));
  const nOverlap = Math.round(c.overlap * c.buckets);
  const bucketMs = collectiveMs(c.gradBytes / c.buckets, R, minBw, c.latencyMs);

  /** Last GPU-side node of each rank (what the next take has to wait for), and last take (what the loader waits for). */
  const prevGpu: (number | null)[] = new Array(R).fill(null);
  const prevTake: (number | null)[] = new Array(R).fill(null);
  const gpuNodes: TNode[][] = Array.from({ length: R }, () => []);
  const stepEnds: number[] = [];
  let ckptCount = 0;

  for (let k = 0; k < c.steps; k++) {
    /** readyPart[r][i]: node whose end makes bucket i of rank r ready. */
    const readyPart: number[][] = Array.from({ length: R }, () => []);
    const lastBwd: number[] = [];
    for (let r = 0; r < R; r++) {
      const f = fx[r];
      for (let a = 0; a < c.accum; a++) {
        const first = prevTake[r] === null;
        // The very first batch is assumed to be prefetched before t = 0 (no cold-start wait in the model).
        const read = first ? 0 : c.readMs * (1 + c.jitter * rngs[r].next()) * f.read;
        const decode = first ? 0 : c.decodeMs * f.cpu;
        const load = add('load', r, k, a, 0, read + decode, first ? [] : [prevTake[r]!], { read, decode });
        const take = add('take', r, k, a, 0, 0, prevGpu[r] === null ? [load.i] : [load.i, prevGpu[r]!]);
        prevTake[r] = take.i;
        const h2d = add('h2d', r, k, a, 0, c.h2dMs * f.cpu, [take.i]);
        const fwd = add('fwd', r, k, a, 0, c.fwdMs * f.compute, [h2d.i]);
        gpuNodes[r].push(take, h2d, fwd);
        const parts = a === c.accum - 1 && R > 1 ? c.buckets : 1;
        let prev = fwd.i;
        for (let i = 0; i < parts; i++) {
          const b = add('bwd', r, k, a, i, (c.bwdMs * f.compute) / parts, [prev]);
          gpuNodes[r].push(b);
          prev = b.i;
          if (parts > 1 || R > 1) readyPart[r][i] = b.i;
        }
        prevGpu[r] = prev;
      }
      lastBwd[r] = prevGpu[r]!;
    }
    let lastColl: number | null = null;
    if (R > 1) {
      for (let i = 0; i < c.buckets; i++) {
        const gates = Array.from({ length: R }, (_, r) => (i < nOverlap ? readyPart[r][i] : lastBwd[r]));
        const preds: number[] = lastColl === null ? gates : [...gates, lastColl];
        const coll = add('coll', -1, k, i, 0, bucketMs, preds);
        let gate = 0;
        for (let r = 1; r < R; r++) if (nodes[gates[r]].end > nodes[gates[gate]].end + EPS) gate = r;
        coll.gate = lastColl !== null && nodes[lastColl].end >= nodes[gates[gate]].end - EPS ? -1 : gate;
        coll.overlapped = lastBwd.some((b) => nodes[b].end > coll.start + EPS);
        lastColl = coll.i;
      }
    }
    const opts: number[] = [];
    for (let r = 0; r < R; r++) {
      const o = add('opt', r, k, 0, 0, c.optMs * fx[r].compute, lastColl === null ? [lastBwd[r]] : [lastBwd[r], lastColl]);
      gpuNodes[r].push(o);
      opts.push(o.i);
      prevGpu[r] = o.i;
    }
    let end = Math.max(...opts.map((o) => nodes[o].end));
    if (c.ckptEvery > 0 && c.ckptMs > 0 && (k + 1) % c.ckptEvery === 0) {
      const ck = add('ckpt', -1, k, 0, 0, c.ckptMs, opts);
      for (let r = 0; r < R; r++) prevGpu[r] = ck.i;
      end = ck.end;
      ckptCount++;
    }
    stepEnds.push(end);
  }

  // Critical path: walk back from the last-ending node through the predecessor that decided each start.
  const total = nodes.reduce((m, n) => Math.max(m, n.end), 0);
  const criticalByType: Record<NodeType, number> = { load: 0, take: 0, h2d: 0, fwd: 0, bwd: 0, coll: 0, opt: 0, ckpt: 0 };
  let cur: TNode | undefined = nodes.find((n) => Math.abs(n.end - total) < EPS);
  while (cur) {
    cur.critical = true;
    criticalByType[cur.type] += cur.end - cur.start;
    const at: TNode = cur;
    cur = undefined;
    for (const p of at.preds) if (Math.abs(nodes[p].end - at.start) < EPS) {
      cur = nodes[p];
      break;
    }
  }

  // Lanes and segments.
  const colls = nodes.filter((n) => n.type === 'coll');
  const ckpts = nodes.filter((n) => n.type === 'ckpt');
  const segs: TSeg[] = [];
  const lanes: { id: string; rank: number; link: boolean }[] = [];
  const perRank: RankStats[] = [];
  const kindOf: Record<SegType, SegKind> = { data_wait: 'wait', h2d: 'data', fwd: 'compute', bwd: 'compute', comm_exposed: 'comm', sync_wait: 'wait', opt: 'compute', ckpt_barrier: 'wait', ckpt: 'control', link: 'comm' };
  for (let r = 0; r < R; r++) {
    lanes.push({ id: `r${r}`, rank: r, link: false });
    if (R > 1) lanes.push({ id: `r${r}.link`, rank: r, link: true });
    const st: RankStats = { rank: r, dataWait: 0, h2d: 0, fwd: 0, bwd: 0, commExposed: 0, syncWait: 0, opt: 0, ckpt: 0, end: 0, loaderReadMs: 0, loaderDecodeMs: 0, computeMsPerMicro: 0, linkBandwidth: fx[r].bandwidth };
    let n = 0;
    const push = (type: SegType, step: number, mb: number, t0: number, t1: number, critical: boolean, extra: Partial<TSeg> = {}) => {
      if (t1 - t0 <= EPS) return;
      const wait = type === 'data_wait' || type === 'sync_wait' || type === 'comm_exposed' || type === 'ckpt_barrier' || type === 'ckpt';
      segs.push({ id: `s${step}.r${r}.${type}.${n++}`, lane: `r${r}`, rank: r, step, mb, type, kind: type === 'ckpt' && r !== 0 ? 'wait' : kindOf[type], t0, t1, critical, wait, ...extra });
      const d = t1 - t0;
      if (type === 'data_wait') st.dataWait += d;
      else if (type === 'h2d') st.h2d += d;
      else if (type === 'fwd') st.fwd += d;
      else if (type === 'bwd') st.bwd += d;
      else if (type === 'comm_exposed') st.commExposed += d;
      else if (type === 'sync_wait') st.syncWait += d;
      else if (type === 'opt') st.opt += d;
      else st.ckpt += d;
    };
    let t = 0;
    const list = gpuNodes[r];
    for (let x = 0; x < list.length; x++) {
      const nd = list[x];
      if (nd.type === 'take') {
        const load = nodes[nd.preds[0]];
        push('data_wait', nd.step, nd.mb, t, nd.start, nd.critical && Math.abs(load.end - nd.start) < EPS, { waitsNode: load.i });
        t = nd.start;
      } else if (nd.type === 'bwd') {
        // Merge the bucket parts of one backward pass into one segment.
        let y = x;
        let crit = nd.critical;
        while (y + 1 < list.length && list[y + 1].type === 'bwd' && list[y + 1].mb === nd.mb && list[y + 1].step === nd.step) crit = list[++y].critical || crit;
        push('bwd', nd.step, nd.mb, nd.start, list[y].end, crit);
        t = list[y].end;
        x = y;
      } else if (nd.type === 'opt') {
        // Between the end of backward and the optimizer: exposed collectives and waits for them to start.
        for (const cl of colls) {
          if (cl.step !== nd.step || cl.end <= t + EPS) continue;
          if (cl.start > t + EPS) {
            push('sync_wait', nd.step, cl.mb, t, cl.start, false, { bucket: cl.mb, waitsNode: cl.i });
            t = cl.start;
          }
          push('comm_exposed', nd.step, cl.mb, t, cl.end, cl.critical, { bucket: cl.mb, waitsNode: cl.i });
          t = cl.end;
        }
        push('opt', nd.step, 0, nd.start, nd.end, nd.critical);
        t = nd.end;
        const ck = ckpts.find((q) => q.step === nd.step);
        if (ck) {
          push('ckpt_barrier', nd.step, 0, t, ck.start, false, { waitsNode: ck.i });
          push('ckpt', nd.step, 0, ck.start, ck.end, ck.critical, { waitsNode: ck.i });
          t = ck.end;
        }
      } else {
        push(nd.type as SegType, nd.step, nd.mb, nd.start, nd.end, nd.critical);
        t = nd.end;
      }
    }
    st.end = t;
    if (R > 1) for (const cl of colls) segs.push({ id: `s${cl.step}.r${r}.link.${cl.mb}`, lane: `r${r}.link`, rank: r, step: cl.step, mb: cl.mb, type: 'link', kind: 'comm', t0: cl.start, t1: cl.end, critical: cl.critical, wait: false, bucket: cl.mb });
    const loads = nodes.filter((q) => q.type === 'load' && q.rank === r && q.end > q.start);
    st.loaderReadMs = loads.length ? loads.reduce((s, q) => s + (q.read ?? 0), 0) / loads.length : c.readMs * fx[r].read;
    st.loaderDecodeMs = loads.length ? loads.reduce((s, q) => s + (q.decode ?? 0), 0) / loads.length : c.decodeMs * fx[r].cpu;
    st.computeMsPerMicro = (st.fwd + st.bwd) / (c.steps * c.accum);
    perRank.push(st);
  }

  const stepTimes = stepEnds.map((e, i) => e - (i === 0 ? 0 : stepEnds[i - 1]));
  const sorted = [...stepTimes].sort((a, b) => a - b);
  const slots = R * c.accum * c.steps * c.tokensPerMicro;
  const tps = total > 0 ? slots / (total / 1000) : 0;
  const maxOf = (f: (x: ReturnType<typeof factors>) => number) => Math.max(...fx.map(f));
  const load = maxOf((f) => c.readMs * (1 + c.jitter / 2) * f.read + c.decodeMs * f.cpu);
  const gpu = maxOf((f) => c.h2dMs * f.cpu + (c.fwdMs + c.bwdMs) * f.compute);
  const opt = maxOf((f) => c.optMs * f.compute);
  const comm = R > 1 ? bucketMs * c.buckets : 0;
  const syncSorted = perRank.map((p) => p.syncWait).sort((a, b) => a - b);
  return {
    input: c,
    nodes,
    segs,
    lanes,
    total,
    stepEnds,
    stepTimes,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    mean: total / c.steps,
    tokensPerSec: tps,
    nonPadTokensPerSec: tps * c.nonPadFrac,
    lossTokensPerSec: tps * c.lossFrac,
    perRank,
    exposedCommPerStep: Math.max(...perRank.map((p) => p.commExposed)) / c.steps,
    commPerStep: comm,
    commNominalPerStep: R > 1 ? collectiveMs(c.gradBytes / c.buckets, R, c.bandwidth, c.latencyMs) * c.buckets : 0,
    syncWaitPerStep: R > 1 ? syncSorted.slice(1).reduce((a, b) => a + b, 0) / (R - 1) / c.steps : 0,
    checkpointPauseTotal: ckpts.reduce((s, n) => s + (n.end - n.start), 0),
    checkpoints: ckptCount,
    baselines: { serialSum: c.accum * (load + gpu) + comm + opt, overlapMax: Math.max(c.accum * load, c.accum * gpu + opt, comm) },
    criticalByType,
    stepsRun: c.steps,
  };
}

export type WaitCategory = 'data' | 'memory' | 'communication' | 'synchronisation' | 'resource' | 'checkpoint';
/**
 * Upstream cause as read from the simulated observations (not from the configuration):
 *  data-read   — the blocking rank's storage reads are slower than its peers';
 *  cpu         — its CPU-side work (decode, H2D) is slower than its peers';
 *  compute     — its forward/backward (or optimizer) time is longer than its peers';
 *  network     — a link is slower than the others, so the collective itself is slow;
 *  loader-rate — the loader is simply slower than the GPU loop on this rank, like on its peers;
 *  comm-volume — the network behaves as configured; the transfer is just not hidden behind backward;
 *  checkpoint  — a synchronous checkpoint is being written;
 *  jitter      — small rank-to-rank differences with no component clearly responsible.
 */
export type UpstreamCause = 'data-read' | 'cpu' | 'compute' | 'network' | 'loader-rate' | 'comm-volume' | 'checkpoint' | 'jitter';
export interface Observation {
  /** Metric name (engine identifier, mapped to copy by the UI). */
  key: 'dataWaitMs' | 'loaderReadMs' | 'loaderDecodeMs' | 'h2dMs' | 'computeMs' | 'lateStartMs' | 'collectiveMs' | 'collectiveNominalMs' | 'linkBandwidth' | 'gpuLoopMs' | 'loaderMs' | 'checkpointMs' | 'optReadyMs';
  rank: number;
  value: number;
  /** Median of the same metric on the other ranks (or the nominal value), where a comparison exists. */
  peer?: number;
}
export interface WaitExplanation {
  segId: string;
  /** Rank that is waiting. */
  rank: number;
  step: number;
  durationMs: number;
  category: WaitCategory;
  /** The dependency the rank waits for. */
  dependency: 'loader-batch' | 'collective-start' | 'collective-transfer' | 'checkpoint-barrier' | 'checkpoint-write';
  bucket?: number;
  /** Rank that the dependency is itself waiting on (the slow participant, the degraded link, the writer). */
  blockerRank: number;
  upstream: UpstreamCause;
  /** Numbers from this simulation that support the conclusion. */
  observations: Observation[];
  /** The alternative explanation that the listed observations argue against, and the extra metric that would rule it out. */
  alternative: UpstreamCause;
  ruleOutMetric: 'link-counters' | 'storage-latency-vs-worker-cpu' | 'per-rank-compute-time' | 'per-rank-data-wait' | 'checkpoint-write-throughput' | 'gpu-clock-temperature';
}

/** How one rank's step differs from its peers, component by component (ms, positive = slower than the peer median). */
export function rankExcess(res: TimelineResult, rank: number, step: number) {
  const per = (r: number) => {
    const ns = res.nodes.filter((n) => n.rank === r && n.step === step);
    const sum = (f: (n: TNode) => number) => ns.reduce((s, n) => s + f(n), 0);
    const segsR = res.segs.filter((s) => s.rank === r && s.step === step && s.lane === `r${r}`);
    const first = segsR.length ? Math.min(...segsR.map((s) => s.t0)) : 0;
    return {
      dataWait: segsR.filter((s) => s.type === 'data_wait').reduce((a, s) => a + (s.t1 - s.t0), 0),
      read: sum((n) => (n.type === 'load' ? n.read ?? 0 : 0)),
      decode: sum((n) => (n.type === 'load' ? n.decode ?? 0 : 0)),
      h2d: sum((n) => (n.type === 'h2d' ? n.end - n.start : 0)),
      compute: sum((n) => (n.type === 'fwd' || n.type === 'bwd' ? n.end - n.start : 0)),
      start: first,
    };
  };
  const mine = per(rank);
  const others = Array.from({ length: res.input.ranks }, (_, r) => r).filter((r) => r !== rank).map(per);
  const med = (k: keyof typeof mine) => (others.length ? median(others.map((o) => o[k])) : mine[k]);
  const peer = { dataWait: med('dataWait'), read: med('read'), decode: med('decode'), h2d: med('h2d'), compute: med('compute'), start: med('start') };
  return { mine, peer };
}

function attribute(res: TimelineResult, rank: number, step: number): { cause: UpstreamCause; obs: Observation[] } {
  const { mine, peer } = rankExcess(res, rank, step);
  const ex = { dataWait: mine.dataWait - peer.dataWait, h2d: mine.h2d - peer.h2d, compute: mine.compute - peer.compute, start: mine.start - peer.start };
  const obs: Observation[] = [
    { key: 'computeMs', rank, value: mine.compute, peer: peer.compute },
    { key: 'dataWaitMs', rank, value: mine.dataWait, peer: peer.dataWait },
    { key: 'loaderReadMs', rank, value: mine.read, peer: peer.read },
    { key: 'loaderDecodeMs', rank, value: mine.decode, peer: peer.decode },
    { key: 'h2dMs', rank, value: mine.h2d, peer: peer.h2d },
    { key: 'lateStartMs', rank, value: mine.start, peer: peer.start },
  ];
  const top = (Object.keys(ex) as (keyof typeof ex)[]).reduce((a, b) => (ex[b] > ex[a] ? b : a));
  let cause: UpstreamCause;
  if (ex[top] <= EPS) cause = 'jitter';
  else if (top === 'compute') cause = 'compute';
  else if (top === 'h2d') cause = 'cpu';
  else if (top === 'dataWait') cause = mine.decode - peer.decode > mine.read - peer.read ? 'cpu' : 'data-read';
  else {
    // The rank started this step late: look at what made its previous step end late.
    const prevOpt = res.nodes.find((n) => n.type === 'opt' && n.rank === rank && n.step === step - 1);
    const peerOpt = median(res.nodes.filter((n) => n.type === 'opt' && n.rank !== rank && n.step === step - 1).map((n) => n.end - n.start));
    cause = prevOpt && prevOpt.end - prevOpt.start > peerOpt + EPS ? 'compute' : 'jitter';
  }
  return { cause, obs };
}

/** Collective time observed against what the configured healthy bandwidth would give, plus the slowest link. */
function networkObs(res: TimelineResult, coll: TNode): { obs: Observation[]; slowLink: number; degraded: boolean } {
  const c = res.input;
  const nominal = collectiveMs(c.gradBytes / c.buckets, c.ranks, c.bandwidth, c.latencyMs);
  let slow = 0;
  for (const p of res.perRank) if (p.linkBandwidth < res.perRank[slow].linkBandwidth) slow = p.rank;
  const bws = res.perRank.map((p) => p.linkBandwidth);
  const degraded = res.perRank[slow].linkBandwidth < median(bws) * 0.999 || coll.end - coll.start > nominal * 1.001;
  return {
    obs: [
      { key: 'collectiveMs', rank: -1, value: coll.end - coll.start, peer: nominal },
      { key: 'linkBandwidth', rank: slow, value: res.perRank[slow].linkBandwidth, peer: median(bws) },
    ],
    slowLink: slow,
    degraded,
  };
}

/**
 * Explain one wait segment from the dependency graph and the simulated observations.
 * A rank waiting for a collective to start is pointed at the participant whose bucket was last to be
 * ready and at THAT rank's upstream cause — not at the network, unless the link counters say so.
 */
export function explainWait(res: TimelineResult, segId: string): WaitExplanation | null {
  const seg = res.segs.find((s) => s.id === segId);
  if (!seg || !seg.wait || seg.waitsNode === undefined) return null;
  const dep = res.nodes[seg.waitsNode];
  const base = { segId, rank: seg.rank, step: seg.step, durationMs: seg.t1 - seg.t0, bucket: seg.bucket };
  if (seg.type === 'data_wait') {
    const { mine, peer } = rankExcess(res, seg.rank, seg.step);
    const read = dep.read ?? 0;
    const decode = dep.decode ?? 0;
    const loads = res.nodes.filter((n) => n.type === 'load' && n.rank !== seg.rank && n.end > n.start);
    const peerRead = loads.length ? median(loads.map((n) => n.read ?? 0)) : read;
    const peerDecode = loads.length ? median(loads.map((n) => n.decode ?? 0)) : decode;
    const tol = 1 + res.input.jitter + 0.05;
    const upstream: UpstreamCause = decode > peerDecode * 1.05 && decode - peerDecode >= read - peerRead ? 'cpu' : read > peerRead * tol ? 'data-read' : 'loader-rate';
    return {
      ...base,
      category: 'data',
      dependency: 'loader-batch',
      blockerRank: seg.rank,
      upstream,
      observations: [
        { key: 'loaderMs', rank: seg.rank, value: read + decode, peer: peerRead + peerDecode },
        { key: 'loaderReadMs', rank: seg.rank, value: read, peer: peerRead },
        { key: 'loaderDecodeMs', rank: seg.rank, value: decode, peer: peerDecode },
        { key: 'gpuLoopMs', rank: seg.rank, value: mine.h2d + mine.compute, peer: peer.h2d + peer.compute },
      ],
      alternative: upstream === 'cpu' ? 'data-read' : 'cpu',
      ruleOutMetric: 'storage-latency-vs-worker-cpu',
    };
  }
  if (seg.type === 'sync_wait') {
    const blocker = dep.gate !== undefined && dep.gate >= 0 ? dep.gate : seg.rank;
    const { cause, obs } = attribute(res, blocker, seg.step);
    const net = networkObs(res, dep);
    return {
      ...base,
      category: 'synchronisation',
      dependency: 'collective-start',
      blockerRank: blocker,
      upstream: cause,
      observations: [...obs, ...net.obs],
      alternative: 'network',
      ruleOutMetric: 'link-counters',
    };
  }
  if (seg.type === 'comm_exposed') {
    const net = networkObs(res, dep);
    return {
      ...base,
      category: 'communication',
      dependency: 'collective-transfer',
      blockerRank: net.degraded ? net.slowLink : -1,
      upstream: net.degraded ? 'network' : 'comm-volume',
      observations: net.obs,
      alternative: net.degraded ? 'comm-volume' : 'network',
      ruleOutMetric: 'link-counters',
    };
  }
  if (seg.type === 'ckpt_barrier') {
    // The barrier opens when the last rank has finished its optimizer step.
    const opts = res.nodes.filter((n) => n.type === 'opt' && n.step === seg.step);
    const last = opts.reduce((a, b) => (b.end > a.end + EPS ? b : a));
    const mineOpt = opts.find((n) => n.rank === seg.rank)!;
    return {
      ...base,
      category: 'checkpoint',
      dependency: 'checkpoint-barrier',
      blockerRank: last.rank,
      upstream: 'compute',
      observations: [
        { key: 'optReadyMs', rank: last.rank, value: last.end, peer: mineOpt.end },
        { key: 'computeMs', rank: last.rank, value: rankExcess(res, last.rank, seg.step).mine.compute, peer: rankExcess(res, last.rank, seg.step).peer.compute },
      ],
      alternative: 'checkpoint',
      ruleOutMetric: 'per-rank-compute-time',
    };
  }
  return {
    ...base,
    category: 'checkpoint',
    dependency: 'checkpoint-write',
    blockerRank: 0,
    upstream: 'checkpoint',
    observations: [{ key: 'checkpointMs', rank: 0, value: dep.end - dep.start }],
    alternative: 'data-read',
    ruleOutMetric: 'checkpoint-write-throughput',
  };
}

/** Model invariants as a list of violations (empty = all hold). */
export function checkTimeline(res: TimelineResult): string[] {
  const bad: string[] = [];
  for (const n of res.nodes) {
    if (n.end < n.start - EPS) bad.push(`node ${n.i}: negative duration`);
    for (const p of n.preds) if (res.nodes[p].end > n.start + EPS) bad.push(`node ${n.i} (${n.type}) starts before predecessor ${p} ends`);
  }
  for (const lane of res.lanes) {
    const list = res.segs.filter((s) => s.lane === lane.id).sort((a, b) => a.t0 - b.t0);
    for (let i = 0; i < list.length; i++) {
      if (list[i].t1 - list[i].t0 <= 0) bad.push(`${list[i].id}: non-positive length`);
      if (i > 0 && list[i].t0 < list[i - 1].t1 - EPS) bad.push(`${list[i].id}: overlaps ${list[i - 1].id}`);
      if (!lane.link && i > 0 && list[i].t0 > list[i - 1].t1 + EPS) bad.push(`${list[i].id}: unexplained gap on ${lane.id}`);
    }
    if (!lane.link && list.length && list[0].t0 > EPS) bad.push(`${lane.id}: does not start at 0`);
  }
  // One collective at a time, and one loader batch at a time per rank.
  const serial = (ns: TNode[], what: string) => {
    for (let i = 1; i < ns.length; i++) if (ns[i].start < ns[i - 1].end - EPS) bad.push(`${what}: ${ns[i].i} overlaps ${ns[i - 1].i}`);
  };
  serial(res.nodes.filter((n) => n.type === 'coll'), 'link');
  for (let r = 0; r < res.input.ranks; r++) serial(res.nodes.filter((n) => n.type === 'load' && n.rank === r), `loader ${r}`);
  return bad;
}
