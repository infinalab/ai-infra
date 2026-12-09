import { describe, expect, it } from 'vitest';
import { mix, type MixConfig, type MixDoc } from '@/engine/mix';
import { defaultRun } from '@/engine/run';
import { attentionMask, checkConservation, decode, encode, EOS, IGNORE, PAD, pack, pieceOf, TOKENIZER_VERSION, VOCAB_SIZE, type PackConfig, type PackInput } from '@/engine/tokens';
import { chapter } from '@/content/chapters/c03';
import { panels } from '@/labs/b/panels';

const run = defaultRun();
const textOf = (id: string) => run.curation.kept.find((r) => r.doc.doc_id === id)!.text;
const first = (n: number): PackInput[] => [...run.tokenized.values()].slice(0, n).map((d, i) => ({ occurrence_id: `occ_${i}`, doc_id: d.doc_id, ids: d.tokens.map((x) => x.id) }));
const base: PackConfig = { seqLen: 64, policy: 'pad', overflow: 'split', dropLast: false, maskBoundaryTarget: false };

describe('teaching tokenizer', () => {
  it('has a content-addressed version and reserved ids', () => {
    expect(TOKENIZER_VERSION).toMatch(/^teach-tok-v1-[0-9a-f]{8}$/);
    expect([pieceOf(PAD), pieceOf(EOS)]).toEqual(['<pad>', '<eos>']);
    expect(VOCAB_SIZE).toBeGreaterThan(259);
  });
  it('every kept document round-trips, uses no byte fallback, and its spans tile the text in order', () => {
    for (const r of run.curation.kept) {
      const toks = encode(r.text);
      expect(toks).toEqual(run.tokenized.get(r.doc.doc_id)!.tokens);
      expect(decode(toks.map((t) => t.id))).toBe(r.text);
      expect(toks.some((t) => t.piece.startsWith('<0x'))).toBe(false);
      toks.forEach((t, i) => {
        expect(t.end).toBeGreaterThan(t.start);
        if (i > 0) expect(t.start).toBeGreaterThanOrEqual(toks[i - 1].end);
        expect(pieceOf(t.id)).toBe(t.piece);
      });
      expect(toks[toks.length - 1].end).toBe(r.text.length);
    }
  });
  it('characters, bytes, words and tokens are four different counts (chapter numbers)', () => {
    const count = (s: string) => [[...s].length, new TextEncoder().encode(s).length, s.trim().split(/\s+/).length, encode(s).length];
    expect(count(textOf('doc_001'))).toEqual([110, 110, 19, 29]);
    expect(count(textOf('doc_013'))).toEqual([32, 92, 1, 32]);
    const free = 'Zürich ☃ 你好, tokenizer v2!';
    expect(count(free)).toEqual([26, 33, 5, 29]);
    expect(encode(free).filter((t) => t.piece.startsWith('<0x')).length).toBe(23);
    expect(decode(encode(free).map((t) => t.id))).toBe(free);
  });
  it('byte-fallback tokens of one piece share its span and spell its UTF-8 bytes', () => {
    const toks = encode('☃');
    expect(toks.map((t) => t.piece)).toEqual(['<0xe2>', '<0x98>', '<0x83>']);
    expect(new Set(toks.map((t) => `${t.start}-${t.end}`)).size).toBe(1);
  });
});

describe('training view of one window', () => {
  const ids = run.tokenized.get('doc_001')!.tokens.map((t) => t.id);
  const view = (start: number, seqLen = 12) => pack([{ occurrence_id: 'o', doc_id: 'doc_001', ids: ids.slice(start) }], { ...base, seqLen, overflow: 'truncate' });
  it('labels are the inputs shifted by one; the cut-off last slot has no target', () => {
    const p = view(0);
    const s = p.sequences[0];
    expect(s.input_ids.slice(0, 6)).toEqual([297, 637, 620, 608, 318, 549]);
    expect(s.labels.slice(0, 11)).toEqual(s.input_ids.slice(1));
    expect(s.labels[11]).toBe(IGNORE);
    expect(p.stats).toMatchObject({ lossTargets: 11, eosInserted: 0, padSlots: 0, truncatedTokens: 17 });
    expect(s.position_ids).toEqual(Array.from({ length: 12 }, (_, i) => i));
    const m = attentionMask(s, 'pad');
    expect(m.flat().filter(Boolean).length).toBe(78);
    m.forEach((row, i) => row.forEach((on, j) => expect(on).toBe(j <= i)));
  });
  it('a window reaching the end gets EOS then padding; padding neither attends, is attended to, nor has a label', () => {
    const p = view(24);
    const s = p.sequences[0];
    expect(s.slots.map((x) => x.kind)).toEqual([...Array(5).fill('tok'), 'eos', ...Array(6).fill('pad')]);
    expect(s.labels[4]).toBe(EOS);
    expect(s.labels.slice(5)).toEqual(Array(7).fill(IGNORE));
    expect(p.stats.lossTargets).toBe(5);
    const m = attentionMask(s, 'pad');
    for (let i = 0; i < 12; i++) for (let j = 6; j < 12; j++) expect(m[i][j] || m[j][i]).toBe(false);
  });
});

describe('packing: worked example of chapter 03 (6 documents, S = 64)', () => {
  const docs = first(6);
  const stats = (c: Partial<PackConfig>) => pack(docs, { ...base, ...c }).stats;
  it('matches the table', () => {
    expect(docs.map((d) => d.ids.length)).toEqual([29, 27, 30, 29, 24, 33]);
    expect(stats({ policy: 'pad' })).toMatchObject({ sequences: 6, slots: 384, padSlots: 206, lossTargets: 172, crossDocTargets: 0, untargetedSlots: 6 });
    expect(stats({ policy: 'concat' })).toMatchObject({ sequences: 3, slots: 192, padSlots: 14, lossTargets: 175, crossDocTargets: 5, untargetedSlots: 3 });
    expect(stats({ policy: 'concat', maskBoundaryTarget: true })).toMatchObject({ padSlots: 14, lossTargets: 170, crossDocTargets: 0, untargetedSlots: 8 });
    expect(stats({ policy: 'pack_isolated' })).toMatchObject({ sequences: 3, slots: 192, padSlots: 14, lossTargets: 172, crossDocTargets: 0, untargetedSlots: 6 });
  });
  it('the loss mask does not change attention: ignoring boundary targets leaves the concat mask identical', () => {
    const a = pack(docs, { ...base, policy: 'concat' });
    const b = pack(docs, { ...base, policy: 'concat', maskBoundaryTarget: true });
    expect(b.sequences.map((s) => attentionMask(s, 'concat'))).toEqual(a.sequences.map((s) => attentionMask(s, 'concat')));
    expect(b.sequences.map((s) => s.input_ids)).toEqual(a.sequences.map((s) => s.input_ids));
    expect(b.sequences.map((s) => s.labels)).not.toEqual(a.sequences.map((s) => s.labels));
  });
  it('EOS is present at every concat boundary and the next document still attends across it', () => {
    const p = pack(docs, { ...base, policy: 'concat' });
    let boundaries = 0;
    for (const s of p.sequences) {
      const m = attentionMask(s, 'concat');
      s.slots.forEach((sl, i) => {
        const n = s.slots[i + 1];
        if (sl.kind === 'eos' && n && n.kind !== 'pad') {
          boundaries++;
          expect(m[i + 1][i]).toBe(true);
          expect(m[i + 1][0]).toBe(true);
          expect(s.labels[i]).toBe(n.id);
        }
      });
    }
    expect(boundaries).toBe(5);
  });
  it('isolated packing is block-diagonal, restarts positions, and gives each document the targets it has alone', () => {
    const iso = pack(docs, { ...base, policy: 'pack_isolated' });
    const targetsOf = (p: typeof iso) => {
      const out = new Map<string, number[]>();
      for (const s of p.sequences) s.slots.forEach((sl, i) => sl.occurrence_id && out.set(sl.occurrence_id, [...(out.get(sl.occurrence_id) ?? []), s.labels[i]]));
      return out;
    };
    expect(targetsOf(iso)).toEqual(targetsOf(pack(docs, { ...base, policy: 'pad' })));
    for (const s of iso.sequences) {
      const m = attentionMask(s, 'pack_isolated');
      s.slots.forEach((sl, i) => {
        if (sl.kind === 'pad') return;
        expect(s.position_ids[i]).toBe(sl.docPos);
        const segStart = s.slots.findIndex((x) => x.segment === sl.segment);
        expect(m[i].filter(Boolean).length).toBe(i - segStart + 1);
      });
      expect(new Set(s.slots.filter((x) => x.kind !== 'pad').map((x) => x.segment)).size).toBeGreaterThan(1);
    }
  });
  it('conservation holds for every policy, overflow rule and sequence length, and every label is a shifted input', () => {
    for (const policy of ['pad', 'concat', 'pack_isolated'] as const)
      for (const overflow of ['truncate', 'split'] as const)
        for (const dropLast of [false, true])
          for (const seqLen of [16, 20, 31, 48, 64, 96]) {
            const p = pack(first(8), { seqLen, policy, overflow, dropLast, maskBoundaryTarget: false });
            expect(checkConservation(p)).toEqual([]);
            for (const s of p.sequences) s.labels.forEach((lab, i) => lab !== IGNORE && expect(lab).toBe(s.input_ids[i + 1]));
            if (policy !== 'concat' && overflow === 'split') expect(p.stats.truncatedTokens).toBe(0);
          }
  });
  it('default run: slots, special tokens, padding and loss targets reconcile', () => {
    expect(run.packed.stats).toMatchObject({ sequences: 41, slots: 2624, sourceTokens: 2193, eosInserted: 66, padSlots: 365, lossTargets: 2191, crossDocTargets: 0 });
    expect(checkConservation(run.packed)).toEqual([]);
  });
});

describe('mixing: document unit versus token unit', () => {
  const docs: MixDoc[] = [...run.tokenized.values()].map((d) => ({ doc_id: d.doc_id, domain: d.domain, tokens: d.tokens.length }));
  const cfg = (c: Partial<MixConfig>): MixConfig => ({ weights: { web: 5, code: 3, math: 2 }, unit: 'token', budgetTokens: 2200, allowRepeat: true, seed: 11, ...c });
  const byDoc = mix(docs, cfg({ unit: 'document' }));
  const byTok = mix(docs, cfg({}));
  const r1 = (x: number) => Math.round(x * 1000) / 10;
  it('corpus numbers used by the chapter', () => {
    expect([byTok.byDomain.web, byTok.byDomain.code, byTok.byDomain.math].map((d) => [d.availableDocs, d.availableTokens])).toEqual([[13, 383], [7, 290], [7, 243]]);
  });
  it('the same weights realise different token mixtures', () => {
    expect([byDoc.totalDraws, byDoc.totalTokens, byTok.totalDraws, byTok.totalTokens]).toEqual([63, 2169, 66, 2193]);
    expect((['web', 'code', 'math'] as const).map((d) => r1(byDoc.byDomain[d].tokenShare))).toEqual([42.4, 36.9, 20.7]);
    expect((['web', 'code', 'math'] as const).map((d) => r1(byDoc.byDomain[d].docShare))).toEqual([49.2, 30.2, 20.6]);
    expect((['web', 'code', 'math'] as const).map((d) => r1(byTok.byDomain[d].tokenShare))).toEqual([49.5, 30, 20.5]);
    expect((['web', 'code', 'math'] as const).map((d) => r1(byTok.byDomain[d].docShare))).toEqual([56.1, 24.2, 19.7]);
  });
  it('document sampling follows the length-weighted formula w·l / Σ w·l within two points', () => {
    const w = { web: 0.5, code: 0.3, math: 0.2 };
    const len = (d: 'web' | 'code' | 'math') => byDoc.byDomain[d].availableTokens / byDoc.byDomain[d].availableDocs;
    const z = w.web * len('web') + w.code * len('code') + w.math * len('math');
    for (const d of ['web', 'code', 'math'] as const) expect(Math.abs(byDoc.byDomain[d].tokenShare - (w[d] * len(d)) / z)).toBeLessThan(0.02);
  });
  it('repeats are intended exposures: unique occurrence ids, one doc_id per pass at most once, passes match ceil(w·T/N)', () => {
    for (const r of [byDoc, byTok]) {
      expect(new Set(r.occurrences.map((o) => o.occurrence_id)).size).toBe(r.totalDraws);
      expect(new Set(r.occurrences.map((o) => `${o.doc_id}@${o.pass}`)).size).toBe(r.totalDraws);
      expect(r.totalTokens).toBe(r.occurrences.reduce((s, o) => s + o.tokens, 0));
      expect(r.totalTokens).toBeLessThanOrEqual(2200);
      for (const d of ['web', 'code', 'math'] as const) {
        const m = r.byDomain[d];
        expect(m.draws).toBe(m.uniqueDocs + m.repeats);
        expect(m.repeats).toBe(r.occurrences.filter((o) => o.domain === d && o.pass > 0).length);
      }
    }
    expect((['web', 'code', 'math'] as const).map((d) => byTok.byDomain[d].passes)).toEqual([3, 3, 2]);
    expect((['web', 'code', 'math'] as const).map((d) => Math.ceil((byTok.byDomain[d].targetShare * 2200) / byTok.byDomain[d].availableTokens))).toEqual([3, 3, 2]);
    expect(byTok.totalDraws - 27).toBe(39);
    expect(byTok.occurrences.filter((o) => o.doc_id === 'doc_021').map((o) => [o.occurrence_id, o.pass])).toEqual([['occ_0013', 0], ['occ_0035', 1]]);
  });
  it('without repeats no doc_id appears twice, domains are exhausted and the weights stop acting', () => {
    for (const weights of [{ web: 5, code: 3, math: 2 }, { web: 2, code: 6, math: 2 }]) {
      const r = mix(docs, cfg({ allowRepeat: false, weights }));
      expect(new Set(r.occurrences.map((o) => o.doc_id)).size).toBe(r.totalDraws);
      expect([r.totalDraws, r.totalTokens]).toEqual([27, 916]);
      expect((['web', 'code', 'math'] as const).map((d) => r.byDomain[d].exhausted)).toEqual([true, true, true]);
      expect((['web', 'code', 'math'] as const).map((d) => r1(r.byDomain[d].tokenShare))).toEqual([41.8, 31.7, 26.5]);
    }
  });
  it('oversampling a small domain costs passes (code at 60% of tokens)', () => {
    const r = mix(docs, cfg({ weights: { web: 2, code: 6, math: 2 } }));
    expect(r.byDomain.code).toMatchObject({ passes: 5, repeats: 24, uniqueDocs: 7 });
    expect(r.byDomain.web.repeats).toBe(2);
    expect(r1(r.byDomain.code.tokenShare)).toBe(59.6);
  });
  it('is reproducible per seed, a zero weight draws nothing, and the largest panel budget stays far below the draw cap', () => {
    expect(mix(docs, cfg({})).occurrences).toEqual(byTok.occurrences);
    expect(mix(docs, cfg({ seed: 12 })).occurrences.map((o) => o.doc_id)).not.toEqual(byTok.occurrences.map((o) => o.doc_id));
    const z = mix(docs, cfg({ weights: { web: 1, code: 0, math: 1 } }));
    expect(z.byDomain.code.draws).toBe(0);
    expect(mix(docs, cfg({ weights: { web: 0, code: 0, math: 0 } })).totalDraws).toBe(0);
    expect(mix(docs, cfg({ budgetTokens: 6000 })).totalDraws).toBeLessThan(400);
  });
});

describe('chapter 03 wiring', () => {
  it('embeds registered Lab B panels and has exactly one correct prediction', () => {
    const ids = new Set(panels.map((p) => p.id));
    expect(chapter.panels.map((p) => p.id)).toEqual(['b.tokens', 'b.packing', 'b.mixing']);
    for (const p of chapter.panels) expect(ids.has(p.id)).toBe(true);
    expect(chapter.predict.options.filter((o) => o.correct).length).toBe(1);
    expect(new Set(panels.map((p) => p.slug)).size).toBe(panels.length);
  });
});
