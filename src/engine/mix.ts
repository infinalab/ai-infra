/**
 * Mixing domains into a training stream, and splitting a stream across data-parallel replicas.
 *
 * Mixing model: each domain is read in a seeded shuffled order. The next document always comes from the
 * domain that is furthest below its target share, measured in the chosen unit (documents or tokens).
 * When a domain runs out it either starts another pass (intentional oversampling) or stops contributing.
 */
import type { Domain } from '@/fixtures/corpus';
import { Rng, seedFrom } from './rng';

export interface MixDoc {
  doc_id: string;
  domain: Domain;
  tokens: number;
}
export interface MixConfig {
  weights: Record<Domain, number>;
  /** The quantity the weights describe. */
  unit: 'document' | 'token';
  /** Stop once this many source tokens have been drawn (the draw that would exceed it is not made). */
  budgetTokens: number;
  /** Start a new pass over a domain when it runs out. If false, an exhausted domain simply stops. */
  allowRepeat: boolean;
  seed: number;
}
export interface Occurrence {
  /** Unique per draw. Two occurrences of one doc_id are two deliberate exposures, not a pipeline bug. */
  occurrence_id: string;
  doc_id: string;
  domain: Domain;
  /** 0 for the first pass over the domain; ≥ 1 marks intentional oversampling. */
  pass: number;
  tokens: number;
}
export interface DomainMix {
  availableDocs: number;
  availableTokens: number;
  draws: number;
  tokens: number;
  uniqueDocs: number;
  /** Draws beyond the first exposure of a document. */
  repeats: number;
  passes: number;
  exhausted: boolean;
  targetShare: number;
  docShare: number;
  tokenShare: number;
}
export interface MixResult {
  config: MixConfig;
  occurrences: Occurrence[];
  byDomain: Record<Domain, DomainMix>;
  totalTokens: number;
  totalDraws: number;
}

export function shuffled<T>(items: T[], seed: number): T[] {
  const a = items.slice();
  const rng = new Rng(seed);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const DOMS: Domain[] = ['web', 'code', 'math'];
const MAX_DRAWS = 5000;

export function mix(docs: MixDoc[], config: MixConfig): MixResult {
  const wsum = DOMS.reduce((s, d) => s + Math.max(0, config.weights[d]), 0);
  const state = Object.fromEntries(
    DOMS.map((d) => {
      const pool = docs.filter((x) => x.domain === d);
      return [d, { pool, order: shuffled(pool, seedFrom(config.seed, `${d}:0`)), next: 0, pass: 0, draws: 0, tokens: 0, seen: new Set<string>(), exhausted: false, target: wsum > 0 ? Math.max(0, config.weights[d]) / wsum : 0 }];
    }),
  ) as Record<Domain, { pool: MixDoc[]; order: MixDoc[]; next: number; pass: number; draws: number; tokens: number; seen: Set<string>; exhausted: boolean; target: number }>;
  const occurrences: Occurrence[] = [];
  let total = 0;
  while (occurrences.length < MAX_DRAWS) {
    const amount = (d: Domain) => (config.unit === 'token' ? state[d].tokens : state[d].draws);
    const sum = DOMS.reduce((s, d) => s + amount(d), 0);
    const open = DOMS.filter((d) => state[d].target > 0 && state[d].pool.length > 0 && !state[d].exhausted);
    if (open.length === 0) break;
    // Largest shortfall against the target share; ties go to the earlier domain.
    let pick = open[0];
    let best = -Infinity;
    for (const d of open) {
      const gap = state[d].target - (sum === 0 ? 0 : amount(d) / sum);
      if (gap > best + 1e-12) {
        best = gap;
        pick = d;
      }
    }
    const st = state[pick];
    if (st.next >= st.order.length) {
      if (!config.allowRepeat) {
        st.exhausted = true;
        continue;
      }
      st.pass++;
      st.order = shuffled(st.pool, seedFrom(config.seed, `${pick}:${st.pass}`));
      st.next = 0;
    }
    const doc = st.order[st.next];
    if (total + doc.tokens > config.budgetTokens) break;
    st.next++;
    st.draws++;
    st.tokens += doc.tokens;
    st.seen.add(doc.doc_id);
    total += doc.tokens;
    occurrences.push({ occurrence_id: `occ_${String(occurrences.length).padStart(4, '0')}`, doc_id: doc.doc_id, domain: pick, pass: st.pass, tokens: doc.tokens });
  }
  const byDomain = Object.fromEntries(
    DOMS.map((d) => {
      const st = state[d];
      return [
        d,
        {
          availableDocs: st.pool.length,
          availableTokens: st.pool.reduce((s, x) => s + x.tokens, 0),
          draws: st.draws,
          tokens: st.tokens,
          uniqueDocs: st.seen.size,
          repeats: st.draws - st.seen.size,
          passes: st.draws === 0 ? 0 : st.pass + 1,
          exhausted: st.exhausted,
          targetShare: st.target,
          docShare: occurrences.length === 0 ? 0 : st.draws / occurrences.length,
          tokenShare: total === 0 ? 0 : st.tokens / total,
        } satisfies DomainMix,
      ];
    }),
  ) as Record<Domain, DomainMix>;
  return { config, occurrences, byDomain, totalTokens: total, totalDraws: occurrences.length };
}

/* ---------- data-parallel sharding ---------- */

export interface ShardConfig {
  /** Number of items (sequences) in the epoch. */
  n: number;
  /** Data-parallel replicas. Only DP replicas consume distinct samples; TP / PP ranks inside a replica share its batch. */
  dp: number;
  seed: number;
  epoch: number;
  shuffle: boolean;
  /** Tail handling when n is not a multiple of dp: drop the remainder, repeat items from the start to fill, or leave replicas uneven. */
  tail: 'drop' | 'pad' | 'uneven';
  /** `strided`: replica r takes positions r, r+dp, … of one shared permutation. `unsharded` is the bug: every replica reads the whole permutation. */
  rankMode: 'strided' | 'unsharded';
  workersPerRank: number;
  /** `sharded`: workers split their replica's items. `replicated` is the bug: every worker reads all of its replica's items. */
  workerMode: 'sharded' | 'replicated';
}
export interface Assignment {
  rank: number;
  worker: number;
  /** Index of the item in the epoch (0 … n−1). */
  item: number;
  /** True when the item was repeated on purpose to fill the tail. */
  padded: boolean;
}
export interface ShardResult {
  config: ShardConfig;
  /** The epoch's permutation of item indices shared by all replicas. */
  permutation: number[];
  perRank: Assignment[][];
  /** Consumptions of an item beyond its first, excluding deliberate tail padding. Zero is the contract of a correct plan. */
  unintendedDuplicates: number;
  paddedRepeats: number;
  droppedItems: number[];
  distinctItems: number;
  totalConsumed: number;
}

export function epochPermutation(n: number, seed: number, epoch: number, shuffle: boolean): number[] {
  const ids = Array.from({ length: n }, (_, i) => i);
  return shuffle ? shuffled(ids, seedFrom(seed, `epoch:${epoch}`)) : ids;
}

export function shard(config: ShardConfig): ShardResult {
  const { n, dp } = config;
  if (!Number.isInteger(dp) || dp < 1 || !Number.isInteger(n) || n < 0) throw new Error('n and dp must be non-negative integers, dp ≥ 1');
  const permutation = epochPermutation(n, config.seed, config.epoch, config.shuffle);
  let stream: { item: number; padded: boolean }[] = permutation.map((item) => ({ item, padded: false }));
  let droppedItems: number[] = [];
  if (config.rankMode === 'strided') {
    const rem = n % dp;
    if (rem !== 0 && config.tail === 'drop') {
      droppedItems = permutation.slice(n - rem);
      stream = stream.slice(0, n - rem);
    } else if (rem !== 0 && config.tail === 'pad' && n > 0) {
      for (let k = 0; k < dp - rem; k++) stream.push({ item: permutation[k % n], padded: true });
    }
  }
  const W = Math.max(1, config.workersPerRank);
  const perRank: Assignment[][] = [];
  for (let r = 0; r < dp; r++) {
    const mine = config.rankMode === 'strided' ? stream.filter((_, i) => i % dp === r) : stream;
    const out: Assignment[] = [];
    if (config.workerMode === 'sharded') mine.forEach((x, i) => out.push({ rank: r, worker: i % W, ...x }));
    else mine.forEach((x) => { for (let w = 0; w < W; w++) out.push({ rank: r, worker: w, ...x }); });
    perRank.push(out);
  }
  const seen = new Map<number, number>();
  let padded = 0;
  let total = 0;
  for (const a of perRank.flat()) {
    total++;
    if (a.padded) padded++;
    seen.set(a.item, (seen.get(a.item) ?? 0) + 1);
  }
  const extra = [...seen.values()].reduce((s, c) => s + (c - 1), 0);
  // Padded repeats are counted once per padded slot of a correct plan; anything beyond that is unintended.
  const intendedPad = config.rankMode === 'strided' ? stream.filter((x) => x.padded).length : 0;
  return { config, permutation, perRank, unintendedDuplicates: extra - intendedPad, paddedRepeats: padded, droppedItems, distinctItems: seen.size, totalConsumed: total };
}

/**
 * Batch arithmetic for the dense, CP = 1 teaching model.
 * TP and PP ranks cooperate on the same samples, so they do not multiply the number of independent sequences.
 */
export interface BatchMath {
  worldSize: number;
  globalBatchSequences: number;
  tokenSlotsPerOptimizerStep: number;
  sequencesPerReplicaPerStep: number;
}
export function batchMath(p: { dp: number; tp: number; pp: number; microBatch: number; accumulation: number; seqLen: number }): BatchMath {
  const perReplica = p.microBatch * p.accumulation;
  const global = perReplica * p.dp;
  return { worldSize: p.dp * p.tp * p.pp, globalBatchSequences: global, tokenSlotsPerOptimizerStep: global * p.seqLen, sequencesPerReplicaPerStep: perReplica };
}
