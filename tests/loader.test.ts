import { describe, expect, it } from 'vitest';
import { dataWaitMs, MAX_EVENTS, normalizeLoader, resumeShuffle, runReplicas, shuffleStream, simulateLoader, steadyCapacity, verdict, type LoaderConfig, type LoaderResult } from '@/engine/loader';
import { incident as i1 } from '@/incidents/i1';
import { incident as i2 } from '@/incidents/i2';

/** A GPU fast enough to be starved by every loader below, so that throughput equals production rate. */
const HUNGRY: Partial<LoaderConfig> = { stepMs: 20, h2dMs: 2, steps: 300 };

function checkInvariants(r: LoaderResult) {
  expect(r.violations).toEqual([]);
  for (const [, d] of r.queue) {
    expect(d).toBeGreaterThanOrEqual(0);
    expect(d).toBeLessThanOrEqual(r.config.capacity);
  }
  expect(r.peakQueue).toBeLessThanOrEqual(r.config.capacity);
  // Conservation: every produced batch is consumed, queued, or in the host-to-device stage.
  expect(r.produced).toBe(r.consumed + r.inQueue + r.staged);
  expect(r.staged).toBeLessThanOrEqual(1);
  // No batch is consumed before it was produced, and none twice.
  const enq = new Map<number, number>();
  const seen = new Set<number>();
  for (const e of r.events) {
    if (e.type === 'enqueue') enq.set(e.batch, e.t);
    if (e.type === 'step_start') {
      expect(enq.has(e.batch)).toBe(true);
      expect(enq.get(e.batch)!).toBeLessThanOrEqual(e.t);
      expect(seen.has(e.batch)).toBe(false);
      seen.add(e.batch);
    }
  }
  expect(r.events.length).toBeLessThanOrEqual(MAX_EVENTS);
  // Events are in time order; GPU segments tile the run without overlap.
  for (let i = 1; i < r.events.length; i++) expect(r.events[i].t).toBeGreaterThanOrEqual(r.events[i - 1].t);
  for (let i = 1; i < r.gpuSegs.length; i++) expect(r.gpuSegs[i].t0).toBeCloseTo(r.gpuSegs[i - 1].t1, 6);
  const total = r.gpuSegs.reduce((s, g) => s + g.t1 - g.t0, 0);
  expect(total).toBeCloseTo(r.tEnd, 4);
}

describe('loader simulation', () => {
  it('is deterministic: same seed and config give the same events in the same order', () => {
    const a = simulateLoader({ jitter: 0.8, cacheHitRate: 0.3 });
    const b = simulateLoader({ jitter: 0.8, cacheHitRate: 0.3 });
    expect(b.events).toEqual(a.events);
    expect(b.gpuSegs).toEqual(a.gpuSegs);
    expect(b.workerSegs).toEqual(a.workerSegs);
    const c = simulateLoader({ jitter: 0.8, cacheHitRate: 0.3, seed: 8 });
    expect(c.events).not.toEqual(a.events);
  });

  it('keeps its invariants over a grid of configurations, including the extremes', () => {
    const grid: Partial<LoaderConfig>[] = [
      {},
      { pinned: false },
      { capacity: 1, workers: 32, jitter: 1 },
      { capacity: 64, workers: 32, steps: 300 },
      { cores: 1, workers: 8, decodeMs: 400 },
      { cacheHitRate: 1 },
      { cacheHitRate: 0.5, contentionLimit: 1, workers: 6 },
      { h2dMs: 0, stepMs: 1, steps: 300, workers: 32, cores: 64, decodeMs: 1, requestLatencyMs: 0, bandwidthMBps: 5000 },
      { h2dMs: 200, stepMs: 50, pinned: true },
      { requestsPerBatch: 64, requestLatencyMs: 500, jitter: 1, steps: 40 },
    ];
    for (const g of grid) {
      const r = simulateLoader(g);
      checkInvariants(r);
      if (!r.truncated) expect(r.stepsCompleted).toBe(r.config.steps);
    }
  });

  it('clamps out-of-range input instead of running it', () => {
    const c = normalizeLoader({ workers: 1e9, steps: 1e9, capacity: -5, jitter: NaN, cacheHitRate: 7, stepMs: 0 });
    expect(c.workers).toBe(32);
    expect(c.steps).toBe(300);
    expect(c.capacity).toBe(1);
    expect(c.jitter).toBe(0.3);
    expect(c.cacheHitRate).toBe(1);
    expect(c.stepMs).toBe(1);
    const r = simulateLoader({ workers: 1e9, steps: 1e9 });
    expect(r.events.length).toBeLessThanOrEqual(MAX_EVENTS);
  });

  it('more workers stop helping once bandwidth is the limit', () => {
    const rate = (workers: number) => simulateLoader({ ...HUNGRY, workers }).producedPerSec;
    const r = [1, 2, 4, 8, 16, 32].map(rate);
    const cap = steadyCapacity({ ...HUNGRY, workers: 32 });
    expect(cap.binding).toBe('bandwidth');
    expect(r[1] / r[0]).toBeGreaterThan(1.7); // 1 → 2 workers nearly doubles
    expect(r[5] / r[4]).toBeLessThan(1.05); // 16 → 32 workers adds almost nothing
    for (const x of r) expect(x).toBeLessThanOrEqual(cap.boundPerSec * 1.02);
    expect(r[5]).toBeGreaterThan(cap.boundPerSec * 0.85);
  });

  it('more workers stop helping once CPU cores are the limit, and decode time per batch inflates', () => {
    const base: Partial<LoaderConfig> = { ...HUNGRY, cores: 2, decodeMs: 300, requestsPerBatch: 2 };
    const few = simulateLoader({ ...base, workers: 2 });
    const many = simulateLoader({ ...base, workers: 16 });
    const cap = steadyCapacity({ ...base, workers: 16 });
    expect(cap.binding).toBe('cpu');
    expect(cap.boundPerSec).toBeCloseTo(2 / 0.3, 6);
    expect(many.producedPerSec).toBeLessThanOrEqual(cap.boundPerSec * 1.02);
    expect(many.producedPerSec / few.producedPerSec).toBeLessThan(1.5); // 8× the workers, far less than 8× the batches
    expect(many.cpuUtil).toBeGreaterThan(0.85);
    expect(verdict(many)).toBe('decode');
    const ex = many.gpuSegs.filter((g) => g.explain && g.explain.cause === 'decode').pop()!.explain!;
    expect(ex.decodeSlowdown).toBeGreaterThan(3); // 16 workers on 2 cores
    expect(many.hostMemMB).toBeGreaterThan(few.hostMemMB);
  });

  it('request throttling caps throughput when storage limits concurrent requests', () => {
    const base: Partial<LoaderConfig> = { ...HUNGRY, contentionLimit: 2, bandwidthMBps: 2000, requestsPerBatch: 16 };
    const cap = steadyCapacity({ ...base, workers: 16 });
    expect(cap.binding).toBe('requests');
    const r = simulateLoader({ ...base, workers: 16 });
    expect(r.producedPerSec).toBeLessThanOrEqual(cap.boundPerSec * 1.02);
    const ex = r.gpuSegs.filter((g) => g.explain && g.explain.cause === 'fetch').pop()!.explain!;
    expect(ex.requestSlowdown).toBeGreaterThan(2);
  });

  it('the analytic estimate tracks the simulated production rate', () => {
    for (const workers of [1, 2, 3, 4, 6, 8, 12]) {
      for (const extra of [{}, { cores: 2, decodeMs: 300 }, { contentionLimit: 2 }] as Partial<LoaderConfig>[]) {
        const cfg = { ...HUNGRY, workers, ...extra };
        const cap = steadyCapacity(cfg);
        const sim = simulateLoader(cfg).producedPerSec;
        expect(cap.estimatePerSec).toBeLessThanOrEqual(cap.boundPerSec + 1e-9);
        expect(Math.abs(sim - cap.estimatePerSec) / cap.estimatePerSec).toBeLessThan(0.15);
      }
    }
  });

  it('under sustained under-supply a bigger buffer does not change long-run throughput', () => {
    const runs = [1, 4, 16, 64].map((capacity) => simulateLoader({ capacity, steps: 300 }));
    expect(runs[0].capacity.underSupplied).toBe(true);
    for (const r of runs) {
      expect(r.steadyStepsPerSec).toBeLessThan(r.capacity.demandPerSec * 0.9);
      expect(Math.abs(r.steadyStepsPerSec - runs[0].steadyStepsPerSec) / runs[0].steadyStepsPerSec).toBeLessThan(0.02);
      expect(verdict(r)).toBe('fetch');
      expect(r.peakQueue).toBeLessThanOrEqual(3); // the queue never fills, whatever its capacity
    }
  });

  it('with adequate mean supply a bigger buffer absorbs jitter', () => {
    const base: Partial<LoaderConfig> = { workers: 2, requestsPerBatch: 4, bandwidthMBps: 400, decodeMs: 40, jitter: 1, steps: 300 };
    expect(steadyCapacity(base).underSupplied).toBe(false);
    const small = simulateLoader({ ...base, capacity: 1 });
    const large = simulateLoader({ ...base, capacity: 8 });
    expect(dataWaitMs(small)).toBeGreaterThan(500);
    expect(verdict(small)).toBe('burst');
    expect(small.waitMsByCause.burst).toBeGreaterThan(small.waitMsByCause.fetch + small.waitMsByCause.decode);
    expect(dataWaitMs(large)).toBe(0);
    expect(large.steadyStepsPerSec).toBeCloseTo(large.capacity.demandPerSec, 6);
    // Without jitter the same configuration needs no buffer at all.
    expect(dataWaitMs(simulateLoader({ ...base, capacity: 1, jitter: 0 }))).toBe(0);
  });

  it('names start-up, and nothing else, when the loader keeps up', () => {
    const r = simulateLoader({ workers: 8, bandwidthMBps: 800 });
    expect(r.waitMsByCause.startup).toBeGreaterThan(0);
    expect(dataWaitMs(r)).toBe(0);
    expect(['not_loader', 'startup_only']).toContain(verdict(r));
    expect(r.workerMs.blocked).toBeGreaterThan(0); // back-pressure: producers block on the full queue
    expect(r.peakQueue).toBe(r.config.capacity);
  });

  it('pinned memory overlaps the host-to-device copy with compute', () => {
    const serial = simulateLoader({ workers: 8, bandwidthMBps: 800, pinned: false, h2dMs: 25 });
    const overlap = simulateLoader({ workers: 8, bandwidthMBps: 800, pinned: true, h2dMs: 25 });
    expect(serial.capacity.cycleMs).toBe(125);
    expect(overlap.capacity.cycleMs).toBe(100);
    expect(serial.meanStepMs).toBeCloseTo(125, 6);
    expect(overlap.meanStepMs).toBeCloseTo(100, 6);
    expect(serial.gpuH2dMs).toBeCloseTo(25 * serial.stepsCompleted, 6);
    expect(overlap.gpuH2dMs).toBeLessThanOrEqual(25);
  });

  it('cache hits skip the remote fetch', () => {
    const cold = simulateLoader({ steps: 200 });
    const warm = simulateLoader({ steps: 200, cacheHitRate: 0.9 });
    expect(cold.cacheHits).toBe(0);
    expect(warm.cacheHits / warm.batchesStarted).toBeGreaterThan(0.8);
    expect(warm.linkUtil).toBeLessThan(cold.linkUtil * 0.3);
    expect(dataWaitMs(warm)).toBe(0);
  });

  it('runs replicas with different seeds; the slowest sets the synchronous pace', () => {
    const rr = runReplicas({ jitter: 0.5 }, 3, [{}, {}, { requestLatencyMs: 60 }]);
    expect(rr.replicas).toHaveLength(3);
    expect(rr.replicas[0].result.config.seed).not.toBe(rr.replicas[1].result.config.seed);
    expect(rr.slowest).toBe(2);
    expect(rr.syncStepsPerSec).toBe(Math.min(...rr.replicas.map((x) => x.result.steadyStepsPerSec)));
    expect(runReplicas({ jitter: 0.5 }, 3)).toEqual(runReplicas({ jitter: 0.5 }, 3));
  });
});

describe('stream shuffle and resume state', () => {
  const base = { shards: 6, perShard: 16, buffer: 12, mode: 'buffer' as const, seed: 11, epoch: 0 };

  it('emits every sample exactly once and is reproducible per seed and epoch', () => {
    for (const mode of ['buffer', 'global'] as const) {
      const r = shuffleStream({ ...base, mode });
      expect(r.order.slice().sort((a, b) => a - b)).toEqual(Array.from({ length: 96 }, (_, i) => i));
      expect(shuffleStream({ ...base, mode }).order).toEqual(r.order);
      expect(shuffleStream({ ...base, mode, epoch: 1 }).order).not.toEqual(r.order);
    }
  });

  it('a shuffle buffer only moves samples locally; a global shuffle does not', () => {
    expect(shuffleStream({ ...base, buffer: 1 }).order).toEqual(Array.from({ length: 96 }, (_, i) => i));
    const small = shuffleStream({ ...base, buffer: 4 });
    const big = shuffleStream({ ...base, buffer: 48 });
    const global = shuffleStream({ ...base, mode: 'global' });
    expect(small.maxEarly).toBeLessThanOrEqual(3);
    expect(big.maxEarly).toBeLessThanOrEqual(47);
    expect(small.normDisplacement).toBeLessThan(big.normDisplacement);
    expect(big.normDisplacement).toBeLessThan(global.normDisplacement + 0.05);
    expect(global.normDisplacement).toBeGreaterThan(0.25);
    expect(small.shardsPerWindow).toBeLessThan(global.shardsPerWindow);
    expect(small.sameShardAdjacent).toBeGreaterThan(global.sameShardAdjacent);
  });

  it('resume is exact only when buffer, RNG position and cursor are all restored', () => {
    const at = { consumed: 30, prefetch: 5 };
    const exact = resumeShuffle(base, { ...at, policy: 'exact' });
    expect(exact.sameOrder).toBe(true);
    expect(exact.duplicates).toEqual([]);
    expect(exact.missing).toEqual([]);
    expect(exact.checkpoint.shuffleBuffer).toHaveLength(12);
    expect(exact.checkpoint.cursor).toBe(42);
    expect(exact.checkpoint.rngDraws).toBe(30);
    expect(exact.checkpoint.prefetched).toEqual(exact.reference.slice(30, 35));

    const dropped = resumeShuffle(base, { ...at, policy: 'drop_prefetched' });
    expect(dropped.missing).toEqual(dropped.checkpoint.prefetched.slice().sort((a, b) => a - b));
    expect(dropped.duplicates).toEqual([]);

    const cursorOnly = resumeShuffle(base, { ...at, policy: 'cursor_only' });
    expect(cursorOnly.missing).toEqual(cursorOnly.checkpoint.shuffleBuffer.slice().sort((a, b) => a - b));
    expect(cursorOnly.duplicates).toEqual([]);

    const countOnly = resumeShuffle(base, { ...at, policy: 'count_only' });
    expect(countOnly.duplicates.length).toBeGreaterThan(0);
    expect(countOnly.missing.length).toBe(countOnly.duplicates.length);

    const reseed = resumeShuffle(base, { ...at, policy: 'reseed' });
    expect(reseed.duplicates).toEqual([]);
    expect(reseed.missing).toEqual([]);
    expect(reseed.sameOrder).toBe(false);
  });
});

describe('incidents built on these engines', () => {
  it('i1: the faulty loader is fetch-bound; only fixes that raise supply above demand resolve it', () => {
    const base = i1.baseline();
    expect(base.resolved).toBe(false);
    const out = Object.fromEntries(i1.fixes.map((f) => [f.id, f.run()]));
    expect(out.shards.resolved).toBe(true);
    expect(out.cache.resolved).toBe(true);
    expect(out.prefetch.resolved).toBe(false);
    expect(out.workers.resolved).toBe(false);
    // A fix changes the simulated numbers, not only the wording.
    expect(out.shards.metrics.map((m) => m.value)).not.toEqual(base.metrics.map((m) => m.value));
    expect(out.prefetch.metrics[0].value).toBe(base.metrics[0].value);
    expect(i1.hypotheses.filter((h) => h.correct)).toHaveLength(1);
    expect(i1.evidence().length).toBeGreaterThanOrEqual(5);
  });

  it('i2: duplicates come from missing rank sharding; changing the seed does not help', () => {
    const base = i2.baseline();
    expect(base.resolved).toBe(false);
    const out = Object.fromEntries(i2.fixes.map((f) => [f.id, f.run()]));
    expect(out.seed.resolved).toBe(false);
    expect(out.strided.resolved).toBe(true);
    expect(out.workers.resolved).toBe(false);
    expect(i2.hypotheses.filter((h) => h.correct)).toHaveLength(1);
    expect(i2.evidence().length).toBeGreaterThanOrEqual(5);
  });
});
