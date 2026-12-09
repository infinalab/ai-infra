import { describe, expect, it } from 'vitest';
import {
  accumulateGradients,
  accumulationTime,
  allGather,
  allReduce,
  bucketSchedule,
  buildBuckets,
  checkContract,
  gradientScale,
  reduceScatter,
  ringAllReduce,
  ringTimeEstimate,
  runCollective,
  seededArrays,
  syncedGradient,
  unevenTokenLoss,
  type CollectiveCall,
  type ParamSpec,
} from '@/engine/collectives';
import { Rng } from '@/engine/rng';

const calls = (world: number, patch: Partial<Record<number, Partial<CollectiveCall>>> = {}): CollectiveCall[] =>
  Array.from({ length: world }, (_, rank) => ({ rank, kind: 'all_reduce' as const, op: 'sum' as const, count: 4, dtype: 'float32' as const, tag: 'bucket0', ...patch[rank] }));

describe('collective semantics on small arrays', () => {
  it('AllReduce gives every rank the same N reduced values', () => {
    const x = [[1, 2, 3, 4], [10, 20, 30, 40], [-1, 0, 1, 0], [5, 5, 5, 5]];
    expect(allReduce(x, 'sum')).toEqual(Array(4).fill([15, 27, 39, 49]));
    expect(allReduce(x, 'min')[2]).toEqual([-1, 0, 1, 0]);
    expect(allReduce(x, 'max')[0]).toEqual([10, 20, 30, 40]);
  });
  it('AllGather returns k·N values ordered by rank; ReduceScatter gives rank i block i', () => {
    const x = [[1, 2], [3, 4], [5, 6]];
    expect(allGather(x)).toEqual(Array(3).fill([1, 2, 3, 4, 5, 6]));
    const y = [[1, 2, 3, 4, 5, 6], [10, 20, 30, 40, 50, 60], [100, 200, 300, 400, 500, 600]];
    expect(reduceScatter(y, 'sum')).toEqual([[111, 222], [333, 444], [555, 666]]);
  });
  it('AllGather(ReduceScatter(x)) equals AllReduce(x) for SUM on seeded arrays', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const k = 2 + (seed % 7);
      const x = seededArrays(seed, k, k * (1 + (seed % 3)), -50, 50);
      expect(allGather(reduceScatter(x, 'sum'))).toEqual(allReduce(x, 'sum'));
      expect(allGather(reduceScatter(x, 'max'))).toEqual(allReduce(x, 'max'));
    }
  });
  it('is deterministic for a seed and rejects malformed input', () => {
    expect(seededArrays(7, 4, 4)).toEqual(seededArrays(7, 4, 4));
    expect(seededArrays(7, 4, 4)).not.toEqual(seededArrays(8, 4, 4));
    expect(() => allReduce([[1, 2], [1]], 'sum')).toThrow(RangeError);
    expect(() => reduceScatter([[1, 2, 3], [1, 2, 3]], 'sum')).toThrow(RangeError);
    expect(() => allReduce([[NaN]], 'sum')).toThrow(RangeError);
  });
});

describe('ring AllReduce trace', () => {
  it('executing the steps reproduces AllReduce for D = 2..8, all ops, divisible or not', () => {
    for (let D = 2; D <= 8; D++) {
      for (const n of [D, 2 * D, D + 3, 5]) {
        const x = seededArrays(100 + D * 10 + n, D, n, -99, 99);
        for (const op of ['sum', 'min', 'max'] as const) {
          const tr = ringAllReduce(x, op);
          expect(tr.frames.length).toBe(1 + 2 * (D - 1));
          expect(tr.result).toEqual(allReduce(x, op));
          expect(tr.frames[tr.frames.length - 1].buffers).toEqual(tr.result);
        }
      }
    }
  });
  it('after the reduce-scatter phase rank r holds exactly the reduced chunk r, like ReduceScatter', () => {
    const D = 4;
    const x = seededArrays(42, D, 8);
    const tr = ringAllReduce(x, 'sum');
    const mid = tr.frames[D - 1];
    expect(mid.phase).toBe('reduce_scatter');
    const rs = reduceScatter(x, 'sum');
    for (let r = 0; r < D; r++) {
      const [lo, hi] = tr.chunks[r];
      expect(mid.buffers[r].slice(lo, hi)).toEqual(rs[r]);
      expect(mid.contributions[r][r]).toBe(D);
      expect(mid.contributions[r].filter((c) => c === D).length).toBe(1);
    }
    expect(tr.frames[tr.frames.length - 1].contributions.flat().every((c) => c === D)).toBe(true);
  });
  it('each step moves one chunk per rank to its ring neighbour, and bytes match the estimate', () => {
    const D = 4;
    const n = 16;
    const tr = ringAllReduce(seededArrays(3, D, n), 'sum', 4);
    for (const f of tr.frames.slice(1)) {
      expect(f.transfers.length).toBe(D);
      expect(new Set(f.transfers.map((t) => t.chunk)).size).toBe(D);
      for (const t of f.transfers) expect(t.to).toBe((t.from + 1) % D);
    }
    const est = ringTimeEstimate({ ranks: D, alphaS: 1e-4, messageBytes: n * 4, betaBytesPerS: 1e9 });
    expect(tr.bytesSentPerRank).toEqual(Array(D).fill(est.bytesSentPerRank));
    expect(est.steps).toBe(tr.frames.length - 1);
  });
  it('time estimate follows 2(D−1)α + 2(D−1)/D · S/β', () => {
    const e = ringTimeEstimate({ ranks: 8, alphaS: 0.001, messageBytes: 4e9, betaBytesPerS: 1e10 });
    expect(e.latencyS).toBeCloseTo(0.014, 12);
    expect(e.transferS).toBeCloseTo((14 / 8) * 0.4, 12);
    expect(e.totalS).toBeCloseTo(0.014 + 0.7, 12);
    expect(() => ringTimeEstimate({ ranks: 1, alphaS: 0, messageBytes: 1, betaBytesPerS: 1 })).toThrow(RangeError);
  });
});

describe('contract and late ranks', () => {
  const inputs = seededArrays(5, 4, 4);
  it('accepts a matching call and returns the numeric result', () => {
    const out = runCollective({ calls: calls(4), inputs, arrivalsMs: [0, 0, 0, 0], timeoutMs: 1000, commMs: 5 });
    expect(out.status).toBe('ok');
    if (out.status === 'ok') {
      expect(out.outputs).toEqual(allReduce(inputs, 'sum'));
      expect(out.completedAtMs).toBe(5);
    }
  });
  it('names the deviating rank for shape, dtype and order mismatches', () => {
    for (const [patch, code] of [[{ count: 8 }, 'count'], [{ dtype: 'bfloat16' }, 'dtype'], [{ tag: 'bucket1' }, 'order'], [{ op: 'max' }, 'op']] as const) {
      const c = checkContract(calls(4, { 2: patch }), 4);
      expect(c.ok).toBe(false);
      if (!c.ok) expect(c.violations).toEqual([expect.objectContaining({ code, rank: 2 })]);
    }
    expect(checkContract(calls(3), 4).ok).toBe(false);
    expect(runCollective({ calls: calls(4, { 1: { tag: 'bucket1' } }), inputs, arrivalsMs: [0, 0, 0, 0], timeoutMs: 10, commMs: 1 }).status).toBe('contract_error');
  });
  it('a late rank within the limit completes, and the others record the wait', () => {
    const out = runCollective({ calls: calls(4), inputs, arrivalsMs: [10, 12, 400, 11], timeoutMs: 1000, commMs: 5 });
    expect(out.status).toBe('ok');
    if (out.status === 'ok') {
      expect(out.slowestRank).toBe(2);
      expect(out.perRank.map((r) => r.waitedMs)).toEqual([390, 388, 0, 389]);
      expect(out.completedAtMs).toBe(405);
    }
  });
  it('a rank that is too late makes the OTHERS time out; the first reporter is not the origin', () => {
    const out = runCollective({ calls: calls(4), inputs, arrivalsMs: [10, 12, 5000, 11], timeoutMs: 1000, commMs: 5 });
    expect(out.status).toBe('timeout');
    if (out.status === 'timeout') {
      expect(out.originRanks).toEqual([2]);
      expect(out.firstReporter).toBe(0);
      expect(out.firstReportAtMs).toBe(1010);
      expect(out.perRank.map((r) => r.state)).toEqual(['timed_out', 'timed_out', 'arrived_after_abort', 'timed_out']);
      expect(out.perRank.filter((r) => r.state === 'timed_out').every((r) => r.rank !== 2)).toBe(true);
    }
  });
  it('a failed rank never reports; all survivors time out', () => {
    const out = runCollective({ calls: calls(4), inputs, arrivalsMs: [10, 12, null, 11], timeoutMs: 1000, commMs: 5 });
    expect(out.status).toBe('timeout');
    if (out.status === 'timeout') {
      expect(out.originRanks).toEqual([2]);
      expect(out.perRank[2]).toMatchObject({ state: 'absent', reportedAtMs: null });
      expect(out.perRank.filter((r) => r.state === 'timed_out').length).toBe(3);
    }
  });
});

describe('data-parallel gradient semantics', () => {
  const rng = new Rng(11);
  const perSample = Array.from({ length: 4 }, () => Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => rng.int(-8, 8))));
  it('mean-of-local-means with equal batches is the global mean; other combinations are scaled', () => {
    for (const lossReduction of ['mean', 'sum'] as const)
      for (const sync of ['mean', 'sum'] as const) {
        const g = syncedGradient(perSample, lossReduction, sync);
        const scale = gradientScale({ lossReduction, sync, world: 4, localBatch: 3 });
        expect(g.scale).toBe(scale);
        g.synced.forEach((v, i) => expect(v).toBeCloseTo(scale * g.globalMean[i], 9));
      }
    expect(gradientScale({ lossReduction: 'mean', sync: 'mean', world: 4, localBatch: 3 })).toBe(1);
    expect(gradientScale({ lossReduction: 'mean', sync: 'sum', world: 4, localBatch: 3 })).toBe(4);
    expect(gradientScale({ lossReduction: 'sum', sync: 'sum', world: 4, localBatch: 3 })).toBe(12);
  });
  it('sum then divide equals the mean of per-rank gradients', () => {
    const g = syncedGradient(perSample, 'mean', 'mean');
    const mean = g.local[0].map((_, i) => g.local.reduce((a, r) => a + r[i], 0) / 4);
    g.synced.forEach((v, i) => expect(v).toBeCloseTo(mean[i], 12));
    g.summed.forEach((v, i) => expect(v / 4).toBeCloseTo(g.synced[i], 12));
  });
  it('with uneven local batches no single scale exists', () => {
    const uneven = [perSample[0], perSample[1].slice(0, 1)];
    expect(syncedGradient(uneven, 'mean', 'mean').scale).toBeNull();
  });
  it('averaging rank means differs from the token-weighted mean when token counts differ', () => {
    const u = unevenTokenLoss([{ meanLoss: 2, tokens: 1000 }, { meanLoss: 2, tokens: 1000 }, { meanLoss: 2, tokens: 1000 }, { meanLoss: 4, tokens: 100 }]);
    expect(u.meanOfRankMeans).toBeCloseTo(2.5, 12);
    expect(u.globalTokenMean).toBeCloseTo(6400 / 3100, 12);
    expect(u.gap).toBeGreaterThan(0.4);
    expect(u.correctedMean).toBeCloseTo(u.globalTokenMean, 12);
    expect(u.tokenWeightUnweighted[3] / u.tokenWeightUnweighted[0]).toBeCloseTo(10, 12);
    expect(u.correction.reduce((a, b) => a + b, 0)).toBeCloseTo(4, 12);
    const even = unevenTokenLoss([{ meanLoss: 2, tokens: 500 }, { meanLoss: 4, tokens: 500 }]);
    expect(even.gap).toBeCloseTo(0, 12);
  });
});

describe('buckets, overlap and accumulation', () => {
  const params: ParamSpec[] = [
    { name: 'embed', bytes: 40 },
    { name: 'block0', bytes: 30 },
    { name: 'block1', bytes: 30 },
    { name: 'block2', bytes: 30 },
    { name: 'head', bytes: 20 },
  ];
  it('buckets follow reverse registration order, respect the cap and conserve bytes', () => {
    const b = buildBuckets(params, 60);
    expect(b.map((x) => x.params)).toEqual([['head', 'block2'], ['block1', 'block0'], ['embed']]);
    expect(b.reduce((a, x) => a + x.bytes, 0)).toBe(150);
    expect(buildBuckets(params, 10).length).toBe(5);
    expect(buildBuckets(params, 1e9).length).toBe(1);
  });
  it('overlap hides communication behind backward without changing its total', () => {
    const base = { params, capBytes: 60, backwardMsPerByte: 1, alphaMs: 2, bytesPerMs: 2 };
    const on = bucketSchedule({ ...base, overlap: true });
    const off = bucketSchedule({ ...base, overlap: false });
    expect(on.backwardEndMs).toBe(150);
    expect(on.commTotalMs).toBeCloseTo(off.commTotalMs, 12);
    expect(off.overlappedMs).toBe(0);
    expect(off.exposedMs).toBeCloseTo(off.commTotalMs, 12);
    expect(on.overlappedMs + on.exposedMs).toBeCloseTo(on.commTotalMs, 12);
    expect(on.exposedMs).toBeLessThan(off.exposedMs);
    expect(on.stepEndMs).toBeLessThan(off.stepEndMs);
    // An allreduce never starts before its bucket's gradients exist, and the channel is used serially.
    const comm = on.events.filter((e) => e.lane === 'comm');
    const bw = on.events.filter((e) => e.lane === 'backward');
    comm.forEach((c, i) => {
      expect(c.t0).toBeGreaterThanOrEqual(bw[i].t1);
      if (i > 0) expect(c.t0).toBeGreaterThanOrEqual(comm[i - 1].t1);
    });
    // The last bucket is ready only when backward ends, so some communication is always exposed.
    expect(on.exposedMs).toBeGreaterThan(0);
  });
  it('no_sync-style accumulation gives the same gradient with fewer collectives', () => {
    const grads = Array.from({ length: 8 }, (_, m) => seededArrays(200 + m, 4, 6));
    const every = accumulateGradients(grads, false);
    const last = accumulateGradients(grads, true);
    expect(last.summed).toEqual(every.summed);
    expect(every.collectives).toBe(8);
    expect(last.collectives).toBe(1);
    expect(last.elementsCommunicated * 8).toBe(every.elementsCommunicated);
    const t0 = accumulationTime({ accumulation: 8, noSync: false, microMs: 100, commMs: 30 });
    const t1 = accumulationTime({ accumulation: 8, noSync: true, microMs: 100, commMs: 30 });
    expect(t0.stepMs).toBe(1040);
    expect(t1.stepMs).toBe(830);
  });
});
