/**
 * The Atlas-7B teaching run: one deterministic pass from the synthetic corpus to optimizer steps
 * and checkpoints, small enough to inspect by hand. "Atlas-7B" is a case name for this site only.
 *
 * The run composes the other engines; it adds only step and checkpoint bookkeeping, so that any
 * doc_id can be followed to the sequences, replicas, steps and checkpoints that it reached.
 */
import type { Domain } from '@/fixtures/corpus';
import { curate, DEFAULT_CURATION, fnv1a, hex8, type CurationConfig, type CurationResult, type DocRecord } from './corpus';
import { mix, shard, type MixConfig, type MixResult, type Occurrence } from './mix';
import { encode, pack, TOKENIZER_VERSION, type PackConfig, type Packed, type Token } from './tokens';

export interface RunConfig {
  curation: CurationConfig;
  mix: MixConfig;
  pack: PackConfig;
  /** Data-parallel replicas of the small teaching run. */
  dp: number;
  /** Sequences per replica per micro-batch. */
  microBatch: number;
  /** Micro-batches accumulated per optimizer step. */
  accumulation: number;
  seed: number;
  /** A checkpoint is started after every this many optimizer steps. */
  ckptEvery: number;
  /** Optional node failure. It strikes after `atStep` finished computing; `duringCheckpoint` means the checkpoint of that step was half written. */
  failure: { atStep: number; duringCheckpoint: boolean } | null;
}

export const DEFAULT_RUN: RunConfig = {
  curation: DEFAULT_CURATION,
  mix: { weights: { web: 0.5, code: 0.3, math: 0.2 }, unit: 'token', budgetTokens: 2200, allowRepeat: true, seed: 11 },
  pack: { seqLen: 64, policy: 'pack_isolated', overflow: 'split', dropLast: false, maskBoundaryTarget: false },
  dp: 2,
  microBatch: 1,
  accumulation: 2,
  seed: 11,
  ckptEvery: 2,
  failure: { atStep: 8, duringCheckpoint: true },
};

export interface TokenizedDoc {
  doc_id: string;
  domain: Domain;
  tokens: Token[];
}
export interface MicroBatch {
  /** Index of the micro-batch inside its optimizer step (0 … accumulation−1). */
  acc: number;
  /** Data-parallel replica that computed it. */
  rank: number;
  seq_ids: string[];
}
export interface StepRecord {
  /** Optimizer step, starting at 1. */
  step: number;
  /** 1 for the first execution; 2 when the step was executed again after a restart. */
  attempt: number;
  /** True if this execution's result was discarded because no committed checkpoint contained it. */
  lost: boolean;
  microBatches: MicroBatch[];
}
export interface CheckpointRecord {
  ckpt_id: string;
  step: number;
  attempt: number;
  /** Only a committed checkpoint (all shards written, checksums verified, marker published) may be used to resume. */
  status: 'committed' | 'incomplete';
  /** Position of the data stream captured together with the model state: sequences consumed per replica. */
  consumedPerReplica: number;
  release_id: string;
  tokenizer_version: string;
}
export interface AtlasRun {
  config: RunConfig;
  run_id: string;
  curation: CurationResult;
  tokenized: Map<string, TokenizedDoc>;
  mix: MixResult;
  packed: Packed;
  /** Sequences each replica consumes, in order; the tail that does not fill a whole optimizer step is listed in `unusedSeqIds`. */
  perReplica: string[][];
  unusedSeqIds: string[];
  /** Every step execution in wall-clock order, including executions lost to the failure. */
  executions: StepRecord[];
  checkpoints: CheckpointRecord[];
  totalSteps: number;
  /** Step of the checkpoint used to restart, or null if the run never failed. 0 means a restart from initial weights. */
  resumedFromStep: number | null;
}

export function buildRun(config: RunConfig = DEFAULT_RUN): AtlasRun {
  const curation = curate(config.curation);
  const tokenized = new Map<string, TokenizedDoc>(curation.kept.map((r: DocRecord) => [r.doc.doc_id, { doc_id: r.doc.doc_id, domain: r.doc.domain, tokens: encode(r.text) }]));
  const mixed = mix(
    [...tokenized.values()].map((t) => ({ doc_id: t.doc_id, domain: t.domain, tokens: t.tokens.length })),
    config.mix,
  );
  const packed = pack(
    mixed.occurrences.map((o: Occurrence) => ({ occurrence_id: o.occurrence_id, doc_id: o.doc_id, ids: tokenized.get(o.doc_id)!.tokens.map((t) => t.id) })),
    config.pack,
  );
  const plan = shard({ n: packed.sequences.length, dp: config.dp, seed: config.seed, epoch: 0, shuffle: true, tail: 'drop', rankMode: 'strided', workersPerRank: 1, workerMode: 'sharded' });
  const perReplica = plan.perRank.map((a) => a.map((x) => packed.sequences[x.item].seq_id));
  const perStep = config.microBatch * config.accumulation;
  const totalSteps = perStep > 0 ? Math.floor((perReplica[0]?.length ?? 0) / perStep) : 0;
  const unused = [...plan.droppedItems.map((i) => packed.sequences[i].seq_id), ...perReplica.flatMap((r) => r.slice(totalSteps * perStep))];
  const release_id = curation.manifest.release_id;

  const stepRecord = (step: number, attempt: number): StepRecord => {
    const microBatches: MicroBatch[] = [];
    for (let acc = 0; acc < config.accumulation; acc++) {
      for (let rank = 0; rank < config.dp; rank++) {
        const from = (step - 1) * perStep + acc * config.microBatch;
        microBatches.push({ acc, rank, seq_ids: perReplica[rank].slice(from, from + config.microBatch) });
      }
    }
    return { step, attempt, lost: false, microBatches };
  };
  const ckpt = (step: number, attempt: number, status: CheckpointRecord['status']): CheckpointRecord => ({ ckpt_id: `ckpt-${String(step).padStart(4, '0')}${attempt > 1 ? `-a${attempt}` : ''}`, step, attempt, status, consumedPerReplica: step * perStep, release_id, tokenizer_version: TOKENIZER_VERSION });

  const executions: StepRecord[] = [];
  const checkpoints: CheckpointRecord[] = [];
  const fail = config.failure && config.failure.atStep >= 1 && config.failure.atStep <= totalSteps ? config.failure : null;
  let resumedFromStep: number | null = null;
  const first = fail ? fail.atStep : totalSteps;
  for (let s = 1; s <= first; s++) {
    executions.push(stepRecord(s, 1));
    if (s % config.ckptEvery === 0) checkpoints.push(ckpt(s, 1, fail && s === fail.atStep && fail.duringCheckpoint ? 'incomplete' : 'committed'));
  }
  if (fail) {
    const committed = checkpoints.filter((c) => c.status === 'committed');
    resumedFromStep = committed.length ? committed[committed.length - 1].step : 0;
    for (const e of executions) if (e.step > resumedFromStep) e.lost = true;
    for (let s = resumedFromStep + 1; s <= totalSteps; s++) {
      executions.push(stepRecord(s, 2));
      if (s % config.ckptEvery === 0) checkpoints.push(ckpt(s, 2, 'committed'));
    }
  }
  const run_id = `atlas-7b-run-${hex8(fnv1a(JSON.stringify(config) + release_id + TOKENIZER_VERSION))}`;
  return { config, run_id, curation, tokenized, mix: mixed, packed, perReplica, unusedSeqIds: unused, executions, checkpoints, totalSteps, resumedFromStep };
}

/* ---------- trace one sample ---------- */

export interface Placement {
  occurrence_id: string;
  pass: number;
  seq_id: string;
  slotFrom: number;
  /** Inclusive. */
  slotTo: number;
  docPosFrom: number;
  docPosTo: number;
  includesEos: boolean;
}
export interface Consumption {
  seq_id: string;
  occurrence_id: string;
  step: number;
  attempt: number;
  acc: number;
  rank: number;
  lost: boolean;
  /** First committed checkpoint whose state includes this execution; null if none (lost, or after the last checkpoint). */
  firstCheckpoint: string | null;
}
export interface Trace {
  doc_id: string;
  found: boolean;
  record: DocRecord | null;
  inRelease: boolean;
  release_id: string;
  tokenizer_version: string;
  tokens: Token[];
  placements: Placement[];
  /** Sequences holding this document that no optimizer step consumed (dropped tail of the epoch). */
  unconsumed: string[];
  consumptions: Consumption[];
}

export function traceDoc(run: AtlasRun, doc_id: string): Trace {
  const record = run.curation.records.find((r) => r.doc.doc_id === doc_id) ?? null;
  const base = { doc_id, release_id: run.curation.manifest.release_id, tokenizer_version: TOKENIZER_VERSION };
  if (!record) return { ...base, found: false, record: null, inRelease: false, tokens: [], placements: [], unconsumed: [], consumptions: [] };
  if (!record.kept) return { ...base, found: true, record, inRelease: false, tokens: [], placements: [], unconsumed: [], consumptions: [] };
  const passOf = new Map(run.mix.occurrences.map((o) => [o.occurrence_id, o.pass]));
  const placements: Placement[] = [];
  for (const seq of run.packed.sequences) {
    let cur: Placement | null = null;
    seq.slots.forEach((s, i) => {
      if (s.doc_id === doc_id && s.occurrence_id) {
        if (cur && cur.occurrence_id === s.occurrence_id && cur.slotTo === i - 1) {
          cur.slotTo = i;
          cur.docPosTo = s.kind === 'eos' ? cur.docPosTo : s.docPos!;
          cur.includesEos ||= s.kind === 'eos';
        } else {
          cur = { occurrence_id: s.occurrence_id, pass: passOf.get(s.occurrence_id) ?? 0, seq_id: seq.seq_id, slotFrom: i, slotTo: i, docPosFrom: s.docPos!, docPosTo: s.docPos!, includesEos: s.kind === 'eos' };
          placements.push(cur);
        }
      } else cur = null;
    });
  }
  const seqIds = new Set(placements.map((p) => p.seq_id));
  const consumptions: Consumption[] = [];
  const consumed = new Set<string>();
  for (const e of run.executions) {
    for (const mb of e.microBatches) {
      for (const seq_id of mb.seq_ids) {
        if (!seqIds.has(seq_id)) continue;
        consumed.add(seq_id);
        const firstCkpt = e.lost ? null : (run.checkpoints.find((c) => c.status === 'committed' && c.step >= e.step && c.attempt >= e.attempt) ?? null);
        for (const p of placements.filter((x) => x.seq_id === seq_id)) consumptions.push({ seq_id, occurrence_id: p.occurrence_id, step: e.step, attempt: e.attempt, acc: mb.acc, rank: mb.rank, lost: e.lost, firstCheckpoint: firstCkpt?.ckpt_id ?? null });
      }
    }
  }
  return { ...base, found: true, record, inRelease: true, tokens: run.tokenized.get(doc_id)?.tokens ?? [], placements, unconsumed: [...seqIds].filter((s) => !consumed.has(s)), consumptions };
}

let cached: AtlasRun | null = null;
/** The default run is deterministic, so it is built once and shared by every page. */
export function defaultRun(): AtlasRun {
  return (cached ??= buildRun(DEFAULT_RUN));
}
