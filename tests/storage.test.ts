import { describe, expect, it } from 'vitest';
import { clampStorage, DEFAULT_STORAGE, MAX_EVENTS, simulateRead, sweepFiles, type StorageConfig } from '@/engine/storage';
import { curate, DEFAULT_CURATION } from '@/engine/corpus';

const cfg = (p: Partial<StorageConfig>): StorageConfig => ({ ...DEFAULT_STORAGE, ...p });
const FILE_COUNTS = [1, 2, 8, 64, 512, 4096];

describe('storage read model', () => {
  it('is deterministic per seed, including event order', () => {
    const a = simulateRead(cfg({ failureProb: 0.2, files: 256 }));
    const b = simulateRead(cfg({ failureProb: 0.2, files: 256 }));
    expect(b).toEqual(a);
    const c = simulateRead(cfg({ failureProb: 0.2, files: 256, seed: 8 }));
    expect(c.events).not.toEqual(a.events);
  });

  it('conserves bytes: transferred = data + re-read, and data equals the configured volume', () => {
    for (const files of FILE_COUNTS) {
      for (const failureProb of [0, 0.05, 0.3]) {
        const r = simulateRead(cfg({ files, failureProb }));
        expect(r.dataBytes).toBeCloseTo(16e9, 0);
        expect(r.transferredBytes).toBeCloseTo(r.dataBytes + r.rereadBytes, 3);
        expect(r.getRequests).toBe(files + r.failures);
        if (!r.eventsTruncated) {
          const sum = r.events.reduce((s, e) => s + e.bytes, 0);
          expect(sum / r.transferredBytes).toBeCloseTo(1, 9);
          // Every file is delivered in full exactly once.
          expect(r.events.filter((e) => e.ok).length).toBe(files);
        }
      }
    }
  });

  it('never exceeds the bandwidth cap or the per-stream cap', () => {
    for (const files of FILE_COUNTS) {
      for (const concurrency of [1, 4, 16, 200]) {
        const r = simulateRead(cfg({ files, concurrency, failureProb: 0.1, bandwidthMBps: 300 }));
        expect(r.perStreamMBps).toBeLessThanOrEqual(100);
        expect(r.peakMBps).toBeLessThanOrEqual(300 + 1e-9);
        expect(r.effectiveMBps).toBeLessThanOrEqual(r.ceilingMBps + 1e-9);
      }
    }
  });

  it('a stream handles one attempt at a time and nothing starts before LIST finishes', () => {
    const r = simulateRead(cfg({ files: 512, failureProb: 0.2 }));
    const last = new Map<number, number>();
    for (const e of r.events) {
      expect(e.t0).toBeGreaterThanOrEqual(r.listS - 1e-12);
      expect(e.t0).toBeGreaterThanOrEqual((last.get(e.stream) ?? 0) - 1e-9);
      expect(e.tData - e.t0).toBeCloseTo(0.05, 9);
      last.set(e.stream, e.t1);
    }
  });

  it('with no latency and no failures it reaches the ceiling exactly', () => {
    const r = simulateRead(cfg({ latencyMs: 0, failureProb: 0, files: 64, concurrency: 16 }));
    // 16 streams × min(100, 800/16 = 50) MB/s = 800 MB/s; 16 GB / 800 MB/s = 20 s.
    expect(r.perStreamMBps).toBe(50);
    expect(r.wallS).toBeCloseTo(20, 9);
    expect(r.effectiveMBps).toBeCloseTo(800, 6);
    expect(r.overheadShare).toBe(0);
  });

  it('one huge file cannot be read in parallel', () => {
    const r = simulateRead(cfg({ files: 1, failureProb: 0, latencyMs: 0 }));
    expect(r.streams).toBe(1);
    expect(r.effectiveMBps).toBeCloseTo(100, 6);
    expect(r.retryUnitBytes).toBe(16e9);
  });

  it('request-overhead share grows with file count and with latency', () => {
    const base = cfg({ failureProb: 0 });
    const shares = sweepFiles(base, [16, 64, 256, 1024, 4096]).map((p) => p.overheadShare);
    for (let i = 1; i < shares.length; i++) expect(shares[i]).toBeGreaterThan(shares[i - 1]);
    // 4096 files of 3.90625 MB at 50 MB/s: 78.125 ms transfer vs 50 ms latency per GET, plus 5 LIST requests.
    const small = simulateRead({ ...base, files: 4096 });
    expect(small.listRequests).toBe(5);
    expect(small.overheadShare).toBeCloseTo((0.25 + 4096 * 0.05) / (0.25 + 4096 * (0.05 + 0.078125)), 9);
    let prev = 0;
    for (const latencyMs of [0, 10, 50, 200]) {
      const r = simulateRead({ ...base, files: 1024, latencyMs });
      expect(r.wallS).toBeGreaterThan(prev);
      prev = r.wallS;
    }
  });

  it('LIST cost grows with file count', () => {
    expect(simulateRead(cfg({ files: 1000 })).listRequests).toBe(1);
    expect(simulateRead(cfg({ files: 1001 })).listRequests).toBe(2);
    expect(simulateRead(cfg({ files: 4096, listPageSize: 100 })).listS).toBeCloseTo(41 * 0.05, 9);
  });

  it('retry unit shrinks with file count while expected re-read volume does not', () => {
    const few = simulateRead(cfg({ files: 4 }));
    const many = simulateRead(cfg({ files: 4096 }));
    expect(few.retryUnitBytes).toBe(4e9);
    expect(many.retryUnitBytes).toBe(16e9 / 4096);
    expect(few.expectedRereadBytes).toBeCloseTo(many.expectedRereadBytes, 3);
    // With many small independent files the simulated re-read volume is close to its expectation.
    const r = simulateRead(cfg({ files: 4096, failureProb: 0.1 }));
    expect(r.rereadBytes / r.expectedRereadBytes).toBeGreaterThan(0.8);
    expect(r.rereadBytes / r.expectedRereadBytes).toBeLessThan(1.2);
    // A failed attempt never moves more than one file.
    for (const e of r.events) expect(e.bytes).toBeLessThanOrEqual(r.fileBytes);
  });

  it('more failures never make the same seed faster', () => {
    // Not a theorem for arbitrary seeds across probabilities, so compare against the failure-free run.
    const clean = simulateRead(cfg({ failureProb: 0, files: 256 }));
    for (const failureProb of [0.01, 0.1, 0.4]) expect(simulateRead(cfg({ failureProb, files: 256 })).wallS).toBeGreaterThanOrEqual(clean.wallS);
  });

  it('reproduces the worked example of chapter 01 (no failures)', () => {
    const at = (p: Partial<StorageConfig>) => simulateRead(cfg({ failureProb: 0, ...p }));
    const small = at({ files: 4096 });
    expect(small.wallS).toBeCloseTo(33.05, 6);
    expect(Math.round(small.effectiveMBps)).toBe(484);
    const mid = at({ files: 64 });
    expect(mid.wallS).toBeCloseTo(20.25, 6);
    expect(Math.round(mid.effectiveMBps)).toBe(790);
    expect(mid.overheadShare).toBeCloseTo(0.01, 3);
    const few = at({ files: 4 });
    expect(few.streams).toBe(4);
    expect(few.wallS).toBeCloseTo(40.1, 6);
    expect(few.ceilingMBps).toBe(400);
    // Doubling bandwidth with 4096 files: 694 MB/s, overhead share 56%.
    const wide = at({ files: 4096, bandwidthMBps: 1600 });
    expect(Math.round(wide.effectiveMBps)).toBe(694);
    expect(wide.overheadShare).toBeCloseTo(0.562, 3);
    // 1 ms latency makes small files harmless; concurrency beyond bandwidth adds nothing.
    expect(at({ files: 4096, latencyMs: 1 }).overheadShare).toBeCloseTo(0.0127, 3);
    const many = at({ files: 64, concurrency: 128, latencyMs: 0 });
    expect(many.perStreamMBps).toBe(12.5);
    expect(many.effectiveMBps).toBeCloseTo(800, 6);
    expect(simulateRead(cfg({})).expectedRereadBytes / 1e6).toBeCloseTo(163.27, 1);
  });

  it('clamps out-of-range input and bounds the event list', () => {
    const c = clampStorage({ totalGB: 1e9, files: 1e9, concurrency: -3, latencyMs: NaN, streamMBps: 0, bandwidthMBps: 1e9, failureProb: 2, listPageSize: 0, seed: 1.5 });
    expect(c.files).toBe(4096);
    expect(c.concurrency).toBe(1);
    expect(c.failureProb).toBe(0.5);
    const r = simulateRead({ ...DEFAULT_STORAGE, files: 1e9, failureProb: 2 });
    expect(r.events.length).toBeLessThanOrEqual(MAX_EVENTS);
    expect(r.eventsTruncated).toBe(true);
    expect(Number.isFinite(r.wallS)).toBe(true);
  });
});

/** Fixture facts that Lab A panels and chapters 01–02 quote; the engine itself is covered in spine.test.ts. */
describe('curation facts quoted by Lab A', () => {
  const r = curate();
  const rec = (id: string) => r.records.find((x) => x.doc.doc_id === id)!;
  const pair = (a: string, b: string) => r.pairs.find((p) => p.a === a && p.b === b)!;

  it('default release keeps 27 of 40 and counts agree with the manifest', () => {
    expect(r.manifest.doc_count).toBe(27);
    expect(r.manifest.by_domain).toEqual({ web: 13, code: 7, math: 7 });
    expect(Object.values(r.manifest.dropped).reduce((a, b) => a + b, 0)).toBe(40 - 27);
    expect(r.manifest.shards.flatMap((s) => s.doc_ids)).toEqual(r.kept.map((k) => k.doc.doc_id));
    for (let i = 1; i < r.counts.length; i++) expect(r.counts[i].in).toBe(r.counts[i - 1].out);
  });

  it('near-dup, template, code and contamination examples', () => {
    expect(rec('doc_003').collidesWith).toBe('doc_001');
    expect(pair('doc_001', 'doc_003').jaccard).toBeCloseTo(18 / 23, 12);
    expect(rec('doc_011').reason).toBe('near_duplicate');
    expect(pair('doc_010', 'doc_011').jaccard).toBeCloseTo(0.76, 12);
    expect(rec('doc_012').kept).toBe(true);
    expect(pair('doc_010', 'doc_012').jaccard).toBeCloseTo(18 / 26, 12);
    expect(rec('doc_021').kept && rec('doc_022').kept).toBe(true);
    expect(pair('doc_021', 'doc_022').jaccard).toBeCloseTo(16 / 28, 12);
    expect(rec('doc_019').reason).toBe('eval_contamination');
    expect(rec('doc_038').reason).toBe('eval_contamination');
  });

  it('MinHash estimate differs from exact Jaccard', () => {
    const p = pair('doc_001', 'doc_003');
    expect(p.estimate).toBeCloseTo(30 / 32, 12);
    expect(p.estimate).not.toBeCloseTo(p.jaccard, 2);
  });

  it('a config change gives a new release_id; stricter filters shift the domain mix', () => {
    const strict = curate({ ...DEFAULT_CURATION, maxSymbolRatio: 0.1 });
    expect(strict.manifest.release_id).not.toBe(r.manifest.release_id);
    expect(strict.manifest.by_domain).toEqual({ web: 13, code: 1, math: 6 });
    const longOnly = curate({ ...DEFAULT_CURATION, minWords: 20 });
    expect(longOnly.manifest.by_domain.code).toBe(0);
    expect(longOnly.manifest.by_language).toEqual({ en: 11, zh: 3 });
    const loose = curate({ ...DEFAULT_CURATION, nearThreshold: 0.5, nearMethod: 'all_pairs' });
    expect(loose.records.filter((x) => x.reason === 'near_duplicate').map((x) => x.doc.doc_id)).toEqual(['doc_003', 'doc_011', 'doc_012', 'doc_022', 'doc_032']);
  });
});
