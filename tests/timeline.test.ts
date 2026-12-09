import { describe, expect, it } from 'vitest';
import { checkTimeline, explainWait, MAX_SEGMENTS, simulateTimeline, TIMELINE_DEFAULTS, type SlowCause, type TimelineInput } from '@/engine/timeline';

const cfg = (p: Partial<TimelineInput> = {}): TimelineInput => ({ ...TIMELINE_DEFAULTS, ...p });

describe('rank timeline', () => {
  it('same seed and configuration give the same events in the same order', () => {
    const a = simulateTimeline(cfg({ slowCause: 'data', jitter: 0.4, ckptEvery: 3 }));
    const b = simulateTimeline(cfg({ slowCause: 'data', jitter: 0.4, ckptEvery: 3 }));
    expect(a).toEqual(b);
    const c = simulateTimeline(cfg({ slowCause: 'data', jitter: 0.4, ckptEvery: 3, seed: 8 }));
    expect(c.total).not.toBe(a.total);
  });

  it('dependencies, exclusivity, no gaps and no negative waits over a grid of configurations', () => {
    const causes: SlowCause[] = ['none', 'data', 'cpu', 'compute', 'network'];
    for (const slowCause of causes)
      for (const ranks of [1, 2, 4, 8])
        for (const accum of [1, 3])
          for (const overlap of [0, 0.5, 1])
            for (const ckptEvery of [0, 2]) {
              const r = simulateTimeline(cfg({ slowCause, ranks, accum, overlap, ckptEvery, jitter: 0.5, slowRank: 1 }));
              expect(checkTimeline(r)).toEqual([]);
              expect(r.segs.every((s) => s.t1 > s.t0)).toBe(true);
              // Each GPU lane is fully accounted for: its segment types add up to its end time.
              for (const p of r.perRank) expect(p.dataWait + p.h2d + p.fwd + p.bwd + p.commExposed + p.syncWait + p.opt + p.ckpt).toBeCloseTo(p.end, 6);
              expect(r.stepTimes.reduce((a, b) => a + b, 0)).toBeCloseTo(r.total, 6);
            }
  });

  it('step time lies between the two labelled baselines when their assumptions hold', () => {
    for (const slowCause of ['none', 'data', 'cpu', 'compute', 'network'] as SlowCause[])
      for (const overlap of [0, 0.5, 1])
        for (const accum of [1, 2]) {
          const r = simulateTimeline(cfg({ slowCause, overlap, accum, jitter: 0, steps: 8 }));
          expect(r.p50).toBeGreaterThanOrEqual(r.baselines.overlapMax - 1e-6);
          expect(r.p50).toBeLessThanOrEqual(r.baselines.serialSum + 1e-6);
        }
  });

  it('overlap hides communication without changing the bytes sent', () => {
    const none = simulateTimeline(cfg({ overlap: 0, jitter: 0 }));
    const full = simulateTimeline(cfg({ overlap: 1, jitter: 0 }));
    expect(full.commPerStep).toBeCloseTo(none.commPerStep, 9);
    expect(none.exposedCommPerStep).toBeCloseTo(none.commPerStep, 6);
    expect(full.exposedCommPerStep).toBeLessThan(none.exposedCommPerStep);
    expect(full.p50).toBeLessThan(none.p50);
  });

  it('a slow rank makes the others wait, and every such wait points at that rank and its own cause', () => {
    const expected = { data: 'data-read', cpu: 'cpu', compute: 'compute' } as const;
    for (const cause of ['data', 'cpu', 'compute'] as const) {
      const healthy = simulateTimeline(cfg({ jitter: 0 }));
      const r = simulateTimeline(cfg({ slowCause: cause, slowRank: 2, jitter: 0 }));
      expect(r.p50).toBeGreaterThan(healthy.p50);
      expect(r.perRank[2].syncWait).toBeCloseTo(0, 6);
      for (const p of r.perRank) if (p.rank !== 2) expect(p.syncWait).toBeGreaterThan(0);
      // The network looks normal: collectives take exactly what the configured bandwidth gives.
      expect(r.commPerStep).toBeCloseTo(r.commNominalPerStep, 9);
      const waits = r.segs.filter((s) => s.type === 'sync_wait');
      expect(waits.length).toBeGreaterThan(0);
      for (const w of waits) {
        const e = explainWait(r, w.id)!;
        expect(e.category).toBe('synchronisation');
        expect(e.blockerRank).toBe(2);
        expect(e.upstream).toBe(expected[cause]);
        expect(e.upstream).not.toBe('network');
        expect(e.alternative).toBe('network');
        const coll = e.observations.find((o) => o.key === 'collectiveMs')!;
        expect(coll.value).toBeCloseTo(coll.peer!, 9);
      }
    }
  });

  it('a degraded link shows up as slow collectives, not as synchronisation wait', () => {
    const healthy = simulateTimeline(cfg({ jitter: 0, overlap: 0 }));
    const r = simulateTimeline(cfg({ slowCause: 'network', slowRank: 1, jitter: 0, overlap: 0 }));
    expect(r.commPerStep).toBeGreaterThan(r.commNominalPerStep * 2);
    expect(r.syncWaitPerStep).toBeCloseTo(healthy.syncWaitPerStep, 6);
    const seg = r.segs.find((s) => s.type === 'comm_exposed')!;
    const e = explainWait(r, seg.id)!;
    expect(e.category).toBe('communication');
    expect(e.upstream).toBe('network');
    expect(e.blockerRank).toBe(1);
    const h = explainWait(healthy, healthy.segs.find((s) => s.type === 'comm_exposed')!.id)!;
    expect(h.upstream).toBe('comm-volume');
  });

  it('data waits are explained by the loader, and checkpoint pauses by the checkpoint', () => {
    const r = simulateTimeline(cfg({ slowCause: 'data', slowRank: 0, jitter: 0, ckptEvery: 2 }));
    const dw = r.segs.filter((s) => s.type === 'data_wait');
    expect(dw.length).toBeGreaterThan(0);
    expect(dw.every((s) => s.rank === 0)).toBe(true);
    const e = explainWait(r, dw[0].id)!;
    expect(e.category).toBe('data');
    expect(e.upstream).toBe('data-read');
    const cpu = simulateTimeline(cfg({ slowCause: 'cpu', slowRank: 0, jitter: 0 }));
    expect(explainWait(cpu, cpu.segs.find((s) => s.type === 'data_wait')!.id)!.upstream).toBe('cpu');
    const ck = r.segs.filter((s) => s.type === 'ckpt');
    expect(ck.length).toBe(r.checkpoints * r.input.ranks);
    expect(explainWait(r, ck[0].id)!.category).toBe('checkpoint');
    expect(r.checkpointPauseTotal).toBeCloseTo(r.checkpoints * r.input.ckptMs, 9);
    expect(r.p95).toBeGreaterThan(r.p50 + r.input.ckptMs * 0.9);
    // Every wait segment can be explained; non-wait segments cannot.
    for (const s of r.segs) expect(explainWait(r, s.id) !== null).toBe(s.wait);
  });

  it('the critical path is a connected chain from t = 0 to the end', () => {
    const r = simulateTimeline(cfg({ slowCause: 'compute', jitter: 0.3, ckptEvery: 3 }));
    const crit = r.nodes.filter((n) => n.critical).sort((a, b) => a.start - b.start || a.end - b.end);
    expect(crit[0].start).toBe(0);
    expect(crit[crit.length - 1].end).toBeCloseTo(r.total, 9);
    for (let i = 1; i < crit.length; i++) expect(crit[i].start).toBeCloseTo(crit[i - 1].end, 6);
    expect(Object.values(r.criticalByType).reduce((a, b) => a + b, 0)).toBeCloseTo(r.total, 6);
    // With a compute-slow rank, the path runs through that rank's compute.
    expect(crit.filter((n) => n.type === 'fwd').every((n) => n.rank === 2)).toBe(true);
  });

  it('token throughput uses one denominator and three numerators', () => {
    const r = simulateTimeline(cfg({ nonPadFrac: 0.8, lossFrac: 0.7 }));
    const slots = r.input.ranks * r.input.accum * r.input.steps * r.input.tokensPerMicro;
    expect(r.tokensPerSec).toBeCloseTo(slots / (r.total / 1000), 6);
    expect(r.nonPadTokensPerSec).toBeCloseTo(r.tokensPerSec * 0.8, 6);
    expect(r.lossTokensPerSec).toBeCloseTo(r.tokensPerSec * 0.7, 6);
    // Loss tokens cannot exceed non-padding tokens.
    expect(simulateTimeline(cfg({ nonPadFrac: 0.5, lossFrac: 0.9 })).input.lossFrac).toBe(0.5);
  });

  it('bounds its inputs', () => {
    const r = simulateTimeline({ ranks: 1e9, steps: 1e9, accum: 99, buckets: 99, fwdMs: -5, slowFactor: 1e9 });
    expect(r.segs.length).toBeLessThanOrEqual(MAX_SEGMENTS);
    expect(checkTimeline(r)).toEqual([]);
    expect(Number.isFinite(r.total)).toBe(true);
  });
});

describe('incident i5', () => {
  it('observations agree with the root cause and only the upstream fix resolves it', async () => {
    const { incident } = await import('@/incidents/i5');
    expect(incident.baseline().resolved).toBe(false);
    const res = Object.fromEntries(incident.fixes.map((f) => [f.id, f.run()]));
    expect(res.net.resolved).toBe(false);
    expect(res.overlap.resolved).toBe(false);
    expect(res.workers.resolved).toBe(false);
    expect(res.read.resolved).toBe(true);
    // Fixes change simulated state, not just text: metric values differ from the baseline.
    const base = incident.baseline().metrics.map((m) => m.value).join('|');
    for (const f of incident.fixes) expect(res[f.id].metrics.map((m) => m.value).join('|')).not.toBe(base);
    expect(incident.hypotheses.filter((h) => h.correct).map((h) => h.id)).toEqual(['data']);
    expect(incident.evidence().length).toBeGreaterThanOrEqual(5);
    // The faulty run's own waits are attributed to rank 2's reads.
    const r = simulateTimeline({ ...TIMELINE_DEFAULTS, steps: 8, slowCause: 'data', slowRank: 2 });
    const w = r.segs.filter((s) => s.type === 'sync_wait' && s.t1 - s.t0 > 5);
    expect(w.length).toBeGreaterThan(0);
    for (const s of w) {
      const e = explainWait(r, s.id)!;
      expect(e.blockerRank).toBe(2);
      expect(e.upstream).toBe('data-read');
    }
  });
});
