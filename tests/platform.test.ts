import { describe, expect, it } from 'vitest';
import { defaultRun } from '@/engine/run';
import { TOKENIZER_VERSION } from '@/engine/tokens';
import {
  allowedEvents,
  applyEvent,
  buildRunManifest,
  checkInvariants,
  compareSpreadVsWait,
  defaultScenario,
  FOCUS_JOB,
  JOB_EVENTS,
  JOB_STATES,
  LIFECYCLE_SCRIPT,
  newJob,
  runEvents,
  simulate,
  TRANSITIONS,
  type JobEvent,
  type SchedConfig,
} from '@/engine/platform';

describe('job lifecycle state machine', () => {
  it('walks the happy path and keeps checkpointing out of the job state', () => {
    let job = runEvents(['enqueue', 'admit', 'start_init', 'workers_ready']);
    expect(job.state).toBe('Running');
    job = runEvents(['train', 'ckpt_begin'], job);
    expect(job.state).toBe('Running');
    expect(job.ckpt.writingStep).toBe(10);
    // Training continues while the write is in progress: the activities are concurrent.
    job = applyEvent(job, 'train');
    expect(job.step).toBe(20);
    expect(job.state).toBe('Running');
    job = applyEvent(job, 'ckpt_commit');
    expect(job.ckpt.committed).toEqual([10]);
    expect(JOB_STATES).not.toContain('Checkpointing');
  });

  it('rejects every transition that is not in the table and leaves the job unchanged', () => {
    const reach: Record<string, JobEvent[]> = {
      Submitted: [],
      Queued: ['enqueue'],
      Admitted: ['enqueue', 'admit'],
      Initializing: ['enqueue', 'admit', 'start_init'],
      Running: ['enqueue', 'admit', 'start_init', 'workers_ready'],
      Failed: ['enqueue', 'admit', 'fail'],
      Cancelled: ['cancel'],
      Completed: ['enqueue', 'admit', 'start_init', 'workers_ready', 'train', 'train', 'train', 'train', 'train', 'train', 'finish'],
    };
    for (const s of JOB_STATES) {
      const job = runEvents(reach[s]);
      expect(job.state).toBe(s);
      for (const e of JOB_EVENTS) {
        if (e === 'train' || e === 'ckpt_begin' || e === 'ckpt_commit') continue;
        const next = applyEvent(job, e);
        if (TRANSITIONS[s][e] === undefined) {
          expect(next.state).toBe(s);
          expect(next.step).toBe(job.step);
          expect(next.attempt).toBe(job.attempt);
          expect(next.log[next.log.length - 1]).toMatchObject({ accepted: false, reason: 'illegal_transition' });
          expect(allowedEvents(job)).not.toContain(e);
        }
      }
    }
    // A few named illegal jumps.
    expect(applyEvent(newJob(), 'admit').state).toBe('Submitted');
    expect(applyEvent(runEvents(['enqueue']), 'workers_ready').state).toBe('Queued');
    expect(applyEvent(runEvents(reach.Completed), 'retry').state).toBe('Completed');
    expect(applyEvent(runEvents(['cancel']), 'enqueue').state).toBe('Cancelled');
  });

  it('cannot finish before the target step, nor checkpoint or train outside Running', () => {
    const running = runEvents(['enqueue', 'admit', 'start_init', 'workers_ready']);
    expect(applyEvent(running, 'finish').state).toBe('Running');
    expect(applyEvent(runEvents(['enqueue']), 'train').step).toBe(0);
    expect(applyEvent(runEvents(['enqueue']), 'ckpt_begin').ckpt.writingStep).toBeNull();
  });

  it('retry starts from step 0; resume starts from the last committed checkpoint only', () => {
    const failedMidWrite = runEvents(['enqueue', 'admit', 'start_init', 'workers_ready', 'train', 'train', 'ckpt_begin', 'ckpt_commit', 'train', 'train', 'ckpt_begin', 'fail']);
    expect(failedMidWrite.state).toBe('Failed');
    expect(failedMidWrite.ckpt.committed).toEqual([20]);
    expect(failedMidWrite.ckpt.incomplete).toEqual([40]);
    const resumed = applyEvent(failedMidWrite, 'resume');
    expect(resumed).toMatchObject({ state: 'Queued', attempt: 2, step: 20, restoredFromStep: 20, startedBy: 'resume' });
    const retried = applyEvent(failedMidWrite, 'retry');
    expect(retried).toMatchObject({ state: 'Queued', attempt: 2, step: 0, restoredFromStep: 0, startedBy: 'retry' });
    // No committed checkpoint → resume is rejected, retry is still possible.
    const early = runEvents(['enqueue', 'admit', 'start_init', 'workers_ready', 'train', 'ckpt_begin', 'fail']);
    expect(early.ckpt.incomplete).toEqual([10]);
    expect(applyEvent(early, 'resume').state).toBe('Failed');
    expect(applyEvent(early, 'resume').log.at(-1)?.reason).toBe('no_committed_checkpoint');
    expect(applyEvent(early, 'retry').state).toBe('Queued');
  });

  it('the scripted walk ends Completed on attempt 2 and is deterministic', () => {
    const a = runEvents(LIFECYCLE_SCRIPT);
    const b = runEvents(LIFECYCLE_SCRIPT);
    expect(a).toEqual(b);
    expect(a.state).toBe('Completed');
    expect(a.attempt).toBe(2);
    expect(a.log.every((e) => e.accepted)).toBe(true);
    expect(a.restoredFromStep).toBe(20);
  });
});

describe('cluster scheduler', () => {
  const variants = (): SchedConfig[] => {
    const out: SchedConfig[] = [];
    for (const gpus of [2, 4, 6, 8, 10, 12, 16])
      for (const topology of ['required', 'preferred', 'none'] as const)
        for (const gang of [true, false]) for (const backfill of [true, false]) for (const s of [1, 1.5, 3]) out.push(defaultScenario({ gpus, topology, gang, backfill, crossDomainSlowdown: s }));
    return out;
  };

  it('never over-allocates, never breaks quota, gang or required topology (swept over 252 configurations)', () => {
    for (const cfg of variants()) {
      const r = simulate(cfg);
      expect(r.violations).toEqual([]);
      expect(checkInvariants(r)).toEqual([]);
      for (const f of r.frames) {
        for (const row of f.nodes) expect(row.length).toBe(cfg.cluster.gpusPerNode);
        const used = f.nodes.flat().filter((x) => x !== null).length;
        expect(used + f.freeTotal).toBe(16);
      }
    }
  });

  it('the invariant checker itself detects a forged partial gang start and a split required job', () => {
    const r = simulate(defaultScenario());
    const forged = structuredClone(r);
    const f = forged.frames[3];
    f.state[FOCUS_JOB] = 'Running';
    f.nodes[1][0] = FOCUS_JOB;
    f.nodes[3][0] = FOCUS_JOB;
    const bad = checkInvariants(forged).join('\n');
    expect(bad).toMatch(/gang job atlas-pretrain runs with 2\/8/);
    expect(bad).toMatch(/spans 2 domains/);
  });

  it('default: 8 GPUs are free in total but the required-topology gang job stays Queued', () => {
    const r = simulate(defaultScenario());
    const f2 = r.frames[2];
    expect(f2.freeTotal).toBe(8);
    expect(f2.freePerDomain).toEqual([4, 4]);
    expect(f2.state[FOCUS_JOB]).toBe('Queued');
    expect(f2.reason[FOCUS_JOB]).toBe('topology');
    expect(r.runs[FOCUS_JOB].start).toBe(6);
    expect(r.runs[FOCUS_JOB].domains.length).toBe(1);
    expect(r.runs[FOCUS_JOB].finish).toBe(16);
    // While it waits, it holds no GPU at all.
    for (const f of r.frames.filter((x) => x.t < 6)) expect(f.nodes.flat()).not.toContain(FOCUS_JOB);
  });

  it('spread now vs wait compact: completion times follow the stated slowdown', () => {
    const c = compareSpreadVsWait(defaultScenario({ crossDomainSlowdown: 1.5 }));
    expect(c.spread).toMatchObject({ start: 2, domains: 2, effectiveDuration: 15, finish: 17 });
    expect(c.wait).toMatchObject({ start: 6, domains: 1, effectiveDuration: 10, finish: 16 });
    expect(c.earlier).toBe('wait');
    expect(c.breakEvenSlowdown).toBeCloseTo(1.4, 10);
    const fast = compareSpreadVsWait(defaultScenario({ crossDomainSlowdown: 1.2 }));
    expect(fast.spread.finish).toBe(14);
    expect(fast.earlier).toBe('spread');
    const none = compareSpreadVsWait(defaultScenario({ crossDomainSlowdown: 1 }));
    expect(none.spread.finish).toBe(12);
  });

  it('a non-gang job may start with part of its request and runs proportionally longer; a gang job may not', () => {
    const elastic = simulate(defaultScenario({ gang: false, topology: 'required' }));
    expect(elastic.runs[FOCUS_JOB]).toMatchObject({ start: 2, allocated: 4, effectiveDuration: 20 });
    const gang = simulate(defaultScenario({ gang: true, topology: 'required' }));
    expect(gang.runs[FOCUS_JOB].allocated).toBe(8);
  });

  it('quota blocks a job even when GPUs are free, and the reason says so', () => {
    const r = simulate(defaultScenario({ gpus: 12, topology: 'none' }));
    const queued = r.frames.filter((f) => f.state[FOCUS_JOB] === 'Queued');
    expect(queued.length).toBeGreaterThan(0);
    expect(queued.every((f) => f.reason[FOCUS_JOB] === 'quota')).toBe(true);
    expect(r.runs[FOCUS_JOB].start).toBe(20); // research: 4 (sft-small) + 12 > 12 until sft-small ends
  });

  it('strict order blocks later jobs behind the head; backfill lets them start and can delay the head', () => {
    const strict = simulate(defaultScenario({ backfill: false }));
    expect(strict.frames[3].reason.notebook).toBe('head_of_line');
    expect(strict.runs[FOCUS_JOB].start).toBe(6);
    const bf = simulate(defaultScenario({ backfill: true }));
    expect(bf.runs.notebook.start).toBe(3);
    expect(bf.runs[FOCUS_JOB].start).toBeGreaterThan(6);
    expect(bf.violations).toEqual([]);
  });

  it('is deterministic and bounded', () => {
    expect(simulate(defaultScenario())).toEqual(simulate(defaultScenario()));
    const huge = simulate({ ...defaultScenario(), horizon: 1e9, cluster: { domains: 99, nodesPerDomain: 99, gpusPerNode: 99 } });
    expect(huge.frames.length).toBeLessThanOrEqual(401);
    expect(huge.config.cluster).toEqual({ domains: 4, nodesPerDomain: 4, gpusPerNode: 8 });
  });
});

describe('run manifest', () => {
  it('links the run to the data release and tokenizer produced by the other engines', () => {
    const m = buildRunManifest();
    expect(m.dataset_release).toBe(defaultRun().curation.manifest.release_id);
    expect(m.tokenizer_version).toBe(TOKENIZER_VERSION);
    expect(m.resources.gpu_type).toBe('Teaching GPU');
    for (const k of ['run_id', 'code_revision', 'environment_image', 'dataset_release', 'tokenizer_version', 'parallelism', 'seeds', 'resources', 'checkpoint_policy', 'eval_definition']) expect(m).toHaveProperty(k);
  });
  it('is deterministic, and any changed input changes run_id', () => {
    expect(buildRunManifest()).toEqual(buildRunManifest());
    expect(buildRunManifest({ seed: 12 }).run_id).not.toBe(buildRunManifest().run_id);
    expect(buildRunManifest({ ckptMode: 'sync' }).run_id).not.toBe(buildRunManifest().run_id);
  });
});
