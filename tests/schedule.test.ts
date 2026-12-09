import { describe, expect, it } from 'vitest';
import { checkSchedule, idealBubbleFraction, idealUtilization, simulateSchedule, stageOrder } from '@/engine/schedule';
import { gpuCost, mfu, ringCommMs, scalingCurve, trainFlops6PT, type ScalingInput } from '@/engine/capacity';

const GRID_P = [1, 2, 3, 4, 6, 8];
const GRID_M = [1, 2, 4, 7, 8, 16, 32];

describe('pipeline schedules', () => {
  it('balanced GPipe: measured utilisation and bubble equal the closed forms', () => {
    for (const p of GRID_P)
      for (const m of GRID_M) {
        const r = simulateSchedule({ stages: p, micro: m, fwd: 1, bwd: 1, kind: 'gpipe' });
        expect(checkSchedule(r)).toEqual([]);
        expect(r.utilization).toBeCloseTo(idealUtilization(p, m), 10);
        expect(r.utilization).toBeCloseTo(m / (m + p - 1), 10);
        expect(r.bubbleFraction).toBeCloseTo(idealBubbleFraction(p, m), 10);
        expect(r.bubbleFraction).toBeCloseTo((p - 1) / (m + p - 1), 10);
        // The two source conventions are the same idle time over different denominators.
        expect(r.bubbleOverIdeal).toBeCloseTo((p - 1) / m, 10);
        expect(r.total).toBeCloseTo((m + p - 1) * 2, 10);
        expect(r.utilization + r.bubbleFraction).toBeCloseTo(1, 10);
      }
  });

  it('the closed form does not need fwd = bwd, but breaks with transfer time or a slow stage', () => {
    const a = simulateSchedule({ stages: 4, micro: 8, fwd: 1, bwd: 2, kind: 'gpipe' });
    expect(a.utilization).toBeCloseTo(idealUtilization(4, 8), 10);
    const b = simulateSchedule({ stages: 4, micro: 8, fwd: 1, bwd: 2, transfer: 0.5, kind: 'gpipe' });
    expect(checkSchedule(b)).toEqual([]);
    expect(b.utilization).toBeLessThan(a.utilization);
    const c = simulateSchedule({ stages: 4, micro: 8, fwd: 1, bwd: 2, kind: 'gpipe', slowStage: 1, slowFactor: 2 });
    expect(checkSchedule(c)).toEqual([]);
    expect(c.utilization).toBeLessThan(a.utilization);
  });

  it('dependencies and exclusivity hold for both schedules over a grid, with transfer and a slow stage', () => {
    for (const kind of ['gpipe', '1f1b'] as const)
      for (const p of GRID_P)
        for (const m of GRID_M)
          for (const transfer of [0, 0.3]) {
            const r = simulateSchedule({ stages: p, micro: m, fwd: 1, bwd: 1.5, transfer, kind, slowStage: p - 1, slowFactor: 1.5 });
            expect(checkSchedule(r)).toEqual([]);
            expect(r.idle.every((g) => g.end > g.start)).toBe(true);
            expect(r.stages.flat().length).toBe(2 * p * m);
          }
  });

  it('1F1B is its own task ordering: every task once, alternating on the last stage', () => {
    const o = stageOrder('1f1b', 4, 6, 3).map((x) => x.phase).join('');
    expect(o).toBe('FBFBFBFBFBFB');
    const first = stageOrder('1f1b', 4, 6, 0);
    expect(first.slice(0, 3).every((x) => x.phase === 'F')).toBe(true);
    expect(new Set(first.map((x) => `${x.phase}${x.mb}`)).size).toBe(12);
  });

  it('in-flight activations: GPipe holds m per stage, 1F1B at most min(p − s, m)', () => {
    for (const p of [2, 4, 8])
      for (const m of [2, 8, 32]) {
        const g = simulateSchedule({ stages: p, micro: m, fwd: 1, bwd: 1, kind: 'gpipe' });
        expect(g.inflightPeak).toEqual(new Array(p).fill(m));
        const f = simulateSchedule({ stages: p, micro: m, fwd: 1, bwd: 1, kind: '1f1b' });
        f.inflightPeak.forEach((v, s) => expect(v).toBe(Math.min(p - s, m)));
      }
  });

  it('1F1B bubble is measured from its own timeline', () => {
    const rows: string[] = [];
    for (const p of [2, 4, 8])
      for (const m of [4, 8, 16]) {
        const g = simulateSchedule({ stages: p, micro: m, fwd: 1, bwd: 1, kind: 'gpipe' });
        const f = simulateSchedule({ stages: p, micro: m, fwd: 1, bwd: 1, kind: '1f1b' });
        rows.push(`${p},${m}: gpipe ${g.total} 1f1b ${f.total}`);
        expect(f.busy).toBeCloseTo(g.busy, 10);
        // In this model, with equal durations and m ≥ p, the measured 1F1B makespan matches GPipe's.
        if (m >= p) expect(f.total).toBeCloseTo(g.total, 10);
      }
    const u = simulateSchedule({ stages: 4, micro: 8, fwd: 1, bwd: 2, kind: '1f1b' });
    expect(u.bubbleFraction).toBeGreaterThan(0);
    expect(u.utilization + u.bubbleFraction).toBeCloseTo(1, 10);
  });

  it('is deterministic and bounds its inputs', () => {
    const a = simulateSchedule({ stages: 4, micro: 8, fwd: 1, bwd: 2, transfer: 0.2, kind: '1f1b' });
    const b = simulateSchedule({ stages: 4, micro: 8, fwd: 1, bwd: 2, transfer: 0.2, kind: '1f1b' });
    expect(a).toEqual(b);
    const big = simulateSchedule({ stages: 1e6, micro: 1e6, fwd: -1, bwd: NaN, kind: 'gpipe' });
    expect(big.stages.flat().length).toBeLessThanOrEqual(5000);
    expect(checkSchedule(big)).toEqual([]);
  });
});

describe('capacity estimates', () => {
  it('6PT and MFU follow their definitions', () => {
    expect(trainFlops6PT(7e9, 1e12)).toBe(6 * 7e9 * 1e12);
    const r = mfu({ params: 1e9, tokensPerSec: 50_000, gpus: 8, peakFlopsPerGpu: 1e14 });
    expect(r.mfu).toBeCloseTo((6e9 * 50_000) / (8 * 1e14), 12);
    expect(r.hfu).toBeCloseTo(r.mfu, 12);
    const re = mfu({ params: 1e9, tokensPerSec: 50_000, gpus: 8, peakFlopsPerGpu: 1e14, recomputeFraction: 1 });
    expect(re.mfu).toBeCloseTo(r.mfu, 12);
    expect(re.hfu).toBeCloseTo(r.mfu * (8 / 6), 12);
    // Same throughput on twice the GPUs halves MFU.
    expect(mfu({ params: 1e9, tokensPerSec: 50_000, gpus: 16, peakFlopsPerGpu: 1e14 }).mfu).toBeCloseTo(r.mfu / 2, 12);
  });

  const base: ScalingInput = { mode: 'strong', batchTokens: 65536, computeMsPerToken: 0.01, fixedMs: 20, gradBytes: 2e9, bandwidth: 50e9, latencyMs: 0.5, overlap: 0.5 };
  const N = [1, 2, 4, 8, 16, 32];

  it('strong scaling keeps the global batch; weak scaling keeps the per-device batch', () => {
    const s = scalingCurve(base, N);
    const w = scalingCurve({ ...base, mode: 'weak', batchTokens: 8192 }, N);
    for (const p of s) {
      expect(p.globalBatchTokens).toBeCloseTo(65536, 6);
      expect(p.perDeviceTokens).toBeCloseTo(65536 / p.gpus, 6);
      expect(p.stepMs).toBeCloseTo(p.computeMs + p.fixedMs + p.exposedCommMs, 9);
    }
    for (const p of w) {
      expect(p.perDeviceTokens).toBe(8192);
      expect(p.globalBatchTokens).toBe(8192 * p.gpus);
    }
    expect(s[0].speedup).toBe(1);
    expect(w[0].efficiency).toBe(1);
    // Efficiency never exceeds 1 in this model and falls as fixed and communication costs take a larger share.
    for (let i = 1; i < N.length; i++) {
      expect(s[i].efficiency).toBeLessThan(s[i - 1].efficiency);
      expect(s[i].efficiency).toBeLessThanOrEqual(1);
      expect(w[i].efficiency).toBeLessThanOrEqual(1);
    }
    // Strong-scaling speedup is capped by the part that does not shrink (Amdahl-style bound).
    const floor = base.fixedMs;
    expect(s[s.length - 1].speedup).toBeLessThan(s[0].stepMs / floor);
  });

  it('with no fixed cost and no communication, both modes scale linearly', () => {
    const ideal = { ...base, fixedMs: 0, gradBytes: 0, latencyMs: 0 };
    for (const p of scalingCurve(ideal, N)) expect(p.efficiency).toBeCloseTo(1, 10);
    for (const p of scalingCurve({ ...ideal, mode: 'weak' }, N)) expect(p.efficiency).toBeCloseTo(1, 10);
    expect(ringCommMs(1e9, 1, 1e9, 1)).toBe(0);
  });

  it('cost is price × GPU hours and nothing else', () => {
    const c = gpuCost(3.6e9, 1e5, 8, 2);
    expect(c.hours).toBeCloseTo(10, 10);
    expect(c.gpuHours).toBeCloseTo(80, 10);
    expect(c.cost).toBeCloseTo(160, 10);
  });
});
