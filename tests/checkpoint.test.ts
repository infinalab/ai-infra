import { describe, expect, it } from 'vitest';
import { clampCkpt, DEFAULT_CKPT, failDuringWriteOf, RESUME_VARIANTS, simulateCheckpoint, verify, type CkptConfig } from '@/engine/checkpoint';

const cfg = (p: Partial<CkptConfig> = {}): CkptConfig => ({ ...DEFAULT_CKPT, ...p });
const failTimes = [3, 9.5, 17, 20, 23.5, 31, 38, 41, 44.5, 52];

describe('checkpoint timeline', () => {
  it('without a failure every checkpoint commits and every sample is consumed exactly once', () => {
    for (const mode of ['sync', 'async'] as const) {
      const r = simulateCheckpoint(cfg({ mode, failAt: null }));
      expect(r.failed).toBe(false);
      expect(r.checkpoints.every((c) => c.status === 'committed' && verify(c).ok)).toBe(true);
      expect(r.consumedTwice).toBe(0);
      expect(r.neverConsumed).toBe(0);
      expect(r.trail.length).toBe(r.n);
    }
  });

  it('sync pauses training for the whole write; async pauses only for the snapshot copy when uploads keep up', () => {
    const sync = simulateCheckpoint(cfg({ mode: 'sync', failAt: null }));
    const async_ = simulateCheckpoint(cfg({ mode: 'async', failAt: null }));
    expect(sync.pauseTime).toBe(6 * 6); // 6 checkpoints × 6 s
    expect(async_.pauseTime).toBe(6 * 1); // 6 snapshot copies × 1 s
    expect(async_.maxBacklog).toBe(1);
    expect(sync.tDone).toBe(24 * 2 + 36);
    expect(async_.tDone).toBe(24 * 2 + 6);
    expect(async_.peakStagingGB).toBe(84);
  });

  it('async upload backlog builds when the interval is shorter than the upload, until staging is full and training waits', () => {
    const r = simulateCheckpoint(cfg({ mode: 'async', interval: 1, writeTime: 10, stagingSlots: 3, failAt: null }));
    expect(r.maxBacklog).toBe(3);
    expect(r.segs.some((s) => s.kind === 'backpressure')).toBe(true);
    expect(r.peakStagingGB).toBe(3 * 84);
    const roomy = simulateCheckpoint(cfg({ mode: 'async', interval: 4, writeTime: 6, failAt: null }));
    expect(roomy.segs.some((s) => s.kind === 'backpressure')).toBe(false);
    // Backlog never exceeds the staging limit.
    for (const slots of [1, 2, 3, 4]) expect(simulateCheckpoint(cfg({ interval: 1, writeTime: 30, stagingSlots: slots, failAt: null })).maxBacklog).toBeLessThanOrEqual(slots);
  });

  it('a failure in the middle of a write leaves an incomplete checkpoint that fails verification', () => {
    for (const mode of ['sync', 'async'] as const) {
      const base = cfg({ mode });
      const failAt = failDuringWriteOf(base, 16)!;
      const r = simulateCheckpoint({ ...base, failAt });
      const c = r.checkpoints.find((x) => x.step === 16 && x.attempt === 1)!;
      expect(c.status).toBe('incomplete');
      expect(c.commitMarker).toBe(false);
      const v = verify(c);
      expect(v.ok).toBe(false);
      expect(v.problems).toContain('missing_commit');
      expect(r.backlogAtFailure).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('recovery point', () => {
  it('with integrity checking on, an incomplete checkpoint is never the recovery point (all variants, many failure times)', () => {
    for (const mode of ['sync', 'async'] as const)
      for (const variant of RESUME_VARIANTS)
        for (const failAt of failTimes)
          for (const interval of [1, 3, 4]) {
            const r = simulateCheckpoint(cfg({ mode, variant, failAt, interval, integrityCheck: true }));
            expect(r.failed).toBe(true);
            expect(r.hazard).toBeNull();
            if (r.loadedFrom !== null) {
              const c = r.checkpoints.find((x) => x.ckpt_id === r.loadedFrom)!;
              expect(c.status).toBe('committed');
              expect(verify(c).ok).toBe(true);
              expect(c.tCommitPlanned).toBeLessThanOrEqual(r.tFail!);
              expect(r.recoveryStep).toBe(c.step);
              // Newest committed, not just any committed.
              const newer = r.checkpoints.filter((x) => x.attempt === 1 && x.status === 'committed' && x.step > c.step);
              expect(newer).toEqual([]);
            } else expect(r.recoveryStep).toBe(0);
          }
  });

  it('the unchecked "latest directory" loader rejected → falls back when the check is on; loads a mixed snapshot when it is off', () => {
    const failAt = failDuringWriteOf(cfg(), 16)!;
    const checked = simulateCheckpoint(cfg({ variant: 'latest_unchecked', integrityCheck: true, failAt }));
    expect(checked.rejected.map((x) => x.ckpt_id)).toEqual(['ckpt-0016']);
    expect(checked.loadedFrom).toBe('ckpt-0012');
    expect(checked.recoveryStep).toBe(12);
    const unchecked = simulateCheckpoint(cfg({ variant: 'latest_unchecked', integrityCheck: false, failAt }));
    expect(unchecked.loadedFrom).toBe('ckpt-0016');
    expect(unchecked.recoveryStep).toBeNull();
    expect(unchecked.hazard).not.toBeNull();
    expect(unchecked.hazard!.kind).toBe('mixed_snapshot');
    // The state is not from one logical snapshot: shards and metadata disagree about the step.
    expect(new Set([...unchecked.hazard!.shardSteps, unchecked.hazard!.metaStep]).size).toBeGreaterThan(1);
    expect(unchecked.checklist.model_params).toBe('mixed');
    expect(unchecked.guarantees.statisticallyReproducible).toBe(false);
    expect(unchecked.guarantees.exactDataPosition).toBe(false);
  });

  it('the integrity switch cannot be turned off for the other variants', () => {
    expect(clampCkpt(cfg({ variant: 'consistent', integrityCheck: false })).integrityCheck).toBe(true);
  });
});

describe('resume variants', () => {
  const failAt = failDuringWriteOf(cfg(), 16)!; // last committed: step 12; steps 13…lastStep are rolled back

  it('consistent snapshot replays exactly the rolled-back steps with identical samples', () => {
    for (const mode of ['sync', 'async'] as const)
      for (const f of failTimes) {
        const r = simulateCheckpoint(cfg({ mode, variant: 'consistent', failAt: f }));
        expect(r.replayIdentical).toBe(true);
        expect(r.consumedTwice).toBe(0);
        expect(r.neverConsumed).toBe(0);
        expect(r.reExecutedSteps).toBe(r.rolledBackSteps);
        expect(r.updatesInFinalModel).toBe(24);
        const lost = r.trail.filter((e) => e.fate === 'rolled_back').map((e) => `${e.step}/${e.rank}/${e.pos}/${e.item}`);
        const again = r.trail.filter((e) => e.attempt === 2 && e.step <= r.lastStep).map((e) => `${e.step}/${e.rank}/${e.pos}/${e.item}`);
        expect(again).toEqual(lost);
        expect(r.guarantees).toEqual({ configTraceable: true, statisticallyReproducible: true, exactDataPosition: true, bitwiseDeterministic: false });
      }
    const r = simulateCheckpoint(cfg({ variant: 'consistent', failAt }));
    expect(r.recoveryStep).toBe(12);
    expect(r.rolledBackSteps).toBe(r.lastStep - 12);
    expect(r.dataStartPos).toBe(12 * 2);
  });

  it('training state without loader state: duplicates and skips, counted against the plan', () => {
    const r = simulateCheckpoint(cfg({ variant: 'no_loader', failAt }));
    expect(r.recoveryStep).toBe(12);
    expect(r.trainerStartStep).toBe(12);
    expect(r.dataStartPos).toBe(0);
    // 12 remaining steps re-read plan positions 0…23 of each replica, which steps 1…12 had consumed.
    expect(r.consumedTwice).toBe(12 * 2 * 2);
    expect(r.neverConsumed).toBe(12 * 2 * 2);
    expect(r.consumedTwice).toBeGreaterThan(0);
    expect(r.updatesInFinalModel).toBe(24);
    expect(r.replayIdentical).toBe(false);
    expect(r.checklist.loader_position).toBe('reset');
    expect(r.checklist.optimizer_state).toBe('restored');
    expect(r.guarantees.exactDataPosition).toBe(false);
    expect(r.guarantees.statisticallyReproducible).toBe(false);
    // Conservation: total consumptions in the surviving lineage = plan size.
    const live = r.trail.filter((e) => e.fate !== 'rolled_back').length;
    expect(live).toBe(r.n);
    expect(live - r.consumedTwice + r.neverConsumed).toBe(r.n);
  });

  it('weights only: step counter and LR schedule restart, data restarts, extra updates are applied', () => {
    const r = simulateCheckpoint(cfg({ variant: 'weights_only', failAt }));
    expect(r.trainerStartStep).toBe(0);
    expect(r.dataStartPos).toBe(0);
    expect(r.updatesInFinalModel).toBe(12 + 24);
    expect(r.consumedTwice).toBe(12 * 2 * 2);
    expect(r.neverConsumed).toBe(0);
    expect(r.lrActual).toBeCloseTo(1 / 6, 10); // warm-up starts again
    expect(r.lrIntended).not.toBeCloseTo(r.lrActual, 3);
    expect(r.checklist).toMatchObject({ model_params: 'restored', optimizer_state: 'reset', scheduler_step: 'reset', loader_position: 'reset' });
  });

  it('world-size change restarts the epoch plan: order is not preserved and no exact-position guarantee is given', () => {
    const r = simulateCheckpoint(cfg({ variant: 'consistent', failAt, resumeDp: 4 }));
    expect(r.worldSizeChanged).toBe(true);
    expect(r.dataStartPos).toBe(0);
    expect(r.replayIdentical).toBe(false);
    expect(r.guarantees.exactDataPosition).toBe(false);
    expect(r.guarantees.statisticallyReproducible).toBe(false);
    expect(r.guarantees.bitwiseDeterministic).toBe(false);
    expect(r.consumedTwice + r.neverConsumed).toBeGreaterThan(0);
    // Other variants ignore resumeDp instead of silently changing the plan.
    expect(clampCkpt(cfg({ variant: 'no_loader', resumeDp: 4 })).resumeDp).toBe(2);
  });

  it('no variant ever claims bitwise determinism', () => {
    for (const variant of RESUME_VARIANTS) for (const f of [null, ...failTimes]) expect(simulateCheckpoint(cfg({ variant, failAt: f })).guarantees.bitwiseDeterministic).toBe(false);
  });

  it('a failure before the first commit restarts from the initial state', () => {
    const r = simulateCheckpoint(cfg({ variant: 'consistent', failAt: 5 }));
    expect(r.loadedFrom).toBeNull();
    expect(r.recoveryStep).toBe(0);
    expect(r.rolledBackSteps).toBe(r.lastStep);
    expect(r.consumedTwice).toBe(0);
  });
});

describe('determinism and bounds', () => {
  it('same seed and configuration → identical result, including event order', () => {
    for (const variant of RESUME_VARIANTS) expect(simulateCheckpoint(cfg({ variant }))).toEqual(simulateCheckpoint(cfg({ variant })));
    expect(simulateCheckpoint(cfg({ seed: 12 })).plan).not.toEqual(simulateCheckpoint(cfg({ seed: 11 })).plan);
  });
  it('time is monotone per lane, segments never overlap on the train lane, and inputs are capped', () => {
    for (const mode of ['sync', 'async'] as const)
      for (const f of failTimes) {
        const r = simulateCheckpoint(cfg({ mode, failAt: f, interval: 2 }));
        const train = r.segs.filter((s) => s.lane === 'train' && s.kind !== 'failure');
        for (let i = 1; i < train.length; i++) expect(train[i].t0).toBeGreaterThanOrEqual(train[i - 1].t1 - 1e-9);
        const up = r.segs.filter((s) => s.kind === 'upload' && s.attempt === 1);
        for (let i = 1; i < up.length; i++) expect(up[i].t0).toBeGreaterThanOrEqual(up[i - 1].t1 - 1e-9);
      }
    const big = simulateCheckpoint(cfg({ totalSteps: 1e9, dp: 1e9, microBatch: 1e9, interval: 1 }));
    expect(big.config.totalSteps).toBe(120);
    expect(big.n).toBe(120 * 4 * 4);
    expect(big.segs.length).toBeLessThan(5000);
  });
});
