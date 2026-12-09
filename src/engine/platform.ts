/**
 * Training-platform teaching models for Lab D:
 *  (a) an explicit job lifecycle state machine with Retry and Resume branches;
 *  (b) a small discrete-time cluster scheduler with quota, gang and topology constraints;
 *  (c) a run manifest that ties a run to code, environment, data release, tokenizer and policies.
 *
 * Everything here is this site's teaching model. The scheduling policy is deliberately simple and
 * is NOT the algorithm of any real scheduler. No randomness is used: the same input gives the same output.
 */
import { fnv1a, hex8 } from './corpus';
import { defaultRun } from './run';
import { TOKENIZER_VERSION } from './tokens';

/* ====================================================================== */
/* (a) Job lifecycle                                                       */
/* ====================================================================== */

export type JobState = 'Submitted' | 'Queued' | 'Admitted' | 'Initializing' | 'Running' | 'Completed' | 'Failed' | 'Cancelled';
export const JOB_STATES: JobState[] = ['Submitted', 'Queued', 'Admitted', 'Initializing', 'Running', 'Completed', 'Failed', 'Cancelled'];
export const TERMINAL_STATES: JobState[] = ['Completed', 'Cancelled'];

/**
 * Events. The first group changes the job state. `train`, `ckpt_begin` and `ckpt_commit` do not:
 * training progress and checkpoint writing are activities that happen while the job stays Running.
 */
export type JobEvent =
  | 'enqueue' // Submitted → Queued: the request was validated and entered a queue
  | 'admit' // Queued → Admitted: quota and placement were granted
  | 'start_init' // Admitted → Initializing: workers are created, processes rendezvous
  | 'workers_ready' // Initializing → Running: every worker joined; state is loaded if resuming
  | 'finish' // Running → Completed
  | 'fail' // Admitted / Initializing / Running → Failed
  | 'cancel' // any non-terminal state → Cancelled
  | 'retry' // Failed → Queued, new attempt from step 0
  | 'resume' // Failed → Queued, new attempt from the last committed checkpoint
  | 'train' // Running: advance the global step
  | 'ckpt_begin' // Running: start writing a checkpoint of the current step
  | 'ckpt_commit'; // Running: the write finished and the commit marker was published
export const JOB_EVENTS: JobEvent[] = ['enqueue', 'admit', 'start_init', 'workers_ready', 'train', 'ckpt_begin', 'ckpt_commit', 'finish', 'fail', 'cancel', 'retry', 'resume'];

/** State-changing transitions: from → event → to. Anything not listed is illegal. */
export const TRANSITIONS: Record<JobState, Partial<Record<JobEvent, JobState>>> = {
  Submitted: { enqueue: 'Queued', cancel: 'Cancelled' },
  Queued: { admit: 'Admitted', cancel: 'Cancelled' },
  Admitted: { start_init: 'Initializing', fail: 'Failed', cancel: 'Cancelled' },
  Initializing: { workers_ready: 'Running', fail: 'Failed', cancel: 'Cancelled' },
  Running: { finish: 'Completed', fail: 'Failed', cancel: 'Cancelled' },
  Completed: {},
  Failed: { retry: 'Queued', resume: 'Queued', cancel: 'Cancelled' },
  Cancelled: {},
};

export type RejectReason = 'illegal_transition' | 'not_running' | 'write_in_progress' | 'no_write_in_progress' | 'no_committed_checkpoint' | 'target_not_reached' | 'target_reached' | 'nothing_new_to_save' | 'attempt_limit' | 'log_full';

export interface JobLogEntry {
  /** Position in the log, starting at 1. */
  seq: number;
  event: JobEvent;
  from: JobState;
  to: JobState;
  attempt: number;
  /** Global optimizer step after the event. */
  step: number;
  accepted: boolean;
  reason?: RejectReason;
}

export interface Job {
  state: JobState;
  /** 1 for the first attempt; every Retry or Resume starts a new attempt. */
  attempt: number;
  /** Global optimizer step of the current attempt's model state. */
  step: number;
  /** Step the run is supposed to reach. */
  targetStep: number;
  /** Steps added by one `train` event. */
  stepsPerTrain: number;
  /** Checkpointing is an activity concurrent with Running, not a job state. */
  ckpt: {
    /** Step of the checkpoint being written, or null when no write is in progress. */
    writingStep: number | null;
    /** Steps of checkpoints whose commit marker was published, ascending. */
    committed: number[];
    /** Steps of checkpoints whose write was cut off by a failure or cancel. Never usable. */
    incomplete: number[];
  };
  /** How the current attempt started. */
  startedBy: 'submit' | 'retry' | 'resume';
  /** Step the current attempt restored from (0 for a fresh start or a retry). */
  restoredFromStep: number;
  maxAttempts: number;
  log: JobLogEntry[];
}

const MAX_LOG = 400;

/** @param targetStep steps to reach (1…100000); @param stepsPerTrain steps per `train` event (1…targetStep). */
export function newJob(targetStep = 60, stepsPerTrain = 10, maxAttempts = 5): Job {
  const T = Math.max(1, Math.min(100000, Math.floor(targetStep)));
  return {
    state: 'Submitted',
    attempt: 1,
    step: 0,
    targetStep: T,
    stepsPerTrain: Math.max(1, Math.min(T, Math.floor(stepsPerTrain))),
    ckpt: { writingStep: null, committed: [], incomplete: [] },
    startedBy: 'submit',
    restoredFromStep: 0,
    maxAttempts: Math.max(1, Math.min(20, Math.floor(maxAttempts))),
    log: [],
  };
}

export const lastCommitted = (job: Job): number | null => (job.ckpt.committed.length ? job.ckpt.committed[job.ckpt.committed.length - 1] : null);

/** Why an event would be rejected in the current state, or null if it is allowed. */
export function rejection(job: Job, event: JobEvent): RejectReason | null {
  if (job.log.length >= MAX_LOG) return 'log_full';
  if (event === 'train' || event === 'ckpt_begin' || event === 'ckpt_commit') {
    if (job.state !== 'Running') return 'not_running';
    if (event === 'train') return job.step >= job.targetStep ? 'target_reached' : null;
    if (event === 'ckpt_begin') return job.ckpt.writingStep !== null ? 'write_in_progress' : job.ckpt.committed.includes(job.step) || job.step === 0 ? 'nothing_new_to_save' : null;
    return job.ckpt.writingStep === null ? 'no_write_in_progress' : null;
  }
  if (TRANSITIONS[job.state][event] === undefined) return 'illegal_transition';
  if (event === 'finish' && job.step < job.targetStep) return 'target_not_reached';
  if ((event === 'retry' || event === 'resume') && job.attempt >= job.maxAttempts) return 'attempt_limit';
  if (event === 'resume' && lastCommitted(job) === null) return 'no_committed_checkpoint';
  return null;
}

export const allowedEvents = (job: Job): JobEvent[] => JOB_EVENTS.filter((e) => rejection(job, e) === null);

/**
 * Apply one event. A rejected event leaves the job unchanged except for a log entry marked `accepted: false`.
 * The input is never mutated.
 */
export function applyEvent(job: Job, event: JobEvent): Job {
  const why = rejection(job, event);
  const entry = (to: JobState, step: number, attempt: number): JobLogEntry => ({ seq: job.log.length + 1, event, from: job.state, to, attempt, step, accepted: why === null, ...(why ? { reason: why } : {}) });
  if (why !== null) return why === 'log_full' ? job : { ...job, log: [...job.log, entry(job.state, job.step, job.attempt)] };
  const next: Job = { ...job, ckpt: { writingStep: job.ckpt.writingStep, committed: [...job.ckpt.committed], incomplete: [...job.ckpt.incomplete] } };
  if (event === 'train') next.step = Math.min(job.targetStep, job.step + job.stepsPerTrain);
  else if (event === 'ckpt_begin') next.ckpt.writingStep = job.step;
  else if (event === 'ckpt_commit') {
    next.ckpt.committed.push(job.ckpt.writingStep!);
    next.ckpt.committed.sort((a, b) => a - b);
    next.ckpt.incomplete = next.ckpt.incomplete.filter((s) => s !== job.ckpt.writingStep);
    next.ckpt.writingStep = null;
  } else {
    next.state = TRANSITIONS[job.state][event]!;
    if ((event === 'fail' || event === 'cancel') && job.ckpt.writingStep !== null) {
      // A write that was cut off leaves files behind but no commit marker.
      if (!next.ckpt.incomplete.includes(job.ckpt.writingStep)) next.ckpt.incomplete.push(job.ckpt.writingStep);
      next.ckpt.writingStep = null;
    }
    if (event === 'retry') {
      next.attempt = job.attempt + 1;
      next.startedBy = 'retry';
      next.restoredFromStep = 0;
      next.step = 0;
    } else if (event === 'resume') {
      next.attempt = job.attempt + 1;
      next.startedBy = 'resume';
      next.restoredFromStep = lastCommitted(job)!;
      next.step = next.restoredFromStep;
    }
  }
  next.log = [...job.log, entry(next.state, next.step, next.attempt)];
  return next;
}

export function runEvents(events: JobEvent[], job: Job = newJob()): Job {
  return events.slice(0, MAX_LOG).reduce(applyEvent, job);
}

/** A scripted walk that shows a failure during a checkpoint write, then Resume. */
export const LIFECYCLE_SCRIPT: JobEvent[] = ['enqueue', 'admit', 'start_init', 'workers_ready', 'train', 'train', 'ckpt_begin', 'train', 'ckpt_commit', 'train', 'ckpt_begin', 'fail', 'resume', 'admit', 'start_init', 'workers_ready', 'train', 'train', 'train', 'train', 'finish'];

/* ====================================================================== */
/* (b) Cluster scheduler                                                   */
/* ====================================================================== */

export type Topology = 'required' | 'preferred' | 'none';

export interface ClusterSpec {
  /** Topology domains (think: racks or network blocks). 1…4. */
  domains: number;
  /** Nodes in each domain. 1…4. */
  nodesPerDomain: number;
  /** GPUs on each node. 1…8. */
  gpusPerNode: number;
}

export interface JobSpec {
  id: string;
  /** Quota group (tenant / team) that is charged for the GPUs. */
  group: string;
  /** GPUs requested. */
  gpus: number;
  /** Larger runs first. */
  priority: number;
  /** Tick at which the job is submitted. */
  submit: number;
  /** Ticks of work when the job has all requested GPUs inside one domain. */
  duration: number;
  /** All-or-nothing: the job needs every requested GPU before it may start. */
  gang: boolean;
  /**
   * `required`: all GPUs inside one topology domain, otherwise keep waiting.
   * `preferred`: one domain if possible, otherwise spread now. `none`: no preference.
   */
  topology: Topology;
}

export interface SchedConfig {
  cluster: ClusterSpec;
  jobs: JobSpec[];
  /** GPU quota per group. A group missing here is unlimited. */
  quota: Record<string, number>;
  /**
   * Teaching slowdown factor (≥ 1, dimensionless) applied to a job whose GPUs span more than one domain:
   * its effective duration is duration × slowdown. An editable assumption, not a measurement.
   */
  crossDomainSlowdown: number;
  /** false: strict order — the first job that cannot start blocks every job behind it. true: later jobs may start if they fit (no reservation). */
  backfill: boolean;
  /** Simulation horizon in ticks (capped at 400). */
  horizon: number;
}

export type WaitReason =
  | 'not_submitted'
  | 'quota' // the group's quota would be exceeded
  | 'insufficient_total' // fewer free GPUs than requested
  | 'topology' // enough free GPUs in total, but not inside one domain (required)
  | 'head_of_line'; // a job ahead in the order is waiting and backfill is off

export type SimState = 'Submitted' | 'Queued' | 'Running' | 'Completed';

export interface JobRun {
  id: string;
  /** Tick at which the job started, or null if it never did within the horizon. */
  start: number | null;
  /** Tick at which the job finished (exclusive end), or null. */
  finish: number | null;
  /** GPUs actually allocated (smaller than requested only for a non-gang job). */
  allocated: number;
  /** [node index, GPUs] pairs. */
  placement: { node: number; gpus: number }[];
  /** Domains touched by the placement. */
  domains: number[];
  /** duration × slowdown (if > 1 domain) × requested / allocated, rounded up; ticks. */
  effectiveDuration: number;
  /** Ticks spent Queued. */
  waited: number;
  /** Reason recorded at each tick the job was queued; the last one is the most recent. */
  waitReasons: { t: number; reason: WaitReason }[];
}

export interface Frame {
  t: number;
  /** For every node, the job id occupying each GPU slot, or null when free. */
  nodes: (string | null)[][];
  state: Record<string, SimState>;
  /** Why each queued job is still queued at this tick. */
  reason: Record<string, WaitReason>;
  freeTotal: number;
  freePerDomain: number[];
  usedPerGroup: Record<string, number>;
}

export interface SchedResult {
  config: SchedConfig;
  frames: Frame[];
  runs: Record<string, JobRun>;
  /** Tick at which the last job finished, or null if some job never finished within the horizon. */
  makespan: number | null;
  /** Empty when every invariant holds. */
  violations: string[];
}

const clampInt = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(x) ? x : lo)));

/** Enforce bounds so that no configuration can make the simulation large. */
export function clampSched(config: SchedConfig): SchedConfig {
  const cluster = { domains: clampInt(config.cluster.domains, 1, 4), nodesPerDomain: clampInt(config.cluster.nodesPerDomain, 1, 4), gpusPerNode: clampInt(config.cluster.gpusPerNode, 1, 8) };
  const total = cluster.domains * cluster.nodesPerDomain * cluster.gpusPerNode;
  const jobs = config.jobs.slice(0, 12).map((j) => ({ ...j, gpus: clampInt(j.gpus, 1, total), submit: clampInt(j.submit, 0, 200), duration: clampInt(j.duration, 1, 100), priority: clampInt(j.priority, 0, 100) }));
  const slow = Number.isFinite(config.crossDomainSlowdown) ? Math.max(1, Math.min(4, config.crossDomainSlowdown)) : 1;
  return { ...config, cluster, jobs, crossDomainSlowdown: slow, horizon: clampInt(config.horizon, 1, 400) };
}

export const domainOf = (cluster: ClusterSpec, node: number) => Math.floor(node / cluster.nodesPerDomain);

/**
 * Teaching placement rule (stated, not any real scheduler's):
 *  1. one domain if any has enough free GPUs — pick the domain with the least free capacity that still fits (best fit),
 *     lowest index on ties; inside a domain fill the fullest nodes first;
 *  2. otherwise, if the job may spread, take domains in order of most free GPUs until the request is met.
 * Returns null when the request cannot be placed under the job's constraints.
 */
function place(cluster: ClusterSpec, free: number[], want: number, topology: Topology, gang: boolean): { node: number; gpus: number }[] | null {
  const D = cluster.domains;
  const nodesOf = (d: number) => Array.from({ length: cluster.nodesPerDomain }, (_, i) => d * cluster.nodesPerDomain + i);
  const freeD = Array.from({ length: D }, (_, d) => nodesOf(d).reduce((s, n) => s + free[n], 0));
  const takeFrom = (domains: number[], need: number) => {
    const out: { node: number; gpus: number }[] = [];
    let left = need;
    for (const d of domains) {
      // Fullest nodes first (least free, but not zero), so that large holes stay available.
      const nodes = nodesOf(d).filter((n) => free[n] > 0).sort((a, b) => free[a] - free[b] || a - b);
      for (const n of nodes) {
        if (left === 0) break;
        const g = Math.min(free[n], left);
        out.push({ node: n, gpus: g });
        left -= g;
      }
    }
    return out;
  };
  const fits = Array.from({ length: D }, (_, d) => d).filter((d) => freeD[d] >= want).sort((a, b) => freeD[a] - freeD[b] || a - b);
  if (fits.length) return takeFrom([fits[0]], want);
  if (topology === 'required') {
    if (gang) return null;
    // Elastic job that must stay in one domain: take the roomiest domain, if it has anything.
    const best = Array.from({ length: D }, (_, d) => d).sort((a, b) => freeD[b] - freeD[a] || a - b)[0];
    return freeD[best] > 0 ? takeFrom([best], freeD[best]) : null;
  }
  const order = Array.from({ length: D }, (_, d) => d).sort((a, b) => freeD[b] - freeD[a] || a - b);
  const totalFree = freeD.reduce((s, x) => s + x, 0);
  if (totalFree >= want) return takeFrom(order, want);
  if (gang || totalFree === 0) return null;
  return takeFrom(order, totalFree);
}

/**
 * Run the scheduler over discrete ticks. At each tick: finished jobs release their GPUs, then queued jobs are
 * considered by (priority descending, submit time, id). A job starts only if its group quota, gang and topology
 * constraints are all met. Allocations never change after a job starts.
 */
export function simulate(input: SchedConfig): SchedResult {
  const config = clampSched(input);
  const { cluster } = config;
  const N = cluster.domains * cluster.nodesPerDomain;
  const G = cluster.gpusPerNode;
  const slots: (string | null)[][] = Array.from({ length: N }, () => Array<string | null>(G).fill(null));
  const runs: Record<string, JobRun> = {};
  for (const j of config.jobs) runs[j.id] = { id: j.id, start: null, finish: null, allocated: 0, placement: [], domains: [], effectiveDuration: 0, waited: 0, waitReasons: [] };
  const order = [...config.jobs].sort((a, b) => b.priority - a.priority || a.submit - b.submit || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const frames: Frame[] = [];
  const violations: string[] = [];
  const state: Record<string, SimState> = Object.fromEntries(config.jobs.map((j) => [j.id, 'Submitted' as SimState]));

  for (let t = 0; t <= config.horizon; t++) {
    // 1. release
    for (const j of config.jobs) {
      const r = runs[j.id];
      if (state[j.id] === 'Running' && r.finish !== null && r.finish <= t) {
        state[j.id] = 'Completed';
        for (const row of slots) for (let g = 0; g < G; g++) if (row[g] === j.id) row[g] = null;
      }
    }
    // 2. arrivals
    for (const j of config.jobs) if (state[j.id] === 'Submitted' && j.submit <= t) state[j.id] = 'Queued';
    // 3. admission in policy order
    const reason: Record<string, WaitReason> = {};
    let blocked = false;
    for (const j of order) {
      if (state[j.id] === 'Submitted') {
        reason[j.id] = 'not_submitted';
        continue;
      }
      if (state[j.id] !== 'Queued') continue;
      const free = slots.map((row) => row.filter((x) => x === null).length);
      const freeTotal = free.reduce((s, x) => s + x, 0);
      const used = config.jobs.filter((o) => o.group === j.group && state[o.id] === 'Running').reduce((s, o) => s + runs[o.id].allocated, 0);
      const quota = config.quota[j.group];
      let why: WaitReason | null = null;
      let placement: { node: number; gpus: number }[] | null = null;
      if (blocked && !config.backfill) why = 'head_of_line';
      else if (quota !== undefined && used + j.gpus > quota) why = 'quota';
      else {
        placement = place(cluster, free, j.gpus, j.topology, j.gang);
        if (!placement) why = freeTotal >= j.gpus ? 'topology' : 'insufficient_total';
      }
      if (why || !placement) {
        reason[j.id] = why ?? 'insufficient_total';
        runs[j.id].waitReasons.push({ t, reason: reason[j.id] });
        runs[j.id].waited++;
        blocked = true;
        continue;
      }
      const r = runs[j.id];
      r.placement = placement;
      r.allocated = placement.reduce((s, p) => s + p.gpus, 0);
      r.domains = [...new Set(placement.map((p) => domainOf(cluster, p.node)))].sort((a, b) => a - b);
      r.effectiveDuration = Math.ceil(j.duration * (r.domains.length > 1 ? config.crossDomainSlowdown : 1) * (j.gpus / r.allocated) - 1e-9);
      r.start = t;
      r.finish = t + r.effectiveDuration;
      for (const p of placement) {
        let left = p.gpus;
        for (let g = 0; g < G && left > 0; g++) {
          if (slots[p.node][g] === null) {
            slots[p.node][g] = j.id;
            left--;
          }
        }
        if (left > 0) violations.push(`t=${t}: node ${p.node} over-allocated by ${j.id}`);
      }
      state[j.id] = 'Running';
    }
    const free = slots.map((row) => row.filter((x) => x === null).length);
    const usedPerGroup: Record<string, number> = {};
    for (const j of config.jobs) if (state[j.id] === 'Running') usedPerGroup[j.group] = (usedPerGroup[j.group] ?? 0) + runs[j.id].allocated;
    frames.push({
      t,
      nodes: slots.map((row) => [...row]),
      state: { ...state },
      reason,
      freeTotal: free.reduce((s, x) => s + x, 0),
      freePerDomain: Array.from({ length: cluster.domains }, (_, d) => free.slice(d * cluster.nodesPerDomain, (d + 1) * cluster.nodesPerDomain).reduce((s, x) => s + x, 0)),
      usedPerGroup,
    });
    if (config.jobs.every((j) => state[j.id] === 'Completed')) break;
  }
  const done = config.jobs.every((j) => runs[j.id].finish !== null);
  const result: SchedResult = { config, frames, runs, makespan: done ? Math.max(0, ...config.jobs.map((j) => runs[j.id].finish!)) : null, violations };
  result.violations.push(...checkInvariants(result));
  return result;
}

/**
 * Independent re-check of the scheduler's contract on its own output:
 * no node holds more jobs than it has GPUs, quotas are respected, a gang job runs only with every GPU,
 * and a `required` job runs only inside one domain.
 */
export function checkInvariants(r: SchedResult): string[] {
  const bad: string[] = [];
  const { cluster } = r.config;
  const spec = new Map(r.config.jobs.map((j) => [j.id, j]));
  for (const f of r.frames) {
    const count = new Map<string, number>();
    const doms = new Map<string, Set<number>>();
    f.nodes.forEach((row, n) => {
      if (row.length !== cluster.gpusPerNode) bad.push(`t=${f.t}: node ${n} has ${row.length} slots`);
      for (const id of row) {
        if (id === null) continue;
        count.set(id, (count.get(id) ?? 0) + 1);
        if (!doms.has(id)) doms.set(id, new Set());
        doms.get(id)!.add(domainOf(cluster, n));
      }
    });
    for (const [id, c] of count) {
      const j = spec.get(id);
      if (!j) {
        bad.push(`t=${f.t}: unknown job ${id}`);
        continue;
      }
      if (f.state[id] !== 'Running') bad.push(`t=${f.t}: ${id} holds GPUs but is ${f.state[id]}`);
      if (c > j.gpus) bad.push(`t=${f.t}: ${id} holds ${c} > requested ${j.gpus}`);
      if (j.gang && c !== j.gpus) bad.push(`t=${f.t}: gang job ${id} runs with ${c}/${j.gpus} GPUs`);
      if (j.topology === 'required' && doms.get(id)!.size > 1) bad.push(`t=${f.t}: required-topology job ${id} spans ${doms.get(id)!.size} domains`);
    }
    for (const j of r.config.jobs) if (f.state[j.id] === 'Running' && !count.has(j.id)) bad.push(`t=${f.t}: ${j.id} is Running without GPUs`);
    for (const [g, used] of Object.entries(f.usedPerGroup)) {
      const q = r.config.quota[g];
      if (q !== undefined && used > q) bad.push(`t=${f.t}: group ${g} uses ${used} > quota ${q}`);
    }
  }
  return bad;
}

/** Id of the job that the default scenario is built around. */
export const FOCUS_JOB = 'atlas-pretrain';

export interface FocusOptions {
  gpus: number;
  topology: Topology;
  gang: boolean;
  /** Ticks of work with a compact placement. */
  duration: number;
  crossDomainSlowdown: number;
  backfill: boolean;
}
export const DEFAULT_FOCUS: FocusOptions = { gpus: 8, topology: 'required', gang: true, duration: 10, crossDomainSlowdown: 1.5, backfill: false };

/**
 * The Lab D teaching cluster: 2 domains × 2 nodes × 4 "Teaching GPUs" = 16 GPUs, two quota groups.
 * Three small jobs arrive first and leave each domain half full; the focus job then asks for 8 GPUs.
 * One tick is one teaching minute.
 */
export function defaultScenario(focus: Partial<FocusOptions> = {}): SchedConfig {
  const f = { ...DEFAULT_FOCUS, ...focus };
  return {
    cluster: { domains: 2, nodesPerDomain: 2, gpusPerNode: 4 },
    quota: { research: 12, apps: 8 },
    crossDomainSlowdown: f.crossDomainSlowdown,
    backfill: f.backfill,
    horizon: 200,
    jobs: [
      { id: 'eval-sweep', group: 'apps', gpus: 4, priority: 5, submit: 0, duration: 2, gang: true, topology: 'none' },
      { id: 'sft-small', group: 'research', gpus: 4, priority: 5, submit: 0, duration: 20, gang: true, topology: 'none' },
      { id: 'embed-batch', group: 'apps', gpus: 4, priority: 5, submit: 0, duration: 6, gang: true, topology: 'none' },
      { id: FOCUS_JOB, group: 'research', gpus: f.gpus, priority: 8, submit: 2, duration: f.duration, gang: f.gang, topology: f.topology },
      { id: 'notebook', group: 'apps', gpus: 4, priority: 3, submit: 3, duration: 5, gang: true, topology: 'none' },
    ],
  };
}

export interface PlacementChoice {
  start: number | null;
  finish: number | null;
  domains: number;
  allocated: number;
  effectiveDuration: number;
  waited: number;
  /** Finish tick of every other job under this choice. */
  others: Record<string, number | null>;
  makespan: number | null;
}
export interface SpreadVsWait {
  /** The focus job may spread across domains (`preferred`): it starts as soon as the GPUs exist anywhere. */
  spread: PlacementChoice;
  /** The focus job insists on one domain (`required`): it waits for a compact placement. */
  wait: PlacementChoice;
  /** Which choice finishes the focus job earlier; `tie` when equal, null if either never finishes. */
  earlier: 'spread' | 'wait' | 'tie' | null;
  /**
   * Slowdown at which both choices finish at the same tick, ignoring rounding:
   * (wait.finish − spread.start) / duration. Null when the spread run was compact anyway.
   */
  breakEvenSlowdown: number | null;
}

/** Run the same scenario twice, changing only the focus job's topology requirement, and compare. */
export function compareSpreadVsWait(config: SchedConfig, focusId: string = FOCUS_JOB): SpreadVsWait {
  const run = (topology: Topology): PlacementChoice => {
    const r = simulate({ ...config, jobs: config.jobs.map((j) => (j.id === focusId ? { ...j, topology } : j)) });
    const me = r.runs[focusId];
    return { start: me.start, finish: me.finish, domains: me.domains.length, allocated: me.allocated, effectiveDuration: me.effectiveDuration, waited: me.waited, others: Object.fromEntries(r.config.jobs.filter((j) => j.id !== focusId).map((j) => [j.id, r.runs[j.id].finish])), makespan: r.makespan };
  };
  const spread = run('preferred');
  const wait = run('required');
  const spec = clampSched(config).jobs.find((j) => j.id === focusId);
  const earlier = spread.finish === null || wait.finish === null ? null : spread.finish < wait.finish ? 'spread' : spread.finish > wait.finish ? 'wait' : 'tie';
  const breakEven = spec && spread.start !== null && wait.finish !== null && spread.domains > 1 && spread.allocated === spec.gpus ? (wait.finish - spread.start) / spec.duration : null;
  return { spread, wait, earlier, breakEvenSlowdown: breakEven };
}

/* ====================================================================== */
/* (c) Run manifest                                                        */
/* ====================================================================== */

export interface RunManifest {
  run_id: string;
  /** Fictional revision of the training code. */
  code_revision: string;
  /** Fictional container image, pinned by digest. */
  environment_image: string;
  /** Immutable dataset release produced by the curation engine. */
  dataset_release: string;
  tokenizer_version: string;
  parallelism: { dp: number; tp: number; pp: number; micro_batch: number; accumulation: number; seq_len: number };
  seeds: { init: number; data_order: number; dropout: number };
  resources: { gpus: number; gpu_type: string; topology: Topology; gang: boolean; quota_group: string; priority: number };
  checkpoint_policy: { every_steps: number; mode: 'sync' | 'async'; keep_last: number; require_commit_marker: true };
  eval_definition: { suite: string; every_steps: number; contamination_checked_against: string };
}

export interface ManifestOptions {
  dp?: number;
  seed?: number;
  gpus?: number;
  topology?: Topology;
  gang?: boolean;
  ckptEvery?: number;
  ckptMode?: 'sync' | 'async';
}

/**
 * Build the run manifest of the Atlas-7B teaching run. Every value is fictional and deterministic;
 * `run_id` is a hash of the other fields, so changing any linked input yields a different run.
 */
export function buildRunManifest(o: ManifestOptions = {}): RunManifest {
  const run = defaultRun();
  const dp = clampInt(o.dp ?? run.config.dp, 1, 64);
  const seed = clampInt(o.seed ?? run.config.seed, 0, 1e6);
  const body: Omit<RunManifest, 'run_id'> = {
    code_revision: `atlas-train@${hex8(fnv1a('atlas-train:rev:7'))}`,
    environment_image: `registry.example/atlas-train:2.3@sha-${hex8(fnv1a('atlas-train:image:2.3'))}`,
    dataset_release: run.curation.manifest.release_id,
    tokenizer_version: TOKENIZER_VERSION,
    parallelism: { dp, tp: 1, pp: 1, micro_batch: run.config.microBatch, accumulation: run.config.accumulation, seq_len: run.config.pack.seqLen },
    seeds: { init: seed, data_order: seed + 1, dropout: seed + 2 },
    resources: { gpus: clampInt(o.gpus ?? DEFAULT_FOCUS.gpus, 1, 1024), gpu_type: 'Teaching GPU', topology: o.topology ?? DEFAULT_FOCUS.topology, gang: o.gang ?? true, quota_group: 'research', priority: 8 },
    checkpoint_policy: { every_steps: clampInt(o.ckptEvery ?? run.config.ckptEvery, 1, 1e6), mode: o.ckptMode ?? 'async', keep_last: 3, require_commit_marker: true },
    eval_definition: { suite: 'atlas-eval-v1', every_steps: 4, contamination_checked_against: run.curation.manifest.release_id },
  };
  return { run_id: `atlas-7b-run-${hex8(fnv1a(JSON.stringify(body)))}`, ...body };
}

/** Flatten a manifest to key/value rows for display. */
export function manifestRows(m: RunManifest): [string, string][] {
  const kv = (o: object) => Object.entries(o).map(([k, v]) => `${k}=${String(v)}`).join(', ');
  return [
    ['run_id', m.run_id],
    ['code_revision', m.code_revision],
    ['environment_image', m.environment_image],
    ['dataset_release', m.dataset_release],
    ['tokenizer_version', m.tokenizer_version],
    ['parallelism', kv(m.parallelism)],
    ['seeds', kv(m.seeds)],
    ['resources', kv(m.resources)],
    ['checkpoint_policy', kv(m.checkpoint_policy)],
    ['eval_definition', kv(m.eval_definition)],
  ];
}
