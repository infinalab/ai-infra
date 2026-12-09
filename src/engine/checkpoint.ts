/**
 * Checkpoint, failure and resume: a deterministic teaching model.
 *
 * A training attempt executes optimizer steps; each step consumes `microBatch` samples on every DP replica,
 * in the order given by `shard()` (engine/mix). A checkpoint is a logical snapshot taken at a step boundary.
 * It is usable only when every shard is written, every checksum matches and the COMMIT marker is published.
 * A failure is injected at a wall-clock time and may land in the middle of a write.
 *
 * Units: time in teaching seconds (s), steps in optimizer steps, samples in sequences, memory in GB (1e9 bytes).
 * Nothing here measures real hardware, and nothing here claims bitwise determinism.
 */
import { fnv1a, hex8 } from './corpus';
import { shard } from './mix';

export type CkptMode = 'sync' | 'async';
/**
 * How the restart restores state.
 *  - `weights_only`: model parameters only; optimizer, scheduler / global step, RNG and data position start over.
 *  - `no_loader`: model + optimizer + scheduler + RNG restored, data position reset to the start of the epoch plan.
 *  - `consistent`: everything from one committed logical snapshot.
 *  - `latest_unchecked`: takes the newest checkpoint directory by name instead of the newest committed one.
 */
export type ResumeVariant = 'weights_only' | 'no_loader' | 'consistent' | 'latest_unchecked';
export const RESUME_VARIANTS: ResumeVariant[] = ['weights_only', 'no_loader', 'consistent', 'latest_unchecked'];

export interface CkptConfig {
  /** DP replicas of the first attempt (1…4). */
  dp: number;
  /** Samples per replica per optimizer step (1…4). */
  microBatch: number;
  /** Optimizer steps planned for the run (4…120). */
  totalSteps: number;
  /** A checkpoint is taken after every `interval` steps (1…60). */
  interval: number;
  /** Compute time of one optimizer step, s (0.5…20). */
  stepTime: number;
  /** Time to write and upload all shards of one checkpoint, s (0.5…120). */
  writeTime: number;
  /** Async only: time training pauses to copy a consistent snapshot into host memory, s (0…20). */
  copyTime: number;
  mode: CkptMode;
  /** Async only: snapshots that fit in host memory / staging at once (1…4). When full, training waits. */
  stagingSlots: number;
  /** Teaching size of one snapshot in host memory, GB (1…500). */
  snapshotGB: number;
  /** Wall-clock time of the injected failure, s; null for no failure. A time after the run's end means no failure. */
  failAt: number | null;
  /** Time from the failure until the new attempt starts computing, s (0…120). */
  restartTime: number;
  seed: number;
  variant: ResumeVariant;
  /** Verify shards, checksums and COMMIT marker before loading. Only `latest_unchecked` can turn it off. */
  integrityCheck: boolean;
  /** DP replicas after the restart (1…4). Different from `dp` only makes sense with `consistent`; other variants ignore it. */
  resumeDp: number;
  /** Whether a mixed-precision loss scaler is part of the training state. */
  scaler: boolean;
  /** LR warm-up length in steps (0…totalSteps). */
  warmupSteps: number;
  /** Dataset release recorded in every checkpoint. */
  releaseId: string;
}

export const DEFAULT_CKPT: CkptConfig = {
  dp: 2,
  microBatch: 2,
  totalSteps: 24,
  interval: 4,
  stepTime: 2,
  writeTime: 6,
  copyTime: 1,
  mode: 'async',
  stagingSlots: 2,
  snapshotGB: 84,
  failAt: 41,
  restartTime: 6,
  seed: 11,
  variant: 'consistent',
  integrityCheck: true,
  resumeDp: 2,
  scaler: true,
  warmupSteps: 6,
  releaseId: 'unspecified-release',
};

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(x) ? x : lo));
const clampI = (x: number, lo: number, hi: number) => Math.round(clamp(x, lo, hi));

/** Enforce input bounds: at most 120 steps × 4 replicas × 4 samples per attempt. */
export function clampCkpt(c: CkptConfig): CkptConfig {
  const totalSteps = clampI(c.totalSteps, 4, 120);
  const dp = clampI(c.dp, 1, 4);
  return {
    ...c,
    dp,
    microBatch: clampI(c.microBatch, 1, 4),
    totalSteps,
    interval: clampI(c.interval, 1, 60),
    stepTime: clamp(c.stepTime, 0.5, 20),
    writeTime: clamp(c.writeTime, 0.5, 120),
    copyTime: clamp(c.copyTime, 0, 20),
    stagingSlots: clampI(c.stagingSlots, 1, 4),
    snapshotGB: clamp(c.snapshotGB, 1, 500),
    failAt: c.failAt === null || !Number.isFinite(c.failAt) ? null : Math.max(0, c.failAt),
    restartTime: clamp(c.restartTime, 0, 120),
    seed: clampI(c.seed, 0, 1e6),
    resumeDp: c.variant === 'consistent' ? clampI(c.resumeDp, 1, 4) : dp,
    integrityCheck: c.variant === 'latest_unchecked' ? c.integrityCheck : true,
    warmupSteps: clampI(c.warmupSteps, 0, totalSteps),
  };
}

/* ---------- checkpoint files ---------- */

export interface ShardFile {
  name: string;
  /** Fraction of the file that reached storage, 0…1. */
  written: number;
  /** Checksum recorded by the writer for the complete file. */
  expected: string;
  /** Checksum of what is actually stored; differs from `expected` unless the file is complete. */
  actual: string | null;
}

export interface Checkpoint {
  ckpt_id: string;
  attempt: number;
  /** Global step of the logical snapshot. */
  step: number;
  /** Samples consumed per replica at the snapshot: the loader position stored with it. */
  dataPosPerReplica: number;
  release_id: string;
  /** Time the snapshot was taken (training paused at this step boundary), s. */
  tSnapshot: number;
  /** Time the write / upload started, s. Later than `tSnapshot` when uploads are backlogged. */
  tWriteStart: number;
  /** Time the COMMIT marker is (or would have been) published, s. */
  tCommitPlanned: number;
  /** One parameter + optimizer shard per DP replica, then one metadata file (step, RNG, scaler, loader positions, config). */
  files: ShardFile[];
  /** Published last, only after every file is complete. */
  commitMarker: boolean;
  status: 'committed' | 'incomplete';
}

export type IntegrityProblem = 'missing_commit' | 'missing_file' | 'partial_file' | 'checksum_mismatch';

/** The check a loader should run before trusting a checkpoint directory. It reads the files, not the status label. */
export function verify(c: Checkpoint): { ok: boolean; problems: IntegrityProblem[] } {
  const problems = new Set<IntegrityProblem>();
  if (!c.commitMarker) problems.add('missing_commit');
  for (const f of c.files) {
    if (f.written === 0) problems.add('missing_file');
    else if (f.written < 1) problems.add('partial_file');
    if (f.written > 0 && f.actual !== f.expected) problems.add('checksum_mismatch');
  }
  return { ok: problems.size === 0, problems: [...problems] };
}

function makeFiles(id: string, dp: number, progress: number): ShardFile[] {
  const names = [...Array.from({ length: dp }, (_, r) => `shard-${r}.bin`), 'meta.json'];
  return names.map((name, i) => {
    // Files are written one after another in this model; `progress` is the fraction of the whole write.
    const written = Math.max(0, Math.min(1, progress * names.length - i));
    const expected = hex8(fnv1a(`${id}/${name}`));
    return { name, written, expected, actual: written === 0 ? null : written >= 1 ? expected : hex8(fnv1a(`${id}/${name}#partial:${written.toFixed(4)}`)) };
  });
}

/* ---------- one attempt ---------- */

export type SegKind = 'step' | 'sync_write' | 'copy' | 'backpressure' | 'upload' | 'restart' | 'failure';
export interface TSeg {
  id: string;
  attempt: number;
  lane: 'train' | 'ckpt';
  kind: SegKind;
  t0: number;
  t1: number;
  step?: number;
  ckpt_id?: string;
  /** For steps: whether this execution's result survived. For writes: whether the checkpoint committed. */
  ok: boolean;
}

interface Attempt {
  attempt: number;
  /** Trainer step numbers executed, with their time span. */
  steps: { step: number; t0: number; t1: number }[];
  checkpoints: Checkpoint[];
  segs: TSeg[];
  /** Time training was not computing because of checkpointing (sync writes, snapshot copies, backpressure), s. */
  pause: number;
  /** Largest number of snapshots held in host memory / staging at once. */
  maxBacklog: number;
  /** Snapshots taken but not committed when the attempt ended. */
  backlogAtEnd: number;
  tEnd: number;
  failed: boolean;
}

function runAttempt(cfg: CkptConfig, dp: number, attempt: number, fromStep: number, t0: number, failAt: number | null): Attempt {
  const segs: TSeg[] = [];
  const steps: Attempt['steps'] = [];
  const pending: { id: string; step: number; tSnapshot: number; tWriteStart: number; tCommit: number }[] = [];
  let t = t0;
  let pause = 0;
  let maxBacklog = 0;
  let uploaderFree = t0;
  let failed = false;
  const suffix = attempt > 1 ? `-a${attempt}` : '';
  const hits = (end: number) => failAt !== null && failAt < end;
  for (let s = fromStep + 1; s <= cfg.totalSteps && !failed; s++) {
    if (hits(t + cfg.stepTime)) {
      if (failAt! > t) segs.push({ id: `a${attempt}-s${s}`, attempt, lane: 'train', kind: 'step', t0: t, t1: failAt!, step: s, ok: false });
      failed = true;
      break;
    }
    segs.push({ id: `a${attempt}-s${s}`, attempt, lane: 'train', kind: 'step', t0: t, t1: t + cfg.stepTime, step: s, ok: true });
    steps.push({ step: s, t0: t, t1: t + cfg.stepTime });
    t += cfg.stepTime;
    if (s % cfg.interval !== 0) continue;
    const id = `ckpt-${String(s).padStart(4, '0')}${suffix}`;
    if (cfg.mode === 'sync') {
      // Training waits for the whole write.
      pending.push({ id, step: s, tSnapshot: t, tWriteStart: t, tCommit: t + cfg.writeTime });
      maxBacklog = Math.max(maxBacklog, 1);
      const end = hits(t + cfg.writeTime) ? failAt! : t + cfg.writeTime;
      segs.push({ id: `a${attempt}-w${s}`, attempt, lane: 'train', kind: 'sync_write', t0: t, t1: end, step: s, ckpt_id: id, ok: true });
      pause += end - t;
      if (hits(t + cfg.writeTime)) failed = true;
      t = end;
      continue;
    }
    // Async: wait for a free staging slot, copy a consistent snapshot, then upload in the background.
    const staged = pending.filter((p) => p.tCommit > t).sort((a, b) => a.tCommit - b.tCommit);
    if (staged.length >= cfg.stagingSlots) {
      const free = staged[staged.length - cfg.stagingSlots].tCommit;
      const end = hits(free) ? failAt! : free;
      segs.push({ id: `a${attempt}-b${s}`, attempt, lane: 'train', kind: 'backpressure', t0: t, t1: end, step: s, ckpt_id: id, ok: true });
      pause += end - t;
      t = end;
      if (hits(free)) {
        failed = true;
        break;
      }
    }
    if (cfg.copyTime > 0) {
      const cutShort = hits(t + cfg.copyTime);
      const end = cutShort ? failAt! : t + cfg.copyTime;
      segs.push({ id: `a${attempt}-c${s}`, attempt, lane: 'train', kind: 'copy', t0: t, t1: end, step: s, ckpt_id: id, ok: true });
      pause += end - t;
      t = end;
      if (cutShort) {
        // The failure cut the copy short: no snapshot was formed, so there is nothing to upload.
        failed = true;
        break;
      }
    }
    const start = Math.max(t, uploaderFree);
    uploaderFree = start + cfg.writeTime;
    pending.push({ id, step: s, tSnapshot: t, tWriteStart: start, tCommit: uploaderFree });
    maxBacklog = Math.max(maxBacklog, pending.filter((p) => p.tCommit > t).length);
  }
  const tStop = failed ? failAt! : t;
  // A failure after the last step but before the last upload commits still loses that upload.
  const cut = failed ? failAt! : failAt !== null && failAt < uploaderFree && cfg.mode === 'async' ? failAt : null;
  const checkpoints: Checkpoint[] = pending.map((p) => {
    const committed = cut === null || p.tCommit <= cut;
    const progress = committed ? 1 : Math.max(0, Math.min(0.999999, (cut! - p.tWriteStart) / cfg.writeTime));
    if (cfg.mode === 'async') {
      const end = committed ? p.tCommit : Math.max(p.tWriteStart, cut!);
      if (end > p.tWriteStart || committed) segs.push({ id: `a${attempt}-u${p.step}`, attempt, lane: 'ckpt', kind: 'upload', t0: p.tWriteStart, t1: end, step: p.step, ckpt_id: p.id, ok: committed });
    } else {
      const seg = segs.find((x) => x.id === `a${attempt}-w${p.step}`);
      if (seg) seg.ok = committed;
    }
    return { ckpt_id: p.id, attempt, step: p.step, dataPosPerReplica: 0, release_id: cfg.releaseId, tSnapshot: p.tSnapshot, tWriteStart: p.tWriteStart, tCommitPlanned: p.tCommit, files: makeFiles(p.id, dp, progress), commitMarker: committed, status: committed ? 'committed' : 'incomplete' };
  });
  const isFailed = failed || cut !== null;
  const endT = isFailed ? (failed ? tStop : cut!) : t;
  return { attempt, steps, checkpoints, segs, pause, maxBacklog, backlogAtEnd: checkpoints.filter((c) => c.status === 'incomplete').length, tEnd: endT, failed: isFailed };
}

/* ---------- restore checklist ---------- */

export type ChecklistItem = 'model_params' | 'optimizer_state' | 'scheduler_step' | 'rng' | 'scaler' | 'dataset_release' | 'loader_position' | 'run_config' | 'checksums' | 'commit_marker';
export const CHECKLIST: ChecklistItem[] = ['model_params', 'optimizer_state', 'scheduler_step', 'rng', 'scaler', 'dataset_release', 'loader_position', 'run_config', 'checksums', 'commit_marker'];
/**
 * `restored`: loaded from the chosen snapshot. `reset`: started over. `from_manifest`: read from the run manifest, not from the checkpoint.
 * `mixed`: parts from different snapshots. `verified` / `not_checked`: integrity items. `absent`: not part of this run's state.
 */
export type RestoreStatus = 'restored' | 'reset' | 'from_manifest' | 'mixed' | 'stale' | 'verified' | 'not_checked' | 'absent';

function checklistFor(cfg: CkptConfig, hazard: boolean, fromScratch: boolean): Record<ChecklistItem, RestoreStatus> {
  const all = (s: RestoreStatus): Record<ChecklistItem, RestoreStatus> => Object.fromEntries(CHECKLIST.map((k) => [k, s])) as Record<ChecklistItem, RestoreStatus>;
  let out: Record<ChecklistItem, RestoreStatus>;
  if (fromScratch) {
    out = { ...all('reset'), dataset_release: 'from_manifest', run_config: 'from_manifest', checksums: 'verified', commit_marker: 'verified' };
  } else if (hazard) {
    out = { ...all('stale'), model_params: 'mixed', optimizer_state: 'mixed', checksums: 'not_checked', commit_marker: 'not_checked' };
  } else if (cfg.variant === 'weights_only') {
    out = { ...all('reset'), model_params: 'restored', dataset_release: 'from_manifest', run_config: 'from_manifest', checksums: 'verified', commit_marker: 'verified' };
  } else {
    out = { ...all('restored'), checksums: cfg.integrityCheck ? 'verified' : 'not_checked', commit_marker: cfg.integrityCheck ? 'verified' : 'not_checked' };
    if (cfg.variant === 'no_loader') out.loader_position = 'reset';
  }
  if (!cfg.scaler) out.scaler = 'absent';
  return out;
}

/* ---------- full simulation ---------- */

export type TrailFate =
  | 'kept' // first attempt, inside the restored state
  | 'rolled_back' // first attempt, computed but not in any restored state
  | 'replay' // second attempt, the same step and the same sample as a rolled-back execution
  | 'duplicate' // second attempt, a sample that the restored state had already consumed
  | 'new'; // second attempt, a sample not consumed before in the surviving lineage

export interface TrailEntry {
  attempt: number;
  /** Trainer step number of this execution. */
  step: number;
  rank: number;
  /** Position in the replica's plan of that attempt. */
  pos: number;
  /** Sample id: index in the epoch, 0 … n−1. */
  item: number;
  fate: TrailFate;
}

export interface Guarantees {
  /** The run can be tied to code, environment, data release, tokenizer and parallelism configuration. */
  configTraceable: boolean;
  /** The surviving lineage still follows the intended sampling plan and optimizer trajectory in distribution. */
  statisticallyReproducible: boolean;
  /** The restart continues at exactly the sample after the restored step, on every replica. */
  exactDataPosition: boolean;
  /** Never claimed by this model. */
  bitwiseDeterministic: false;
}

export interface CkptResult {
  config: CkptConfig;
  /** Samples in the epoch plan: dp × microBatch × totalSteps. */
  n: number;
  /** Intended plan: sample ids per replica, in consumption order. */
  plan: number[][];
  failed: boolean;
  /** Time of the failure, s, or null. */
  tFail: number | null;
  /** Last optimizer step finished before the failure (totalSteps if none). */
  lastStep: number;
  checkpoints: Checkpoint[];
  segs: TSeg[];
  tMax: number;
  /** First-attempt checkpoints the loader looked at and refused, newest first. */
  rejected: { ckpt_id: string; problems: IntegrityProblem[] }[];
  /** Checkpoint the restart loaded from, or null (no failure, or restart from initial state). */
  loadedFrom: string | null;
  /**
   * The valid recovery point: step of the committed snapshot the restored state corresponds to.
   * 0 = initial state (no committed checkpoint existed). null = no failure, or the loaded state is not a valid snapshot.
   */
  recoveryStep: number | null;
  /** Set when state from more than one logical snapshot was loaded without verification. */
  hazard: null | { kind: 'mixed_snapshot'; shardSteps: number[]; metaStep: number; problems: IntegrityProblem[] };
  /** Step counter the trainer starts the second attempt with. */
  trainerStartStep: number;
  /** Per-replica sample position the second attempt starts reading at. */
  dataStartPos: number;
  /** Steps finished in the first attempt that are not contained in the restored state. */
  rolledBackSteps: number;
  /** Second-attempt steps whose step number had already been executed in the first attempt. */
  reExecutedSteps: number;
  /** Optimizer updates contained in the final model. Equals totalSteps for a correct resume. */
  updatesInFinalModel: number;
  /** Extra consumptions of a sample in the surviving lineage, relative to the plan (each sample once). */
  consumedTwice: number;
  /** Planned samples that the surviving lineage never consumed. */
  neverConsumed: number;
  /** Sample ids behind the two counters above. */
  duplicateItems: number[];
  skippedItems: number[];
  /** True when every rolled-back step was replayed with exactly the same samples on the same replica. */
  replayIdentical: boolean;
  trail: TrailEntry[];
  /** Checkpoint pause of the first attempt until it ended, s. */
  pauseTime: number;
  /** Largest number of uncommitted snapshots held at once in the first attempt. */
  maxBacklog: number;
  /** Uncommitted snapshots lost at the failure. */
  backlogAtFailure: number;
  /** maxBacklog × snapshotGB, GB of host memory / staging. */
  peakStagingGB: number;
  /** Wall-clock time of first-attempt work that was thrown away: failure time − time the recovery step finished, s. */
  lostTime: number;
  /** LR (fraction of peak) the schedule intends for the first step after the restored state, and what the trainer actually uses. */
  lrIntended: number;
  lrActual: number;
  worldSizeChanged: boolean;
  checklist: Record<ChecklistItem, RestoreStatus>;
  guarantees: Guarantees;
  /** Wall-clock time at which the run reaches totalSteps, s. */
  tDone: number;
}

/** Teaching LR schedule: linear warm-up to 1, then linear decay to 0.1 at `totalSteps`. Returns a fraction of the peak LR. */
export function lrAt(step: number, cfg: Pick<CkptConfig, 'warmupSteps' | 'totalSteps'>): number {
  if (cfg.warmupSteps > 0 && step <= cfg.warmupSteps) return step / cfg.warmupSteps;
  const span = Math.max(1, cfg.totalSteps - cfg.warmupSteps);
  return 1 - 0.9 * Math.min(1, (step - cfg.warmupSteps) / span);
}

const planFor = (n: number, dp: number, seed: number, epoch: number) => shard({ n, dp, seed, epoch, shuffle: true, tail: 'drop', rankMode: 'strided', workersPerRank: 1, workerMode: 'sharded' }).perRank.map((a) => a.map((x) => x.item));

export function simulateCheckpoint(input: CkptConfig = DEFAULT_CKPT): CkptResult {
  const cfg = clampCkpt(input);
  const { dp, microBatch: mb, totalSteps: T } = cfg;
  const n = dp * mb * T;
  const plan = planFor(n, dp, cfg.seed, 0);
  const a1 = runAttempt(cfg, dp, 1, 0, 0, cfg.failAt);
  for (const c of a1.checkpoints) c.dataPosPerReplica = c.step * mb;
  const lastStep = a1.steps.length;
  const trail: TrailEntry[] = [];
  const guaranteesOk: Guarantees = { configTraceable: true, statisticallyReproducible: true, exactDataPosition: true, bitwiseDeterministic: false };
  const base = {
    config: cfg,
    n,
    plan,
    pauseTime: a1.pause,
    maxBacklog: a1.maxBacklog,
    peakStagingGB: a1.maxBacklog * cfg.snapshotGB * (cfg.mode === 'async' ? 1 : 0),
  };
  const pushAttempt1 = (keptUpTo: number) => {
    for (const s of a1.steps) for (let r = 0; r < dp; r++) for (let k = 0; k < mb; k++) trail.push({ attempt: 1, step: s.step, rank: r, pos: (s.step - 1) * mb + k, item: plan[r][(s.step - 1) * mb + k], fate: s.step <= keptUpTo ? 'kept' : 'rolled_back' });
  };
  if (!a1.failed) {
    pushAttempt1(T);
    return {
      ...base,
      failed: false,
      tFail: null,
      lastStep,
      checkpoints: a1.checkpoints,
      segs: a1.segs,
      tMax: Math.max(a1.tEnd, ...a1.checkpoints.map((c) => c.tCommitPlanned)),
      rejected: [],
      loadedFrom: null,
      recoveryStep: null,
      hazard: null,
      trainerStartStep: 0,
      dataStartPos: 0,
      rolledBackSteps: 0,
      reExecutedSteps: 0,
      updatesInFinalModel: T,
      consumedTwice: 0,
      neverConsumed: 0,
      duplicateItems: [],
      skippedItems: [],
      replayIdentical: true,
      trail,
      backlogAtFailure: 0,
      lostTime: 0,
      lrIntended: lrAt(1, cfg),
      lrActual: lrAt(1, cfg),
      worldSizeChanged: false,
      checklist: checklistFor({ ...cfg, variant: 'consistent', integrityCheck: true }, false, false),
      guarantees: guaranteesOk,
      tDone: a1.tEnd,
    };
  }

  /* ----- choose what to load ----- */
  const tFail = a1.tEnd;
  const newestFirst = [...a1.checkpoints].sort((a, b) => b.step - a.step);
  const rejected: CkptResult['rejected'] = [];
  let loaded: Checkpoint | null = null;
  let hazard: CkptResult['hazard'] = null;
  const newestValid = () => {
    for (const c of newestFirst) {
      const v = verify(c);
      if (v.ok) return c;
      rejected.push({ ckpt_id: c.ckpt_id, problems: v.problems });
    }
    return null;
  };
  if (cfg.variant === 'latest_unchecked' && !cfg.integrityCheck && newestFirst.length) {
    // Newest directory by name, loaded without looking at checksums or the COMMIT marker.
    loaded = newestFirst[0];
    const v = verify(loaded);
    if (!v.ok) {
      const prev = newestFirst.slice(1).find((c) => verify(c).ok) ?? null;
      const prevStep = prev ? prev.step : 0;
      // Complete shards come from the new snapshot; everything else is whatever the previous one left in place.
      hazard = { kind: 'mixed_snapshot', shardSteps: loaded.files.slice(0, dp).map((f) => (f.written >= 1 ? loaded!.step : prevStep)), metaStep: prevStep, problems: v.problems };
    }
  } else {
    loaded = newestValid();
  }
  // Step of the snapshot whose step counter, optimizer and loader position are in effect.
  const stateStep = hazard ? hazard.metaStep : loaded ? loaded.step : 0;
  const fromScratch = !loaded && !hazard;
  const recoveryStep = hazard ? null : stateStep;
  const trainerStartStep = cfg.variant === 'weights_only' ? 0 : stateStep;
  const dataStartPos = cfg.variant === 'weights_only' || cfg.variant === 'no_loader' ? 0 : stateStep * mb;
  const dp2 = cfg.resumeDp;
  const worldSizeChanged = dp2 !== dp;
  // A different world size cannot continue the old per-replica positions: the epoch plan restarts (new epoch, new order).
  const plan2 = worldSizeChanged ? planFor(n, dp2, cfg.seed, 1) : plan;

  pushAttempt1(stateStep);
  const a2 = runAttempt({ ...cfg, failAt: null }, dp2, 2, trainerStartStep, tFail + cfg.restartTime, null);
  for (const c of a2.checkpoints) c.dataPosPerReplica = (worldSizeChanged ? 0 : dataStartPos) + (c.step - trainerStartStep) * mb;

  const count = new Map<number, number>();
  for (const e of trail) if (e.fate === 'kept') count.set(e.item, (count.get(e.item) ?? 0) + 1);
  const rolled = new Set(trail.filter((e) => e.fate === 'rolled_back').map((e) => `${e.step}:${e.rank}:${e.item}`));
  const start2 = worldSizeChanged ? 0 : dataStartPos;
  a2.steps.forEach((s, i) => {
    for (let r = 0; r < dp2; r++) {
      const len = plan2[r].length;
      for (let k = 0; k < mb && len > 0; k++) {
        const pos = (start2 + i * mb + k) % len;
        const item = plan2[r][pos];
        const seen = count.get(item) ?? 0;
        count.set(item, seen + 1);
        trail.push({ attempt: 2, step: s.step, rank: r, pos, item, fate: seen > 0 ? 'duplicate' : rolled.has(`${s.step}:${r}:${item}`) ? 'replay' : 'new' });
      }
    }
  });
  const duplicateItems: number[] = [];
  const skippedItems: number[] = [];
  let consumedTwice = 0;
  for (let item = 0; item < n; item++) {
    const c = count.get(item) ?? 0;
    if (c === 0) skippedItems.push(item);
    if (c > 1) {
      duplicateItems.push(item);
      consumedTwice += c - 1;
    }
  }
  const rolledBackSteps = lastStep - stateStep;
  const replayed = new Set(trail.filter((e) => e.fate === 'replay').map((e) => `${e.step}:${e.rank}:${e.item}`));
  const replayIdentical = !hazard && rolled.size === replayed.size && [...rolled].every((k) => replayed.has(k));
  const exactDataPosition = !hazard && !worldSizeChanged && dataStartPos === stateStep * mb && trainerStartStep === stateStep;
  const stepDone = a1.steps.find((s) => s.step === stateStep);
  const segs: TSeg[] = [
    ...a1.segs.map((s) => (s.kind === 'step' && s.step !== undefined && s.step > stateStep ? { ...s, ok: false } : s)),
    { id: 'fail', attempt: 1, lane: 'train', kind: 'failure', t0: tFail, t1: tFail, ok: false },
    ...(cfg.restartTime > 0 ? [{ id: 'restart', attempt: 2, lane: 'train', kind: 'restart', t0: tFail, t1: tFail + cfg.restartTime, ok: true } as TSeg] : []),
    ...a2.segs,
  ];
  return {
    ...base,
    failed: true,
    tFail,
    lastStep,
    checkpoints: [...a1.checkpoints, ...a2.checkpoints],
    segs,
    tMax: Math.max(a2.tEnd, ...a2.checkpoints.map((c) => c.tCommitPlanned)),
    rejected,
    loadedFrom: loaded ? loaded.ckpt_id : null,
    recoveryStep,
    hazard,
    trainerStartStep,
    dataStartPos: start2,
    rolledBackSteps,
    reExecutedSteps: Math.max(0, Math.min(lastStep, T) - trainerStartStep),
    updatesInFinalModel: stateStep + a2.steps.length,
    consumedTwice,
    neverConsumed: skippedItems.length,
    duplicateItems,
    skippedItems,
    replayIdentical,
    trail,
    backlogAtFailure: a1.backlogAtEnd,
    lostTime: tFail - (stepDone ? stepDone.t1 : 0),
    lrIntended: lrAt(stateStep + 1, cfg),
    lrActual: lrAt(trainerStartStep + 1, cfg),
    worldSizeChanged,
    checklist: checklistFor(cfg, hazard !== null, fromScratch),
    guarantees: {
      configTraceable: true,
      statisticallyReproducible: !hazard && !worldSizeChanged && consumedTwice === 0 && skippedItems.length === 0 && trainerStartStep === stateStep,
      exactDataPosition,
      bitwiseDeterministic: false,
    },
    tDone: a2.tEnd,
  };
}

/**
 * A failure time that lands in the middle of the write of the checkpoint taken at `step`
 * (halfway through its write window), or null if no checkpoint is taken at that step.
 */
export function failDuringWriteOf(input: CkptConfig, step: number): number | null {
  const r = simulateCheckpoint({ ...input, failAt: null });
  const c = r.checkpoints.find((x) => x.step === step && x.attempt === 1);
  return c ? (c.tWriteStart + c.tCommitPlanned) / 2 : null;
}
