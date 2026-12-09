/**
 * Corpus curation: extraction, normalisation, filtering, exact and near deduplication,
 * evaluation-contamination check and an immutable release manifest.
 *
 * Model scope: a few dozen readable documents, heuristics simple enough to audit by hand.
 * It shows what each step keeps or drops and why. It does not predict model quality.
 */
import { EVAL_ITEMS, RAW_DOCS, type Domain, type EvalItem, type RawDoc } from '@/fixtures/corpus';
import { Rng, seedFrom } from './rng';

export type Stage = 'ingest' | 'extract' | 'normalize' | 'licence' | 'pii' | 'language' | 'quality' | 'exact_dedup' | 'near_dedup' | 'contamination' | 'release';
export const STAGES: Stage[] = ['ingest', 'extract', 'normalize', 'licence', 'pii', 'language', 'quality', 'exact_dedup', 'near_dedup', 'contamination', 'release'];

export type DropReason = 'licence_restricted' | 'language_not_allowed' | 'too_short' | 'symbol_ratio' | 'repeated_lines' | 'exact_duplicate' | 'near_duplicate' | 'eval_contamination';

export interface HistoryStep {
  stage: Stage;
  action: 'kept' | 'modified' | 'dropped';
  reason?: DropReason;
  /** Machine-readable detail: what changed, which document it duplicates, the measured value. */
  detail?: string;
}

export interface DocRecord {
  doc: RawDoc;
  /** Text after extraction, normalisation and redaction: what a kept document contributes to training. */
  text: string;
  /** Teaching hash (FNV-1a, 32 bit) of the dedup key. Not a cryptographic checksum. */
  content_hash: string;
  history: HistoryStep[];
  kept: boolean;
  droppedAt?: Stage;
  reason?: DropReason;
  /** For duplicates and contamination: the document or evaluation item this one collides with. */
  collidesWith?: string;
  words: number;
  symbolRatio: number;
}

export interface CurationConfig {
  allowedLanguages: RawDoc['language'][];
  /** Minimum number of word units (words, or CJK characters). */
  minWords: number;
  /** Maximum share of characters that are neither letters, digits, CJK nor whitespace. */
  maxSymbolRatio: number;
  dropRestricted: boolean;
  /** Word n-gram size used for shingles. */
  shingleK: number;
  /** Jaccard similarity at or above which two documents are near duplicates. */
  nearThreshold: number;
  /** How near-duplicate candidates are found. */
  nearMethod: 'all_pairs' | 'minhash_lsh';
  /** MinHash: bands × rows hash functions. */
  bands: number;
  rows: number;
  /** Jaccard similarity to a held-out evaluation item at or above which a training document is removed. */
  contaminationThreshold: number;
  seed: number;
}

export const DEFAULT_CURATION: CurationConfig = {
  allowedLanguages: ['en', 'zh', 'es', 'de'],
  minWords: 5,
  maxSymbolRatio: 0.3,
  dropRestricted: true,
  shingleK: 3,
  nearThreshold: 0.7,
  nearMethod: 'minhash_lsh',
  bands: 16,
  rows: 2,
  contaminationThreshold: 0.8,
  seed: 7,
};

/* ---------- text primitives ---------- */

export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
export const hex8 = (n: number) => n.toString(16).padStart(8, '0');

const CJK = /[㐀-鿿]/;

/** Remove markup tags and decode nothing else: the fixture only uses simple paired tags. */
export function extract(raw: string): string {
  return raw.replace(/<\/?[a-z][^>]*>/gi, ' ');
}

/** Unicode NFKC, unified line endings, collapsed spaces inside a line, trimmed line ends. Case, line structure and leading indentation are kept (indentation is syntax in code). */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => {
      const indent = /^[ \t]*/.exec(l)![0].replace(/\t/g, '    ');
      return indent + l.slice(/^[ \t]*/.exec(l)![0].length).replace(/[ \t]+/g, ' ').trimEnd();
    })
    .join('\n')
    .trim();
}

/** Key used for exact dedup: lower-cased, all whitespace runs collapsed. Formatting-only differences collide on purpose. */
export const dedupKey = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Synthetic contact strings are replaced by a placeholder; the action is recorded on the document. */
export function redact(text: string): { text: string; count: number } {
  let count = 0;
  const out = text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, () => {
    count++;
    return '<EMAIL>';
  });
  return { text: out, count };
}

/** Word units: runs of letters or digits, single CJK characters, and single other symbols. Lower-cased. */
export function wordUnits(text: string): string[] {
  return (text.toLowerCase().match(/[a-zÀ-ɏ]+|\d+|[㐀-鿿]|[^\s\w]/g) ?? []) as string[];
}

/** Words for the length filter: letter or digit runs and CJK characters; punctuation does not count. */
export const countWords = (text: string) => wordUnits(text).filter((u) => /[\p{L}\p{N}]/u.test(u)).length;

export function symbolRatio(text: string): number {
  const chars = [...text].filter((c) => !/\s/.test(c));
  if (chars.length === 0) return 1;
  const sym = chars.filter((c) => !/[\p{L}\p{N}]/u.test(c) && !CJK.test(c)).length;
  return sym / chars.length;
}

/** Share of non-empty lines that repeat an earlier line of the same document. */
export function repeatedLineRatio(text: string): number {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return 0;
  const seen = new Set<string>();
  let rep = 0;
  for (const l of lines) {
    if (seen.has(l)) rep++;
    seen.add(l);
  }
  return rep / lines.length;
}

/* ---------- shingles, Jaccard, MinHash, LSH ---------- */

/** Set of word k-grams. A document shorter than k units yields one shingle holding all of it. */
export function shingles(text: string, k: number): Set<string> {
  const w = wordUnits(text);
  const out = new Set<string>();
  if (w.length === 0) return out;
  if (w.length < k) {
    out.add(w.join(' '));
    return out;
  }
  for (let i = 0; i + k <= w.length; i++) out.add(w.slice(i, i + k).join(' '));
  return out;
}

/** Exact Jaccard similarity |A ∩ B| / |A ∪ B|. */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export interface HashFn {
  a: number;
  b: number;
}
const P = 4294967311; // prime just above 2^32

export function makeHashFns(n: number, seed: number): HashFn[] {
  const rng = new Rng(seedFrom(seed, 'minhash'));
  return Array.from({ length: n }, () => ({ a: 1 + Math.floor(rng.next() * (P - 2)), b: Math.floor(rng.next() * (P - 1)) }));
}

/** (a·x + b) mod P computed with BigInt so that the product does not lose precision. */
const perm = (f: HashFn, x: number) => Number((BigInt(f.a) * BigInt(x) + BigInt(f.b)) % BigInt(P));

/** MinHash signature: for each hash function, the minimum hashed shingle. An empty set gives all-infinity. */
export function minhash(set: Set<string>, fns: HashFn[]): number[] {
  const base = [...set].map(fnv1a);
  return fns.map((f) => {
    let m = Infinity;
    for (const x of base) {
      const v = perm(f, x);
      if (v < m) m = v;
    }
    return m;
  });
}

/** Share of signature positions that agree: an unbiased estimate of Jaccard, with variance J(1−J)/n. */
export function estimateJaccard(a: number[], b: number[]): number {
  if (a.length === 0) return 0;
  let eq = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i] && a[i] !== Infinity) eq++;
  return eq / a.length;
}

/** Probability that a pair with Jaccard s shares at least one of `bands` bands of `rows` rows each. */
export const lshCandidateProbability = (s: number, bands: number, rows: number) => 1 - (1 - s ** rows) ** bands;

export interface Pair {
  a: string;
  b: string;
  /** Exact Jaccard of the two shingle sets. */
  jaccard: number;
  /** MinHash estimate; equals `jaccard` only in expectation. */
  estimate: number;
  /** True if LSH banding proposed this pair. */
  candidate: boolean;
}

/** LSH banding: documents whose signatures agree on every row of some band fall in the same bucket. */
export function lshCandidates(sigs: Map<string, number[]>, bands: number, rows: number): Set<string> {
  const out = new Set<string>();
  for (let b = 0; b < bands; b++) {
    const buckets = new Map<string, string[]>();
    for (const [id, sig] of sigs) {
      const slice = sig.slice(b * rows, (b + 1) * rows);
      if (slice.some((v) => v === Infinity)) continue;
      const key = slice.join(',');
      (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(id);
    }
    for (const ids of buckets.values()) {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.add(pairKey(ids[i], ids[j]));
    }
  }
  return out;
}
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/* ---------- pipeline ---------- */

export interface StageCount {
  stage: Stage;
  in: number;
  out: number;
  dropped: number;
  modified: number;
}

export interface Manifest {
  release_id: string;
  /** A release is immutable: a different configuration or input yields a different id. */
  immutable: true;
  doc_count: number;
  by_domain: Record<Domain, number>;
  by_language: Record<string, number>;
  /** Combined teaching checksum over (doc_id, content_hash) of every kept document, in id order. */
  checksum: string;
  schema_version: string;
  curation_config: CurationConfig;
  transformations: string[];
  dropped: Record<DropReason, number>;
  shards: { shard_id: string; doc_ids: string[]; checksum: string }[];
}

export interface CurationResult {
  config: CurationConfig;
  records: DocRecord[];
  kept: DocRecord[];
  counts: StageCount[];
  /** Every pair that is a near duplicate by exact Jaccard or that LSH proposed, among documents alive at that stage. */
  pairs: Pair[];
  /** Near-duplicate pairs (exact Jaccard ≥ threshold) that the chosen candidate method never looked at. */
  missedPairs: Pair[];
  /** Number of pair comparisons the candidate method verified with exact Jaccard. */
  comparisons: number;
  allPairsCount: number;
  manifest: Manifest;
}

const DROP_REASONS: DropReason[] = ['licence_restricted', 'language_not_allowed', 'too_short', 'symbol_ratio', 'repeated_lines', 'exact_duplicate', 'near_duplicate', 'eval_contamination'];
const SHARD_SIZE = 8;

export function curate(config: CurationConfig = DEFAULT_CURATION, docs: RawDoc[] = RAW_DOCS, evalItems: EvalItem[] = EVAL_ITEMS): CurationResult {
  const records: DocRecord[] = docs.map((doc) => ({ doc, text: doc.raw, content_hash: '', history: [{ stage: 'ingest', action: 'kept' }], kept: true, words: 0, symbolRatio: 0 }));
  const counts: StageCount[] = [{ stage: 'ingest', in: docs.length, out: docs.length, dropped: 0, modified: 0 }];
  const alive = () => records.filter((r) => r.kept);
  const drop = (r: DocRecord, stage: Stage, reason: DropReason, detail?: string, collidesWith?: string) => {
    r.kept = false;
    r.droppedAt = stage;
    r.reason = reason;
    r.collidesWith = collidesWith;
    r.history.push({ stage, action: 'dropped', reason, detail });
  };
  const run = (stage: Stage, f: (r: DocRecord) => void) => {
    const before = alive();
    const histLen = new Map(before.map((r) => [r, r.history.length]));
    before.forEach(f);
    let modified = 0;
    for (const r of before) {
      if (!r.kept) continue;
      const added = r.history.slice(histLen.get(r));
      if (added.some((h) => h.action === 'modified')) modified++;
      else r.history.push({ stage, action: 'kept' });
    }
    counts.push({ stage, in: before.length, out: alive().length, dropped: before.length - alive().length, modified });
  };

  run('extract', (r) => {
    const t = extract(r.text);
    if (t !== r.text) r.history.push({ stage: 'extract', action: 'modified', detail: 'markup_removed' });
    r.text = t;
  });
  run('normalize', (r) => {
    const t = normalize(r.text);
    if (t !== r.text) r.history.push({ stage: 'normalize', action: 'modified', detail: 'nfkc_whitespace' });
    r.text = t;
    r.words = countWords(t);
    r.symbolRatio = symbolRatio(t);
  });
  run('licence', (r) => {
    if (config.dropRestricted && r.doc.licence === 'restricted') drop(r, 'licence', 'licence_restricted', `licence=${r.doc.licence}`);
  });
  run('pii', (r) => {
    const red = redact(r.text);
    if (red.count > 0) {
      r.text = red.text;
      r.words = countWords(r.text);
      r.history.push({ stage: 'pii', action: 'modified', detail: `redacted_contacts=${red.count}` });
    }
  });
  run('language', (r) => {
    if (!config.allowedLanguages.includes(r.doc.language)) drop(r, 'language', 'language_not_allowed', `language=${r.doc.language}`);
  });
  run('quality', (r) => {
    if (r.words < config.minWords) drop(r, 'quality', 'too_short', `words=${r.words}<${config.minWords}`);
    else if (r.symbolRatio > config.maxSymbolRatio) drop(r, 'quality', 'symbol_ratio', `symbol_ratio=${r.symbolRatio.toFixed(2)}>${config.maxSymbolRatio}`);
    else if (repeatedLineRatio(r.text) >= 0.5) drop(r, 'quality', 'repeated_lines', `repeated_lines=${repeatedLineRatio(r.text).toFixed(2)}`);
  });
  for (const r of records) r.content_hash = hex8(fnv1a(dedupKey(r.text)));

  // Exact dedup: first document in id order wins.
  const seen = new Map<string, string>();
  run('exact_dedup', (r) => {
    const first = seen.get(r.content_hash);
    if (first) drop(r, 'exact_dedup', 'exact_duplicate', `same_hash_as=${first}`, first);
    else seen.set(r.content_hash, r.doc.doc_id);
  });

  // Near dedup: find candidate pairs, verify each with exact Jaccard, cluster, keep the lowest id of each cluster.
  const live = alive();
  const sh = new Map(live.map((r) => [r.doc.doc_id, shingles(r.text, config.shingleK)]));
  const fns = makeHashFns(config.bands * config.rows, config.seed);
  const sigs = new Map(live.map((r) => [r.doc.doc_id, minhash(sh.get(r.doc.doc_id)!, fns)]));
  const cand = lshCandidates(sigs, config.bands, config.rows);
  const pairs: Pair[] = [];
  const missed: Pair[] = [];
  const parent = new Map(live.map((r) => [r.doc.doc_id, r.doc.doc_id]));
  const find = (x: string): string => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x)!)), parent.get(x)!));
  let comparisons = 0;
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i].doc.doc_id;
      const b = live[j].doc.doc_id;
      const isCand = cand.has(pairKey(a, b));
      const looked = config.nearMethod === 'all_pairs' || isCand;
      const jac = jaccard(sh.get(a)!, sh.get(b)!);
      const p: Pair = { a, b, jaccard: jac, estimate: estimateJaccard(sigs.get(a)!, sigs.get(b)!), candidate: isCand };
      if (looked) comparisons++;
      if (jac >= config.nearThreshold || isCand) pairs.push(p);
      if (jac >= config.nearThreshold) {
        if (looked) {
          const [ra, rb] = [find(a), find(b)];
          if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
        } else missed.push(p);
      }
    }
  }
  run('near_dedup', (r) => {
    const root = find(r.doc.doc_id);
    if (root !== r.doc.doc_id) {
      const jac = jaccard(sh.get(root)!, sh.get(r.doc.doc_id)!);
      drop(r, 'near_dedup', 'near_duplicate', `cluster_of=${root};jaccard_to_kept=${jac.toFixed(2)}`, root);
    }
  });

  // Contamination: a separate question from duplicates inside the training set.
  const evalSh = evalItems.map((e) => ({ e, s: shingles(normalize(e.text), config.shingleK) }));
  run('contamination', (r) => {
    const s = shingles(r.text, config.shingleK);
    let best = { id: '', j: 0 };
    for (const { e, s: es } of evalSh) {
      const j = jaccard(s, es);
      if (j > best.j) best = { id: e.eval_id, j };
    }
    if (best.j >= config.contaminationThreshold) drop(r, 'contamination', 'eval_contamination', `matches=${best.id};jaccard=${best.j.toFixed(2)}`, best.id);
  });

  const kept = alive();
  for (const r of kept) r.history.push({ stage: 'release', action: 'kept' });
  counts.push({ stage: 'release', in: kept.length, out: kept.length, dropped: 0, modified: 0 });

  return { config, records, kept, counts, pairs, missedPairs: missed, comparisons, allPairsCount: (live.length * (live.length - 1)) / 2, manifest: buildManifest(config, records) };
}

export function buildManifest(config: CurationConfig, records: DocRecord[]): Manifest {
  const kept = records.filter((r) => r.kept);
  const by_domain: Record<Domain, number> = { web: 0, code: 0, math: 0 };
  const by_language: Record<string, number> = {};
  for (const r of kept) {
    by_domain[r.doc.domain]++;
    by_language[r.doc.language] = (by_language[r.doc.language] ?? 0) + 1;
  }
  const dropped = Object.fromEntries(DROP_REASONS.map((k) => [k, 0])) as Record<DropReason, number>;
  for (const r of records) if (!r.kept && r.reason) dropped[r.reason]++;
  const sum = (rs: DocRecord[]) => hex8(fnv1a(rs.map((r) => `${r.doc.doc_id}:${r.content_hash}`).join('\n')));
  const shards = [];
  for (let i = 0; i < kept.length; i += SHARD_SIZE) {
    const part = kept.slice(i, i + SHARD_SIZE);
    shards.push({ shard_id: `shard-${String(shards.length).padStart(4, '0')}`, doc_ids: part.map((r) => r.doc.doc_id), checksum: sum(part) });
  }
  const checksum = sum(kept);
  return {
    release_id: `atlas-corpus-${hex8(fnv1a(checksum + JSON.stringify(config)))}`,
    immutable: true,
    doc_count: kept.length,
    by_domain,
    by_language,
    checksum,
    schema_version: 'doc-v1',
    curation_config: config,
    transformations: ['extract:markup_removed', 'normalize:nfkc_whitespace', 'pii:contact_redaction', 'dedup:exact_then_near', 'contamination:eval_overlap'],
    dropped,
    shards,
  };
}
