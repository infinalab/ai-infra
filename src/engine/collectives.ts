/**
 * Collective communication on small arrays, executed for real.
 *
 * Everything here is a pure function over plain number arrays. "Rank" is one participant of a process
 * group; `inputs[r]` is the array rank r contributes. The numeric semantics of AllReduce / AllGather /
 * ReduceScatter follow the NCCL collectives page (source id `nccl`); the ring schedule, the timeout model,
 * the bucket schedule and the time estimate are this site's teaching models and say so in their JSDoc.
 *
 * Bounds: 1..MAX_RANKS ranks, at most MAX_ELEMS elements per rank. Functions throw a RangeError for
 * malformed input; contract problems between participants are reported as data by `checkContract` /
 * `runCollective`, never thrown.
 */
import { Rng } from './rng';

export type ReduceOp = 'sum' | 'min' | 'max';
export type CollectiveKind = 'all_reduce' | 'all_gather' | 'reduce_scatter';
export type Dtype = 'bfloat16' | 'float16' | 'float32' | 'float64';

/** Bytes per element. */
export const DTYPE_BYTES: Record<Dtype, number> = { bfloat16: 2, float16: 2, float32: 4, float64: 8 };
export const MAX_RANKS = 16;
export const MAX_ELEMS = 4096;

const combine = (a: number, b: number, op: ReduceOp): number => (op === 'sum' ? a + b : op === 'min' ? Math.min(a, b) : Math.max(a, b));
const mod = (a: number, n: number): number => ((a % n) + n) % n;

function assertRect(inputs: number[][]): { ranks: number; n: number } {
  const ranks = inputs.length;
  if (ranks < 1 || ranks > MAX_RANKS) throw new RangeError(`collective needs 1..${MAX_RANKS} ranks, got ${ranks}`);
  const n = inputs[0].length;
  if (n > MAX_ELEMS) throw new RangeError(`at most ${MAX_ELEMS} elements per rank, got ${n}`);
  for (let r = 0; r < ranks; r++) {
    if (inputs[r].length !== n) throw new RangeError(`rank ${r} contributes ${inputs[r].length} elements, rank 0 contributes ${n}`);
    for (const v of inputs[r]) if (!Number.isFinite(v)) throw new RangeError(`rank ${r} holds a non-finite value`);
  }
  return { ranks, n };
}

/** Element-wise reduction over ranks, folded in rank order 0, 1, 2 … */
export function reduceElementwise(inputs: number[][], op: ReduceOp): number[] {
  assertRect(inputs);
  const out = inputs[0].slice();
  for (let r = 1; r < inputs.length; r++) for (let i = 0; i < out.length; i++) out[i] = combine(out[i], inputs[r][i], op);
  return out;
}

/**
 * AllReduce: each rank provides N values; every rank receives the same N reduced values.
 * @returns one output array per rank (all identical, separate copies)
 */
export function allReduce(inputs: number[][], op: ReduceOp = 'sum'): number[][] {
  const reduced = reduceElementwise(inputs, op);
  return inputs.map(() => reduced.slice());
}

/**
 * AllGather: each of k ranks provides N values; every rank receives k·N values ordered by rank index.
 */
export function allGather(inputs: number[][]): number[][] {
  assertRect(inputs);
  const all = inputs.flat();
  if (all.length > MAX_ELEMS * MAX_RANKS) throw new RangeError('gathered output too large');
  return inputs.map(() => all.slice());
}

/**
 * ReduceScatter: each of k ranks provides k·N values; the element-wise reduction is cut into k equal blocks
 * and rank i receives block i (N values).
 */
export function reduceScatter(inputs: number[][], op: ReduceOp = 'sum'): number[][] {
  const { ranks, n } = assertRect(inputs);
  if (n % ranks !== 0) throw new RangeError(`reduce_scatter needs a length divisible by the number of ranks (${n} elements, ${ranks} ranks)`);
  const reduced = reduceElementwise(inputs, op);
  const block = n / ranks;
  return inputs.map((_, r) => reduced.slice(r * block, (r + 1) * block));
}

/** Deterministic small integer arrays for demos and tests: `ranks` arrays of `n` integers in [lo, hi]. */
export function seededArrays(seed: number, ranks: number, n: number, lo = -9, hi = 9): number[][] {
  if (ranks < 1 || ranks > MAX_RANKS || n < 0 || n > MAX_ELEMS) throw new RangeError('seededArrays: out of bounds');
  const rng = new Rng(seed);
  return Array.from({ length: ranks }, () => Array.from({ length: n }, () => rng.int(lo, hi)));
}

// ---------------------------------------------------------------------------------------------
// Ring AllReduce, step by step
// ---------------------------------------------------------------------------------------------

export interface RingTransfer {
  from: number;
  to: number;
  /** Chunk index; chunk c covers elements [lo, hi). */
  chunk: number;
  lo: number;
  hi: number;
  /** The values on the wire (copied from the sender's buffer before the step). */
  values: number[];
  bytes: number;
}

export interface RingFrame {
  index: number;
  phase: 'init' | 'reduce_scatter' | 'all_gather';
  /** 1-based step inside the phase; 0 for the initial frame. */
  step: number;
  transfers: RingTransfer[];
  /** Buffer of every rank after this step. */
  buffers: number[][];
  /** contributions[r][c]: how many ranks' inputs are folded into rank r's copy of chunk c (D = fully reduced). */
  contributions: number[][];
}

export interface RingTrace {
  ranks: number;
  n: number;
  op: ReduceOp;
  elemBytes: number;
  /** Chunk c covers elements [chunks[c][0], chunks[c][1]). */
  chunks: [number, number][];
  /** frames[0] is the input state; then D−1 reduce-scatter steps and D−1 all-gather steps. */
  frames: RingFrame[];
  /** Final buffers, produced by executing the steps. */
  result: number[][];
  /** Bytes each rank sent over the whole trace. */
  bytesSentPerRank: number[];
}

/**
 * Ring AllReduce as a teaching schedule: the array is cut into D chunks and the ranks form a ring r → r+1.
 *
 * Phase 1 (reduce-scatter, D−1 steps): in step s (0-based) rank r sends its current copy of chunk
 * (r − s − 1) mod D to rank r+1, which folds it into its own copy. Afterwards rank r holds the fully
 * reduced chunk r — the same placement ReduceScatter defines.
 * Phase 2 (all-gather, D−1 steps): in step s rank r forwards the finished chunk (r − s) mod D to rank r+1,
 * which overwrites its copy.
 *
 * All sends of a step happen at once and read the buffers as they were before the step. The final state is
 * whatever the steps produce; nothing is copied from `allReduce`. For 'sum' on floating-point data each
 * chunk is added in a different rank order, so results can differ from a rank-ordered sum in the last bits;
 * with integers they are identical.
 *
 * This is one textbook algorithm. Real libraries choose algorithms by hardware and message; the NCCL
 * collectives page does not state which one is used.
 *
 * @param elemBytes bytes per element, used only for the `bytes` fields
 */
export function ringAllReduce(inputs: number[][], op: ReduceOp = 'sum', elemBytes = 4): RingTrace {
  const { ranks: D, n } = assertRect(inputs);
  if (D < 2) throw new RangeError('ring needs at least 2 ranks');
  const chunks: [number, number][] = Array.from({ length: D }, (_, c) => [Math.floor((c * n) / D), Math.floor(((c + 1) * n) / D)]);
  let buffers = inputs.map((a) => a.slice());
  let contributions = inputs.map(() => Array.from({ length: D }, () => 1));
  const frames: RingFrame[] = [{ index: 0, phase: 'init', step: 0, transfers: [], buffers: buffers.map((a) => a.slice()), contributions: contributions.map((a) => a.slice()) }];
  const bytesSentPerRank = Array.from({ length: D }, () => 0);
  for (const phase of ['reduce_scatter', 'all_gather'] as const) {
    for (let s = 0; s < D - 1; s++) {
      const before = buffers.map((a) => a.slice());
      const contribBefore = contributions.map((a) => a.slice());
      buffers = before.map((a) => a.slice());
      contributions = contribBefore.map((a) => a.slice());
      const transfers: RingTransfer[] = [];
      for (let r = 0; r < D; r++) {
        const c = phase === 'reduce_scatter' ? mod(r - s - 1, D) : mod(r - s, D);
        const to = (r + 1) % D;
        const [lo, hi] = chunks[c];
        const values = before[r].slice(lo, hi);
        for (let i = lo; i < hi; i++) buffers[to][i] = phase === 'reduce_scatter' ? combine(before[to][i], before[r][i], op) : before[r][i];
        contributions[to][c] = phase === 'reduce_scatter' ? contribBefore[r][c] + 1 : contribBefore[r][c];
        const bytes = (hi - lo) * elemBytes;
        bytesSentPerRank[r] += bytes;
        transfers.push({ from: r, to, chunk: c, lo, hi, values, bytes });
      }
      frames.push({ index: frames.length, phase, step: s + 1, transfers, buffers: buffers.map((a) => a.slice()), contributions: contributions.map((a) => a.slice()) });
    }
  }
  return { ranks: D, n, op, elemBytes, chunks, frames, result: buffers, bytesSentPerRank };
}

export interface RingTime {
  /** Communication rounds: 2(D−1). */
  steps: number;
  /** Seconds spent on per-round latency: 2(D−1)·α. */
  latencyS: number;
  /** Seconds spent moving bytes: 2(D−1)/D · S/β. */
  transferS: number;
  totalS: number;
  /** Bytes each rank sends in total: 2(D−1)/D · S. */
  bytesSentPerRank: number;
}

/**
 * Ring time estimate t ≈ 2(D−1)·α + 2(D−1)/D · S/β.
 *
 * Conditions: balanced ranks, equal chunks, one uncontended link per ring hop with the same effective rate,
 * no overlap with computation. Algorithm choice, congestion and overlap change real timings; this is not a
 * performance prediction for NCCL collectives in general.
 *
 * @param p.ranks D, number of participants (2..1024)
 * @param p.alphaS α, latency per communication round, seconds
 * @param p.messageBytes S, full message size per rank, bytes
 * @param p.betaBytesPerS β, assumed effective rate of one hop, bytes per second
 */
export function ringTimeEstimate(p: { ranks: number; alphaS: number; messageBytes: number; betaBytesPerS: number }): RingTime {
  const D = p.ranks;
  if (!Number.isInteger(D) || D < 2 || D > 1024) throw new RangeError('ring estimate needs 2..1024 ranks');
  if (!(p.alphaS >= 0) || !(p.messageBytes >= 0) || !(p.betaBytesPerS > 0)) throw new RangeError('ring estimate needs α ≥ 0, S ≥ 0, β > 0');
  const steps = 2 * (D - 1);
  const bytesSentPerRank = (steps / D) * p.messageBytes;
  const latencyS = steps * p.alphaS;
  const transferS = bytesSentPerRank / p.betaBytesPerS;
  return { steps, latencyS, transferS, totalS: latencyS + transferS, bytesSentPerRank };
}

// ---------------------------------------------------------------------------------------------
// Contract between participants; late or missing ranks
// ---------------------------------------------------------------------------------------------

/** What one rank believes the next collective call is. */
export interface CollectiveCall {
  rank: number;
  kind: CollectiveKind;
  op: ReduceOp;
  /** Number of elements this rank passes in. */
  count: number;
  dtype: Dtype;
  /** Which tensor / bucket this rank is communicating at this position of its call sequence. */
  tag: string;
}

export interface ContractViolation {
  code: 'participants' | 'kind' | 'op' | 'count' | 'dtype' | 'order';
  /** The rank that deviates from the majority (−1 when the group itself is incomplete). */
  rank: number;
  expected: string;
  actual: string;
}

export type ContractCheck = { ok: true } | { ok: false; violations: ContractViolation[] };

function majority(values: string[]): string {
  const count = new Map<string, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  let best = values[0];
  for (const v of values) if ((count.get(v) ?? 0) > (count.get(best) ?? 0)) best = v;
  return best; // ties: the value held by the lowest rank
}

/**
 * All participants of a collective must issue the same call: same operation, element count, dtype, and the
 * same position in the call order (modelled by `tag`). The deviating rank is the one that disagrees with
 * the majority. This model detects the mismatch; a real library may instead hang or return wrong numbers.
 */
export function checkContract(calls: CollectiveCall[], worldSize: number): ContractCheck {
  const violations: ContractViolation[] = [];
  const sorted = [...calls].sort((a, b) => a.rank - b.rank);
  const ranks = sorted.map((c) => c.rank);
  const expectedRanks = Array.from({ length: worldSize }, (_, i) => i);
  if (ranks.length !== worldSize || ranks.some((r, i) => r !== expectedRanks[i])) {
    violations.push({ code: 'participants', rank: -1, expected: `ranks 0..${worldSize - 1}`, actual: `[${ranks.join(', ')}]` });
    return { ok: false, violations };
  }
  const fields: [ContractViolation['code'], (c: CollectiveCall) => string][] = [
    ['order', (c) => c.tag],
    ['kind', (c) => c.kind],
    ['op', (c) => c.op],
    ['count', (c) => String(c.count)],
    ['dtype', (c) => c.dtype],
  ];
  for (const [code, get] of fields) {
    const want = majority(sorted.map(get));
    for (const c of sorted) if (get(c) !== want) violations.push({ code, rank: c.rank, expected: want, actual: get(c) });
  }
  return violations.length ? { ok: false, violations } : { ok: true };
}

export type RankWaitState = 'completed' | 'timed_out' | 'absent' | 'arrived_after_abort';

export interface RankWait {
  rank: number;
  /** When this rank entered the collective, ms; null if it never did. */
  arrivedAtMs: number | null;
  /** How long it sat inside the collective before it completed or gave up, ms. */
  waitedMs: number;
  state: RankWaitState;
  /** When this rank's log shows the timeout / abort, ms; null if it logs nothing about this collective. */
  reportedAtMs: number | null;
}

export type CollectiveOutcome =
  | { status: 'ok'; outputs: number[][]; completedAtMs: number; perRank: RankWait[]; slowestRank: number }
  | { status: 'contract_error'; violations: ContractViolation[] }
  | { status: 'timeout'; perRank: RankWait[]; originRanks: number[]; firstReporter: number; firstReportAtMs: number };

/**
 * Run one collective with a contract check and an arrival model.
 *
 * Teaching model of blocking: a collective can only make progress once every participant has entered it.
 * A rank that entered at time a waits until the last participant arrives. If that wait exceeds
 * `timeoutMs`, the waiting rank reports a timeout at a + timeoutMs and the job aborts. The rank that
 * reports first is therefore the one that arrived EARLIEST — typically a healthy rank — while the origin
 * is the rank that arrived last or never. A rank that arrives after the abort finds the group gone.
 *
 * @param p.arrivalsMs arrivalsMs[r]: when rank r enters the collective (ms ≥ 0), or null if it never does
 * @param p.timeoutMs watchdog limit for one collective, ms
 * @param p.commMs time the exchange itself takes once everyone is present, ms
 */
export function runCollective(p: { calls: CollectiveCall[]; inputs: number[][]; arrivalsMs: (number | null)[]; timeoutMs: number; commMs: number }): CollectiveOutcome {
  const world = p.inputs.length;
  if (world < 1 || world > MAX_RANKS) throw new RangeError(`collective needs 1..${MAX_RANKS} ranks`);
  if (p.arrivalsMs.length !== world) throw new RangeError('one arrival time per rank is required');
  if (!(p.timeoutMs > 0) || !(p.commMs >= 0)) throw new RangeError('timeoutMs must be > 0 and commMs ≥ 0');
  const contract = checkContract(p.calls, world);
  if (!contract.ok) return { status: 'contract_error', violations: contract.violations };
  for (const c of p.calls) if (p.inputs[c.rank].length !== c.count) return { status: 'contract_error', violations: [{ code: 'count', rank: c.rank, expected: String(c.count), actual: String(p.inputs[c.rank].length) }] };
  for (const a of p.arrivalsMs) if (a !== null && !(a >= 0 && Number.isFinite(a))) throw new RangeError('arrival times must be finite and ≥ 0, or null');
  const present = p.arrivalsMs.filter((a): a is number => a !== null);
  const anyAbsent = present.length < world;
  const lastArrival = present.length ? Math.max(...present) : 0;
  const allPresentAt = anyAbsent ? Infinity : lastArrival;
  const timedOut = p.arrivalsMs.map((a) => a !== null && allPresentAt - a > p.timeoutMs);
  if (!timedOut.some(Boolean)) {
    // Only reachable when every rank is present: an absent rank makes every other wait infinite.
    const kind = p.calls[0].kind;
    const op = p.calls[0].op;
    const outputs = kind === 'all_reduce' ? allReduce(p.inputs, op) : kind === 'all_gather' ? allGather(p.inputs) : reduceScatter(p.inputs, op);
    const perRank = p.arrivalsMs.map((a, rank): RankWait => ({ rank, arrivedAtMs: a, waitedMs: lastArrival - (a as number), state: 'completed', reportedAtMs: null }));
    return { status: 'ok', outputs, completedAtMs: lastArrival + p.commMs, perRank, slowestRank: p.arrivalsMs.indexOf(lastArrival) };
  }
  const reports = p.arrivalsMs.map((a, r) => (timedOut[r] ? (a as number) + p.timeoutMs : Infinity));
  const firstReportAtMs = Math.min(...reports);
  const firstReporter = reports.indexOf(firstReportAtMs);
  const perRank = p.arrivalsMs.map((a, rank): RankWait => {
    if (a === null) return { rank, arrivedAtMs: null, waitedMs: 0, state: 'absent', reportedAtMs: null };
    if (timedOut[rank]) return { rank, arrivedAtMs: a, waitedMs: p.timeoutMs, state: 'timed_out', reportedAtMs: a + p.timeoutMs };
    if (a >= firstReportAtMs) return { rank, arrivedAtMs: a, waitedMs: 0, state: 'arrived_after_abort', reportedAtMs: a };
    // Entered before the abort and had not yet exceeded its own limit when the first timeout fired.
    return { rank, arrivedAtMs: a, waitedMs: firstReportAtMs - a, state: 'timed_out', reportedAtMs: firstReportAtMs };
  });
  const originRanks = anyAbsent ? p.arrivalsMs.flatMap((a, r) => (a === null ? [r] : [])) : [p.arrivalsMs.indexOf(lastArrival)];
  return { status: 'timeout', perRank, originRanks, firstReporter, firstReportAtMs };
}

// ---------------------------------------------------------------------------------------------
// Data-parallel gradient semantics
// ---------------------------------------------------------------------------------------------

export type Reduction = 'mean' | 'sum';

export interface SyncedGradient {
  /** Local gradient of each rank under the chosen loss reduction. */
  local: number[][];
  /** SUM AllReduce of the local gradients (what the wire computes). */
  summed: number[];
  /** What every replica applies: `summed`, divided by the number of ranks when sync is 'mean'. */
  synced: number[];
  /** Gradient of the mean loss over all samples of all ranks: the usual reference. */
  globalMean: number[];
  /** synced = scale × globalMean when every rank has the same number of samples; null otherwise. */
  scale: number | null;
}

/**
 * Data-parallel gradient from per-sample gradients.
 *
 * `perSample[r][i]` is the gradient vector of sample i on rank r. The local gradient is their mean or sum
 * (the loss reduction); synchronisation is a SUM AllReduce optionally followed by division by the number of
 * ranks ('mean'). With equal local batch sizes b and D ranks:
 * scale = (b if loss is summed else 1) × (D if sync is a plain sum else 1).
 * Loss reduction, reduce operation and later normalisation decide the scale together.
 */
export function syncedGradient(perSample: number[][][], lossReduction: Reduction, sync: Reduction): SyncedGradient {
  const D = perSample.length;
  if (D < 1 || D > MAX_RANKS) throw new RangeError(`need 1..${MAX_RANKS} ranks`);
  if (perSample.some((s) => s.length < 1)) throw new RangeError('every rank needs at least one sample');
  const local = perSample.map((samples) => {
    const sum = reduceElementwise(samples, 'sum');
    return lossReduction === 'mean' ? sum.map((v) => v / samples.length) : sum;
  });
  const summed = allReduce(local, 'sum')[0];
  const synced = sync === 'mean' ? summed.map((v) => v / D) : summed;
  const all = perSample.flat();
  const globalMean = reduceElementwise(all, 'sum').map((v) => v / all.length);
  const b = perSample[0].length;
  const equal = perSample.every((s) => s.length === b);
  return { local, summed, synced, globalMean, scale: equal ? gradientScale({ lossReduction, sync, world: D, localBatch: b }) : null };
}

/** Scale of the applied gradient relative to the gradient of the global mean loss, for equal local batches. */
export function gradientScale(p: { lossReduction: Reduction; sync: Reduction; world: number; localBatch: number }): number {
  return (p.lossReduction === 'sum' ? p.localBatch : 1) * (p.sync === 'sum' ? p.world : 1);
}

export interface UnevenLoss {
  /** Mean loss per valid token on each rank (0 for a rank with no valid token). */
  rankMeans: number[];
  /** Unweighted average of the rank means: what "average the per-rank mean loss" computes. */
  meanOfRankMeans: number;
  /** Σ loss / Σ tokens over all ranks: the token-weighted objective. */
  globalTokenMean: number;
  /** meanOfRankMeans − globalTokenMean. */
  gap: number;
  totalTokens: number;
  totalLoss: number;
  /** Weight one token of rank r gets under the unweighted average: 1 / (D · n_r). */
  tokenWeightUnweighted: number[];
  /** Weight every token gets under the global objective: 1 / Σ n. */
  tokenWeightGlobal: number;
  /** Factor w_r = D · n_r / Σ n: averaging w_r · rankMean_r over ranks gives the global token mean. */
  correction: number[];
  /** Average of correction[r] · rankMeans[r]; equals globalTokenMean up to rounding. */
  correctedMean: number;
  emptyRanks: number[];
}

/**
 * Uneven valid-token counts across ranks. Each rank reports its mean loss per valid token and how many valid
 * tokens it had. The totals are obtained with one SUM AllReduce over [loss_sum, token_count].
 * @param ranks meanLoss in nats per token (any unit works), tokens = number of unmasked loss targets
 */
export function unevenTokenLoss(ranks: { meanLoss: number; tokens: number }[]): UnevenLoss {
  const D = ranks.length;
  if (D < 1 || D > MAX_RANKS) throw new RangeError(`need 1..${MAX_RANKS} ranks`);
  for (const r of ranks) if (!(r.tokens >= 0) || !Number.isFinite(r.meanLoss)) throw new RangeError('tokens must be ≥ 0 and meanLoss finite');
  const rankMeans = ranks.map((r) => (r.tokens > 0 ? r.meanLoss : 0));
  const [totalLoss, totalTokens] = allReduce(ranks.map((r, i) => [rankMeans[i] * r.tokens, r.tokens]), 'sum')[0];
  if (!(totalTokens > 0)) throw new RangeError('at least one rank needs a valid token');
  const globalTokenMean = totalLoss / totalTokens;
  const meanOfRankMeans = rankMeans.reduce((a, b) => a + b, 0) / D;
  const correction = ranks.map((r) => (D * r.tokens) / totalTokens);
  return {
    rankMeans,
    meanOfRankMeans,
    globalTokenMean,
    gap: meanOfRankMeans - globalTokenMean,
    totalTokens,
    totalLoss,
    tokenWeightUnweighted: ranks.map((r) => (r.tokens > 0 ? 1 / (D * r.tokens) : 0)),
    tokenWeightGlobal: 1 / totalTokens,
    correction,
    correctedMean: rankMeans.reduce((a, m, i) => a + correction[i] * m, 0) / D,
    emptyRanks: ranks.flatMap((r, i) => (r.tokens > 0 ? [] : [i])),
  };
}

// ---------------------------------------------------------------------------------------------
// Gradient buckets, overlap with backward, accumulation
// ---------------------------------------------------------------------------------------------

export interface ParamSpec {
  name: string;
  /** Gradient size, bytes. */
  bytes: number;
}

export interface Bucket {
  index: number;
  /** Parameter names in the order their gradients become ready (reverse registration order). */
  params: string[];
  bytes: number;
}

/**
 * Group parameters into buckets by a size cap, walking the parameter list in REVERSE registration order
 * (in this teaching model backward produces the gradient of the last-registered parameter first).
 * A bucket is closed when adding the next parameter would exceed the cap; a parameter larger than the cap
 * gets a bucket of its own.
 * @param capBytes bucket size cap, bytes
 */
export function buildBuckets(params: ParamSpec[], capBytes: number): Bucket[] {
  if (params.length > 2000) throw new RangeError('at most 2000 parameters');
  if (!(capBytes > 0)) throw new RangeError('capBytes must be > 0');
  const buckets: Bucket[] = [];
  let cur: Bucket | null = null;
  for (let i = params.length - 1; i >= 0; i--) {
    const p = params[i];
    if (!(p.bytes > 0)) throw new RangeError(`parameter ${p.name} needs bytes > 0`);
    if (cur && cur.bytes + p.bytes > capBytes) {
      buckets.push(cur);
      cur = null;
    }
    cur ??= { index: buckets.length, params: [], bytes: 0 };
    cur.params.push(p.name);
    cur.bytes += p.bytes;
  }
  if (cur) buckets.push(cur);
  return buckets;
}

export interface ScheduleEvent {
  id: string;
  lane: 'backward' | 'comm';
  kind: 'compute' | 'comm';
  t0: number;
  t1: number;
  label: string;
  bucket: number;
  bytes: number;
}

export interface BucketSchedule {
  buckets: Bucket[];
  events: ScheduleEvent[];
  /** When backward finishes, ms. */
  backwardEndMs: number;
  /** Sum of all bucket allreduce durations, ms. */
  commTotalMs: number;
  /** Communication time that runs while backward is still computing, ms. */
  overlappedMs: number;
  /** Communication time after backward has finished: the part the step actually waits for, ms. */
  exposedMs: number;
  /** When the last allreduce finishes (the optimizer can step), ms. */
  stepEndMs: number;
}

/**
 * Deterministic schedule of one backward pass with bucketed gradient allreduce.
 *
 * Backward computes parameter gradients in reverse registration order, each taking
 * bytes × backwardMsPerByte. A bucket is ready when its last gradient is ready. Allreduces run one at a
 * time in bucket order; bucket k takes alphaMs + bytes / bytesPerMs. With `overlap` a bucket's allreduce
 * starts as soon as it is ready and the channel is free; without it every allreduce waits for the end of
 * backward. Assumption: communication does not slow the backward computation down.
 */
export function bucketSchedule(p: { params: ParamSpec[]; capBytes: number; backwardMsPerByte: number; alphaMs: number; bytesPerMs: number; overlap: boolean }): BucketSchedule {
  if (!(p.backwardMsPerByte >= 0) || !(p.alphaMs >= 0) || !(p.bytesPerMs > 0)) throw new RangeError('bucketSchedule: rates out of range');
  const buckets = buildBuckets(p.params, p.capBytes);
  const size = new Map(p.params.map((x) => [x.name, x.bytes]));
  const events: ScheduleEvent[] = [];
  let t = 0;
  const ready: number[] = [];
  for (const b of buckets) {
    const t0 = t;
    for (const name of b.params) t += (size.get(name) ?? 0) * p.backwardMsPerByte;
    ready.push(t);
    events.push({ id: `bw${b.index}`, lane: 'backward', kind: 'compute', t0, t1: t, label: `grad b${b.index}`, bucket: b.index, bytes: b.bytes });
  }
  const backwardEndMs = t;
  let free = p.overlap ? 0 : backwardEndMs;
  let commTotalMs = 0;
  let overlappedMs = 0;
  for (const b of buckets) {
    const t0 = Math.max(free, ready[b.index]);
    const dur = p.alphaMs + b.bytes / p.bytesPerMs;
    const t1 = t0 + dur;
    events.push({ id: `ar${b.index}`, lane: 'comm', kind: 'comm', t0, t1, label: `allreduce b${b.index}`, bucket: b.index, bytes: b.bytes });
    commTotalMs += dur;
    overlappedMs += Math.max(0, Math.min(t1, backwardEndMs) - t0);
    free = t1;
  }
  const stepEndMs = Math.max(backwardEndMs, free);
  return { buckets, events, backwardEndMs, commTotalMs, overlappedMs, exposedMs: stepEndMs - backwardEndMs, stepEndMs };
}

export interface Accumulated {
  /** Accumulated SUM over micro-batches and ranks, as seen by each rank after the last synchronisation. */
  summed: number[][];
  /** summed / (ranks × microBatches): the mean over all micro-batch gradients. */
  mean: number[];
  /** Number of AllReduce calls issued. */
  collectives: number;
  /** Elements each rank passed into AllReduce in total. */
  elementsCommunicated: number;
}

/**
 * Gradient accumulation over A micro-batches. `grads[m][r]` is rank r's local gradient of micro-batch m.
 * With `noSync` the ranks add their local gradients for all micro-batches and issue ONE AllReduce at the
 * end (the idea behind a no_sync-style context); without it they AllReduce every micro-batch and add the
 * results. Because SUM is linear both give the same accumulated gradient (bit-identical for integers,
 * equal up to rounding for floats) — only the amount of communication differs.
 */
export function accumulateGradients(grads: number[][][], noSync: boolean): Accumulated {
  const A = grads.length;
  if (A < 1 || A > 64) throw new RangeError('1..64 micro-batches');
  const D = grads[0].length;
  const n = grads[0][0].length;
  let summed: number[][];
  let collectives = 0;
  if (noSync) {
    const local = Array.from({ length: D }, (_, r) => reduceElementwise(grads.map((g) => g[r]), 'sum'));
    summed = allReduce(local, 'sum');
    collectives = 1;
  } else {
    summed = Array.from({ length: D }, () => Array.from({ length: n }, () => 0));
    for (const g of grads) {
      const out = allReduce(g, 'sum');
      summed = summed.map((acc, r) => acc.map((v, i) => v + out[r][i]));
      collectives++;
    }
  }
  return { summed, mean: summed[0].map((v) => v / (D * A)), collectives, elementsCommunicated: collectives * n };
}

export interface AccumulationTime {
  collectives: number;
  /** Total compute time of the optimizer step, ms. */
  computeMs: number;
  /** Total communication time of the optimizer step, ms (no overlap assumed here). */
  commMs: number;
  stepMs: number;
}

/**
 * Time of one optimizer step with A micro-batches, no overlap: A × microMs of compute plus one allreduce
 * of commMs per synchronised micro-batch (A without no_sync, 1 with it).
 */
export function accumulationTime(p: { accumulation: number; noSync: boolean; microMs: number; commMs: number }): AccumulationTime {
  if (!Number.isInteger(p.accumulation) || p.accumulation < 1 || p.accumulation > 1024) throw new RangeError('accumulation must be 1..1024');
  const collectives = p.noSync ? 1 : p.accumulation;
  const computeMs = p.accumulation * p.microMs;
  const commMs = collectives * p.commMs;
  return { collectives, computeMs, commMs, stepMs: computeMs + commMs };
}
