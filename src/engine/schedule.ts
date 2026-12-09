/**
 * Pipeline-parallel schedules as explicit task graphs.
 *
 * A schedule is (a) a set of tasks F(stage, mb) and B(stage, mb) with dependencies and (b) a fixed
 * per-stage execution order. A small list scheduler runs it: every stage executes one task at a time,
 * in its order, and a task starts when its stage is free and all its dependencies (plus the optional
 * inter-stage transfer time) are done. Utilisation, bubble and in-flight activations are MEASURED
 * from the resulting timeline; no closed-form value is pasted onto a schedule.
 *
 * Time unit: abstract "time units" (tu). Only ratios matter in this model.
 *
 * Two conventions for the bubble appear in the sources (content/sources.ts):
 *  - `gpipe`:    (K − 1) / (M + K − 1)  — idle time as a share of TOTAL time (K stages, M micro-batches);
 *  - `playbook`: (p − 1) / m            — idle time relative to IDEAL (busy) time.
 * They describe the same idle time with different denominators: with busy time m·(f+b) and idle time
 * (p−1)·(f+b) per stage, idle/total = (p−1)/(m+p−1) and idle/busy = (p−1)/m. Both are reported here
 * (`bubbleFraction` and `bubbleOverIdeal`).
 *
 * Conditions for the closed forms: every stage has the same forward and the same backward duration
 * and transfer time is zero. In this model they then hold for any forward/backward ratio; with a slow
 * stage or a transfer cost the measured values differ, which is the point of measuring.
 */

export type ScheduleKind = 'gpipe' | '1f1b';
export type Phase = 'F' | 'B';

export interface ScheduleInput {
  /** Number of pipeline stages p (1..MAX_STAGES). */
  stages: number;
  /** Number of micro-batches m per optimizer step (1..MAX_MICRO). */
  micro: number;
  /** Forward duration of one micro-batch on one stage, tu (> 0). */
  fwd: number;
  /** Backward duration of one micro-batch on one stage, tu (> 0). */
  bwd: number;
  /** Time for activations / gradients to reach the neighbouring stage, tu (≥ 0). Does not occupy a stage. */
  transfer?: number;
  kind: ScheduleKind;
  /** Optional unbalanced case: this stage's tasks take `slowFactor` times longer. */
  slowStage?: number;
  slowFactor?: number;
}

export interface Task {
  id: string;
  stage: number;
  mb: number;
  phase: Phase;
  start: number;
  end: number;
  /** Ids of the tasks this one depends on. */
  deps: string[];
}

export type IdleKind = 'fill' | 'steady' | 'drain';
export interface Idle {
  id: string;
  stage: number;
  start: number;
  end: number;
  /**
   * fill: before the stage's first task (the first micro-batch has not arrived yet);
   * drain: after the stage's last task (other stages are still finishing);
   * steady: any gap between two tasks of the stage (turn-around between forward and backward work).
   */
  kind: IdleKind;
  /** Task the stage is waiting to start next (absent for drain). */
  waitsFor?: string;
}

export interface ScheduleResult {
  input: Required<ScheduleInput>;
  /** Per-stage task lists in execution order. */
  stages: Task[][];
  idle: Idle[];
  /** Makespan, tu. */
  total: number;
  /** Sum of task durations over all stages, tu. */
  busy: number;
  /** Sum of idle durations over all stages within [0, total], tu. */
  idleTime: number;
  /** busy / (stages · total). */
  utilization: number;
  /** idleTime / (stages · total) — the `gpipe` convention. */
  bubbleFraction: number;
  /** idleTime / busy — the `playbook` convention. */
  bubbleOverIdeal: number;
  /** Peak number of micro-batches whose forward has started and whose backward has not finished, per stage. */
  inflightPeak: number[];
  /** Sorted distinct event times (task starts and ends), for step-by-step playback. */
  events: number[];
}

export const MAX_STAGES = 12;
export const MAX_MICRO = 48;

const clampInt = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(x) ? x : lo)));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
const tid = (phase: Phase, stage: number, mb: number) => `${phase}${stage}.${mb}`;

/** Closed forms for the balanced, zero-transfer fill/drain model (see file header for the conditions). */
export const idealUtilization = (p: number, m: number) => m / (m + p - 1);
export const idealBubbleFraction = (p: number, m: number) => (p - 1) / (m + p - 1);

/**
 * Per-stage execution order.
 *  - gpipe: all forwards 0..m−1, then all backwards 0..m−1 (all-forward-then-all-backward).
 *  - 1f1b: stage s runs min(p−s−1, m) warm-up forwards, then alternates one forward with one backward,
 *    then drains the remaining backwards. The last stage alternates from the start.
 */
export function stageOrder(kind: ScheduleKind, p: number, m: number, s: number): { phase: Phase; mb: number }[] {
  const out: { phase: Phase; mb: number }[] = [];
  if (kind === 'gpipe') {
    for (let j = 0; j < m; j++) out.push({ phase: 'F', mb: j });
    for (let j = 0; j < m; j++) out.push({ phase: 'B', mb: j });
    return out;
  }
  const warm = Math.min(p - s - 1, m);
  for (let j = 0; j < warm; j++) out.push({ phase: 'F', mb: j });
  for (let i = 0; i < m - warm; i++) {
    out.push({ phase: 'F', mb: warm + i });
    out.push({ phase: 'B', mb: i });
  }
  for (let j = m - warm; j < m; j++) out.push({ phase: 'B', mb: j });
  return out;
}

/** Dependencies of a task: the previous stage in its direction, and for a backward its own forward. */
function depsOf(phase: Phase, s: number, j: number, p: number): { id: string; viaLink: boolean }[] {
  if (phase === 'F') return s > 0 ? [{ id: tid('F', s - 1, j), viaLink: true }] : [];
  const d = [{ id: tid('F', s, j), viaLink: false }];
  if (s < p - 1) d.push({ id: tid('B', s + 1, j), viaLink: true });
  return d;
}

export function simulateSchedule(raw: ScheduleInput): ScheduleResult {
  const p = clampInt(raw.stages, 1, MAX_STAGES);
  const m = clampInt(raw.micro, 1, MAX_MICRO);
  const input: Required<ScheduleInput> = {
    stages: p,
    micro: m,
    fwd: clamp(raw.fwd, 0.01, 1000),
    bwd: clamp(raw.bwd, 0.01, 1000),
    transfer: clamp(raw.transfer ?? 0, 0, 1000),
    kind: raw.kind === '1f1b' ? '1f1b' : 'gpipe',
    slowStage: clampInt(raw.slowStage ?? 0, 0, p - 1),
    slowFactor: clamp(raw.slowFactor ?? 1, 1, 10),
  };
  const orders = Array.from({ length: p }, (_, s) => stageOrder(input.kind, p, m, s));
  const ptr = new Array<number>(p).fill(0);
  const free = new Array<number>(p).fill(0);
  const done = new Map<string, Task>();
  const stages: Task[][] = Array.from({ length: p }, () => []);
  let left = 2 * p * m;
  while (left > 0) {
    let progressed = false;
    for (let s = 0; s < p; s++) {
      while (ptr[s] < orders[s].length) {
        const { phase, mb } = orders[s][ptr[s]];
        const deps = depsOf(phase, s, mb, p);
        if (!deps.every((d) => done.has(d.id))) break;
        const ready = Math.max(0, ...deps.map((d) => done.get(d.id)!.end + (d.viaLink ? input.transfer : 0)));
        const start = Math.max(free[s], ready);
        const dur = (phase === 'F' ? input.fwd : input.bwd) * (s === input.slowStage ? input.slowFactor : 1);
        const task: Task = { id: tid(phase, s, mb), stage: s, mb, phase, start, end: start + dur, deps: deps.map((d) => d.id) };
        done.set(task.id, task);
        stages[s].push(task);
        free[s] = task.end;
        ptr[s]++;
        left--;
        progressed = true;
      }
    }
    if (!progressed) throw new Error('schedule deadlock: per-stage order is inconsistent with the dependencies');
  }
  const total = Math.max(...free);
  const idle: Idle[] = [];
  const EPS = 1e-9;
  for (let s = 0; s < p; s++) {
    let t = 0;
    stages[s].forEach((task, i) => {
      if (task.start - t > EPS) idle.push({ id: `idle${s}.${idle.length}`, stage: s, start: t, end: task.start, kind: i === 0 ? 'fill' : 'steady', waitsFor: task.id });
      t = task.end;
    });
    if (total - t > EPS) idle.push({ id: `idle${s}.${idle.length}`, stage: s, start: t, end: total, kind: 'drain' });
  }
  const busy = stages.flat().reduce((a, t) => a + (t.end - t.start), 0);
  const idleTime = idle.reduce((a, g) => a + (g.end - g.start), 0);
  const inflightPeak = stages.map((list) => {
    let cur = 0;
    let peak = 0;
    // A stage runs one task at a time, so walking its list in order is walking it in time.
    for (const t of list) {
      if (t.phase === 'F') peak = Math.max(peak, ++cur);
      else cur--;
    }
    return peak;
  });
  const events = [...new Set(stages.flat().flatMap((t) => [t.start, t.end]).map((x) => Math.round(x * 1e6) / 1e6))].sort((a, b) => a - b);
  return { input, stages, idle, total, busy, idleTime, utilization: busy / (p * total), bubbleFraction: idleTime / (p * total), bubbleOverIdeal: idleTime / busy, inflightPeak, events };
}

/** Model invariants, as a list of violations (empty = all hold). Used by tests and shown in the panel. */
export function checkSchedule(r: ScheduleResult): string[] {
  const bad: string[] = [];
  const EPS = 1e-9;
  const byId = new Map(r.stages.flat().map((t) => [t.id, t]));
  if (byId.size !== 2 * r.input.stages * r.input.micro) bad.push('task count');
  for (const list of r.stages) {
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.end <= t.start) bad.push(`${t.id}: non-positive duration`);
      if (i > 0 && t.start < list[i - 1].end - EPS) bad.push(`${t.id}: overlaps ${list[i - 1].id} on stage ${t.stage}`);
      for (const d of t.deps) {
        const dep = byId.get(d);
        if (!dep) bad.push(`${t.id}: missing dependency ${d}`);
        else if (t.start < dep.end + (dep.stage !== t.stage ? r.input.transfer : 0) - EPS) bad.push(`${t.id}: starts before ${d} is available`);
      }
    }
  }
  for (const g of r.idle) if (g.end - g.start < -EPS) bad.push(`${g.id}: negative idle`);
  if (Math.abs(r.busy + r.idleTime - r.input.stages * r.total) > 1e-6) bad.push('busy + idle ≠ stages × total');
  return bad;
}
