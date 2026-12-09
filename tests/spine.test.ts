import { describe, expect, it } from 'vitest';
import { curate, DEFAULT_CURATION, estimateJaccard, jaccard, lshCandidateProbability, makeHashFns, minhash, shingles } from '@/engine/corpus';
import { batchMath, mix, shard } from '@/engine/mix';
import { buildRun, DEFAULT_RUN, traceDoc } from '@/engine/run';
import { attentionMask, checkConservation, decode, encode, EOS, IGNORE, pack, type PackConfig, type PackInput } from '@/engine/tokens';
import { defaults, encodeCfg, numF, enumF, boolF, parseCfg } from '@/app/labconfig';

describe('curation', () => {
  const r = curate();
  it('is deterministic', () => {
    expect(curate().manifest).toEqual(r.manifest);
  });
  it('counts, manifest and records agree', () => {
    expect(r.kept.length).toBe(r.manifest.doc_count);
    expect(Object.values(r.manifest.by_domain).reduce((a, b) => a + b, 0)).toBe(r.kept.length);
    expect(Object.values(r.manifest.dropped).reduce((a, b) => a + b, 0)).toBe(r.records.length - r.kept.length);
    for (let i = 1; i < r.counts.length; i++) expect(r.counts[i].in).toBe(r.counts[i - 1].out);
    expect(r.manifest.shards.flatMap((s) => s.doc_ids)).toEqual(r.kept.map((k) => k.doc.doc_id));
  });
  it('drops each planted case for the right reason', () => {
    const reason = (id: string) => r.records.find((x) => x.doc.doc_id === id)!.reason;
    expect(reason('doc_005')).toBe('exact_duplicate');
    expect(reason('doc_029')).toBe('exact_duplicate');
    expect(reason('doc_003')).toBe('near_duplicate');
    expect(reason('doc_011')).toBe('near_duplicate');
    expect(reason('doc_022')).toBeUndefined();
    expect(reason('doc_007')).toBe('too_short');
    expect(reason('doc_008')).toBe('symbol_ratio');
    expect(reason('doc_018')).toBe('licence_restricted');
    expect(reason('doc_019')).toBe('eval_contamination');
    expect(reason('doc_038')).toBe('eval_contamination');
    expect(reason('doc_025')).toBe('repeated_lines');
    expect(r.records.find((x) => x.doc.doc_id === 'doc_009')!.text).toContain('<EMAIL>');
  });
  it('a different configuration gives a different release id', () => {
    expect(curate({ ...DEFAULT_CURATION, nearThreshold: 0.5 }).manifest.release_id).not.toBe(r.manifest.release_id);
  });
  it('MinHash estimates Jaccard and LSH follows the S-curve', () => {
    const a = shingles('the river port opened in spring and the town built a market', 2);
    const b = shingles('the river port opened in spring and the town built a new market', 2);
    const fns = makeHashFns(512, 3);
    expect(Math.abs(estimateJaccard(minhash(a, fns), minhash(b, fns)) - jaccard(a, b))).toBeLessThan(0.08);
    expect(lshCandidateProbability(0.9, 16, 2)).toBeGreaterThan(0.99);
    expect(lshCandidateProbability(0.1, 16, 2)).toBeLessThan(0.16);
  });
  it('all-pairs search misses nothing', () => {
    expect(curate({ ...DEFAULT_CURATION, nearMethod: 'all_pairs' }).missedPairs).toEqual([]);
  });
});

describe('tokenizer and packing', () => {
  it('round-trips fixture text and falls back to bytes for unknown pieces', () => {
    const text = 'def mean(values):\n    total = 0';
    expect(decode(encode(text).map((t) => t.id))).toBe(text);
    const odd = encode('Zürich ☃');
    expect(odd.some((t) => t.piece.startsWith('<0x'))).toBe(true);
    expect(decode(odd.map((t) => t.id))).toBe('Zürich ☃');
  });
  const docs: PackInput[] = [5, 9, 3, 14, 7, 2].map((n, i) => ({ occurrence_id: `o${i}`, doc_id: `d${i}`, ids: Array.from({ length: n }, (_, k) => 300 + i * 20 + k) }));
  const base: PackConfig = { seqLen: 12, policy: 'pad', overflow: 'split', dropLast: false, maskBoundaryTarget: false };
  for (const policy of ['pad', 'concat', 'pack_isolated'] as const) {
    for (const overflow of ['truncate', 'split'] as const) {
      it(`conserves tokens: ${policy}/${overflow}`, () => {
        const p = pack(docs, { ...base, policy, overflow });
        expect(checkConservation(p)).toEqual([]);
        for (const s of p.sequences) expect(s.slots.length).toBe(12);
      });
    }
  }
  it('isolated packing has no cross-document attention or targets', () => {
    const p = pack(docs, { ...base, policy: 'pack_isolated' });
    expect(p.stats.crossDocTargets).toBe(0);
    for (const s of p.sequences) {
      const m = attentionMask(s, 'pack_isolated');
      m.forEach((row, i) => row.forEach((on, j) => on && expect(s.slots[i].occurrence_id).toBe(s.slots[j].occurrence_id)));
      s.labels.forEach((lab, i) => lab !== IGNORE && expect(s.slots[i + 1].occurrence_id).toBe(s.slots[i].occurrence_id));
    }
  });
  it('concatenation attends across documents unless told otherwise, and EOS alone does not isolate', () => {
    const p = pack(docs, { ...base, policy: 'concat' });
    expect(p.stats.crossDocTargets).toBeGreaterThan(0);
    const s = p.sequences[0];
    const eosAt = s.slots.findIndex((x) => x.kind === 'eos');
    expect(s.input_ids[eosAt]).toBe(EOS);
    expect(attentionMask(s, 'concat')[eosAt + 1][0]).toBe(true);
    expect(pack(docs, { ...base, policy: 'concat', maskBoundaryTarget: true }).stats.crossDocTargets).toBe(0);
  });
  it('less padding does not mean more loss targets per source token', () => {
    const pad = pack(docs, { ...base, policy: 'pad' });
    const iso = pack(docs, { ...base, policy: 'pack_isolated' });
    expect(iso.stats.padFraction).toBeLessThan(pad.stats.padFraction);
    expect(iso.stats.lossTargets).toBe(pad.stats.lossTargets);
  });
});

describe('mixing and sharding', () => {
  const docs = [
    ...Array.from({ length: 6 }, (_, i) => ({ doc_id: `w${i}`, domain: 'web' as const, tokens: 40 })),
    ...Array.from({ length: 6 }, (_, i) => ({ doc_id: `c${i}`, domain: 'code' as const, tokens: 10 })),
    ...Array.from({ length: 6 }, (_, i) => ({ doc_id: `m${i}`, domain: 'math' as const, tokens: 20 })),
  ];
  const cfg = { weights: { web: 1, code: 1, math: 1 }, budgetTokens: 600, allowRepeat: true, seed: 5 };
  it('document weights and token weights realise different mixtures', () => {
    const byDoc = mix(docs, { ...cfg, unit: 'document' });
    const byTok = mix(docs, { ...cfg, unit: 'token' });
    expect(byDoc.byDomain.web.tokenShare).toBeGreaterThan(0.5);
    expect(Math.abs(byTok.byDomain.web.tokenShare - 1 / 3)).toBeLessThan(0.06);
    expect(byTok.byDomain.code.repeats).toBeGreaterThan(0);
    expect(new Set(byTok.occurrences.map((o) => o.occurrence_id)).size).toBe(byTok.occurrences.length);
    expect(byTok.totalTokens).toBeLessThanOrEqual(600);
  });
  it('without repeats an exhausted domain stops instead of repeating', () => {
    const r = mix(docs, { ...cfg, unit: 'token', allowRepeat: false });
    expect(r.byDomain.code.repeats).toBe(0);
    expect(r.byDomain.code.exhausted).toBe(true);
  });
  it('is reproducible for a seed', () => {
    expect(mix(docs, { ...cfg, unit: 'token' }).occurrences).toEqual(mix(docs, { ...cfg, unit: 'token' }).occurrences);
  });
  const sc = { n: 22, dp: 4, seed: 1, epoch: 0, shuffle: true, tail: 'drop', rankMode: 'strided', workersPerRank: 2, workerMode: 'sharded' } as const;
  it('strided shards are disjoint and cover the epoch up to the declared tail policy', () => {
    const d = shard(sc);
    expect(d.unintendedDuplicates).toBe(0);
    expect(d.distinctItems + d.droppedItems.length).toBe(22);
    expect(new Set(d.perRank.map((r) => r.length)).size).toBe(1);
    const p = shard({ ...sc, tail: 'pad' });
    expect(p.unintendedDuplicates).toBe(0);
    expect(p.paddedRepeats).toBe(2);
    expect(p.distinctItems).toBe(22);
    const u = shard({ ...sc, tail: 'uneven' });
    expect(u.totalConsumed).toBe(22);
  });
  it('unsharded ranks and replicated workers duplicate samples', () => {
    expect(shard({ ...sc, rankMode: 'unsharded' }).unintendedDuplicates).toBe(22 * 3);
    expect(shard({ ...sc, n: 24, workerMode: 'replicated' }).unintendedDuplicates).toBe(24);
  });
  it('global batch counts DP replicas only', () => {
    const b = batchMath({ dp: 8, tp: 4, pp: 2, microBatch: 2, accumulation: 8, seqLen: 2048 });
    expect(b).toMatchObject({ worldSize: 64, globalBatchSequences: 128, tokenSlotsPerOptimizerStep: 262144 });
    expect(batchMath({ dp: 8, tp: 8, pp: 2, microBatch: 2, accumulation: 8, seqLen: 2048 }).globalBatchSequences).toBe(128);
  });
});

describe('Atlas run and trace', () => {
  const run = buildRun();
  it('is deterministic and conserves tokens', () => {
    expect(buildRun().run_id).toBe(run.run_id);
    expect(checkConservation(run.packed)).toEqual([]);
    expect(run.totalSteps).toBeGreaterThanOrEqual(9);
  });
  it('excluded documents never reach training', () => {
    const keptIds = new Set(run.curation.kept.map((k) => k.doc.doc_id));
    for (const s of run.packed.sequences) for (const sl of s.slots) if (sl.doc_id) expect(keptIds.has(sl.doc_id)).toBe(true);
    const t = traceDoc(run, 'doc_005');
    expect(t.inRelease).toBe(false);
    expect(t.placements).toEqual([]);
  });
  it('an incomplete checkpoint is not used to resume, and lost steps are replayed on the same data', () => {
    const bad = run.checkpoints.find((c) => c.status === 'incomplete')!;
    expect(bad.step).toBe(DEFAULT_RUN.failure!.atStep);
    expect(run.resumedFromStep).toBe(6);
    const a1 = run.executions.find((e) => e.step === 7 && e.attempt === 1)!;
    const a2 = run.executions.find((e) => e.step === 7 && e.attempt === 2)!;
    expect(a1.lost).toBe(true);
    expect(a2.microBatches).toEqual(a1.microBatches);
  });
  it('no replica consumes a sequence twice within an attempt', () => {
    const seen = new Set<string>();
    for (const e of run.executions.filter((x) => !x.lost)) for (const mb of e.microBatches) for (const s of mb.seq_ids) {
      expect(seen.has(s)).toBe(false);
      seen.add(s);
    }
  });
  it('traces a kept document to sequences, steps and a checkpoint', () => {
    const t = traceDoc(run, 'doc_017');
    expect(t.inRelease).toBe(true);
    expect(t.placements.length).toBeGreaterThan(0);
    expect(t.consumptions.length + t.unconsumed.length).toBeGreaterThan(0);
    for (const c of t.consumptions) if (c.lost) expect(c.firstCheckpoint).toBeNull();
  });
});

describe('lab configuration', () => {
  const schema = { n: numF(1, 64, 8, true), mode: enumF(['a', 'b'] as const, 'a'), on: boolF(false) };
  it('rejects out-of-range and malformed values', () => {
    const q = new URLSearchParams('n=9999&mode=zzz&on=1&extra=1');
    expect(parseCfg(schema, (k) => q.get(k))).toEqual({ n: 8, mode: 'a', on: true });
    expect(parseCfg(schema, () => '<script>')).toEqual(defaults(schema));
  });
  it('round-trips through a share link', () => {
    const q = new URLSearchParams(encodeCfg('x', 1, { n: 12, mode: 'b', on: true }));
    expect(parseCfg(schema, (k) => q.get(k))).toEqual({ n: 12, mode: 'b', on: true });
  });
});

describe('tokenizer marker characters', () => {
  it('round-trips literal marker characters through byte fallback', async () => {
    const { encode, decode, isByteToken } = await import('../src/engine/tokens');
    for (const text of ['a⇥b', 'a▁b', 'a⏎b', 'x ⇥ y', '⇥3']) {
      const toks = encode(text);
      expect(decode(toks.map((t) => t.id))).toBe(text);
      expect(toks.some((t) => isByteToken(t.id))).toBe(true);
    }
  });
});
