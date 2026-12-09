/**
 * Teaching tokenizer and sequence packing.
 *
 * `teach-tok` is a small rule-based tokenizer built from the fixture corpus. Its ids are specific to
 * this site and say nothing about any production model's vocabulary. It exists so that every token in
 * a packed sequence can be followed back to a character span of a source document.
 */
import { RAW_DOCS } from '@/fixtures/corpus';
import { extract, fnv1a, hex8, normalize } from './corpus';

export const PAD = 0;
export const BOS = 1;
export const EOS = 2;
/** Label value that the loss ignores, following the common PyTorch cross-entropy convention. */
export const IGNORE = -100;
const BYTE_BASE = 3; // ids 3..258 are raw-byte fallback tokens
const VOCAB_BASE = BYTE_BASE + 256;
const MAX_PIECE = 5;

export interface Token {
  id: number;
  /** Display form. A leading "▁" marks a piece that followed whitespace; "⏎" is a newline; "⇥4" is four spaces of indentation; "<0x..>" is a byte. */
  piece: string;
  /** Character span [start, end) in the tokenized text. Byte-fallback tokens of one character share its span. */
  start: number;
  end: number;
}

const MARKERS = ['▁', '⏎', '⇥'];

/** Split text into pieces: optional space marker + (letters, cut every 5 characters | one digit | one CJK character | one symbol), and newlines. */
function pieces(text: string): { piece: string; start: number; end: number; literal?: string }[] {
  const out: { piece: string; start: number; end: number; literal?: string }[] = [];
  const re = /\n|[ \t]+|[A-Za-zÀ-ɏ]+|\d|[㐀-鿿]|[^\s]/gu;
  let space = false;
  let spaceStart = 0;
  for (const m of text.matchAll(re)) {
    const s = m[0];
    const at = m.index;
    if (s === '\n') {
      out.push({ piece: '⏎', start: at, end: at + 1 });
      space = false;
    } else if (/^[ \t]+$/.test(s)) {
      if (at === 0 || text[at - 1] === '\n') out.push({ piece: `⇥${s.length}`, start: at, end: at + s.length });
      else {
        space = true;
        spaceStart = at;
      }
    } else if (/^[A-Za-zÀ-ɏ]+$/.test(s)) {
      for (let i = 0; i < s.length; i += MAX_PIECE) {
        const first = i === 0;
        out.push({ piece: (first && space ? '▁' : '') + s.slice(i, i + MAX_PIECE), start: first && space ? spaceStart : at + i, end: at + Math.min(i + MAX_PIECE, s.length) });
      }
      space = false;
    } else {
      // The display markers themselves, typed literally, must not be read back as markers: force byte fallback.
      const literal = MARKERS.includes(s) ? (space ? ' ' : '') + s : undefined;
      out.push({ piece: (space ? '▁' : '') + s, start: space ? spaceStart : at, end: at + s.length, literal });
      space = false;
    }
  }
  return out;
}

function buildVocab(): Map<string, number> {
  const set = new Set<string>();
  for (const d of RAW_DOCS) for (const p of pieces(normalize(extract(d.raw)))) set.add(p.piece);
  for (const extra of ['▁<', '<', 'EMAIL', '>']) set.add(extra);
  const sorted = [...set].sort();
  return new Map(sorted.map((p, i) => [p, VOCAB_BASE + i]));
}

const VOCAB = buildVocab();
const INV = new Map([...VOCAB].map(([p, id]) => [id, p]));
export const VOCAB_SIZE = VOCAB_BASE + VOCAB.size;
/** Version string a dataset release must record: a different vocabulary gives different ids for the same text. */
export const TOKENIZER_VERSION = `teach-tok-v1-${hex8(fnv1a([...VOCAB.keys()].join('\u0001')))}`;

/** Text a piece stands for. */
const surface = (piece: string) => (piece.startsWith('⇥') ? ' '.repeat(Number(piece.slice(1))) : piece.replace('▁', ' ').replace('⏎', '\n'));
const hex2 = (b: number) => b.toString(16).padStart(2, '0');

export function encode(text: string): Token[] {
  const out: Token[] = [];
  for (const { literal, ...p } of pieces(text)) {
    const id = literal === undefined ? VOCAB.get(p.piece) : undefined;
    if (id !== undefined) out.push({ id, ...p });
    else for (const b of new TextEncoder().encode(literal ?? surface(p.piece))) out.push({ id: BYTE_BASE + b, piece: `<0x${hex2(b)}>`, start: p.start, end: p.end });
  }
  return out;
}

/** True for raw-byte fallback tokens (text outside the vocabulary). */
export const isByteToken = (id: number): boolean => id >= BYTE_BASE && id < VOCAB_BASE;

export function pieceOf(id: number): string {
  if (id === PAD) return '<pad>';
  if (id === BOS) return '<bos>';
  if (id === EOS) return '<eos>';
  if (id >= BYTE_BASE && id < VOCAB_BASE) return `<0x${hex2(id - BYTE_BASE)}>`;
  return INV.get(id) ?? '<?>';
}

/** Decode ids to text. Exact for text made of vocabulary pieces and byte fallbacks; special tokens are dropped. */
export function decode(ids: number[]): string {
  const bytes: number[] = [];
  const enc = new TextEncoder();
  for (const id of ids) {
    if (id <= EOS) continue;
    if (id < VOCAB_BASE) bytes.push(id - BYTE_BASE);
    else bytes.push(...enc.encode(surface(INV.get(id) ?? '')));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/* ---------- packing ---------- */

export type PackPolicy =
  /** One document per sequence, padded to length. */
  | 'pad'
  /** Documents joined into one stream with EOS between them and cut every `seqLen` slots. Attention crosses document boundaries. */
  | 'concat'
  /** Several whole documents per sequence, each attending only to itself (block-diagonal causal mask). */
  | 'pack_isolated';

export interface PackInput {
  /** Unique per placement: the same document sampled twice has two occurrence ids. */
  occurrence_id: string;
  doc_id: string;
  ids: number[];
}

export interface PackConfig {
  seqLen: number;
  policy: PackPolicy;
  /** What happens to a document longer than a sequence under `pad` and `pack_isolated`: cut it, or continue it in further pieces. */
  overflow: 'truncate' | 'split';
  /** `concat` only: drop a final partial sequence instead of padding it. */
  dropLast: boolean;
  /** `concat` only: ignore the target at a document boundary (EOS predicting the first token of an unrelated document). */
  maskBoundaryTarget: boolean;
}

export type SlotKind = 'tok' | 'eos' | 'pad';
export interface Slot {
  kind: SlotKind;
  id: number;
  occurrence_id?: string;
  doc_id?: string;
  /** Index of this token inside its document (EOS has index = document length). */
  docPos?: number;
  /** Index of the document piece inside this sequence; pad slots have −1. */
  segment: number;
}

export interface Sequence {
  seq_id: string;
  slots: Slot[];
  input_ids: number[];
  /** Next-token target for each position, or IGNORE. */
  labels: number[];
  position_ids: number[];
}

export interface PackStats {
  sequences: number;
  slots: number;
  /** Tokens offered by the input documents, before any special token. */
  sourceTokens: number;
  placedTokens: number;
  truncatedTokens: number;
  /** Tokens dropped with a discarded final partial sequence (`concat` + dropLast). */
  droppedTailTokens: number;
  eosInserted: number;
  eosDropped: number;
  padSlots: number;
  /** Positions that contribute to the loss. */
  lossTargets: number;
  /** Loss targets whose input token and target token belong to different documents. */
  crossDocTargets: number;
  /** Placed slots that produce no target because the sequence ended, padding follows, or the next slot is another document. */
  untargetedSlots: number;
  padFraction: number;
}

export interface Packed {
  config: PackConfig;
  sequences: Sequence[];
  stats: PackStats;
}

interface Piece {
  occurrence_id: string;
  doc_id: string;
  ids: number[];
  /** docPos of ids[0]. */
  offset: number;
  /** True if the document's end is in this piece, so an EOS follows it. */
  closes: boolean;
}

/** Whether position i may attend to position j (j ≤ i) under the policy. */
export function attends(seq: Sequence, policy: PackPolicy, i: number, j: number): boolean {
  const a = seq.slots[i];
  const b = seq.slots[j];
  if (j > i || a.kind === 'pad' || b.kind === 'pad') return false;
  return policy === 'pack_isolated' ? a.segment === b.segment : true;
}

export function attentionMask(seq: Sequence, policy: PackPolicy): boolean[][] {
  return seq.slots.map((_, i) => seq.slots.map((__, j) => attends(seq, policy, i, j)));
}

function finalize(slots: Slot[], config: PackConfig, index: number): Sequence {
  const { seqLen, policy } = config;
  while (slots.length < seqLen) slots.push({ kind: 'pad', id: PAD, segment: -1 });
  const labels = slots.map((s, i) => {
    const n = slots[i + 1];
    if (s.kind === 'pad' || !n || n.kind === 'pad') return IGNORE;
    if (n.segment !== s.segment && (policy !== 'concat' || config.maskBoundaryTarget)) return IGNORE;
    return n.id;
  });
  let seg = -2;
  let pos = 0;
  const position_ids = slots.map((s, i) => {
    if (policy !== 'pack_isolated') return i;
    if (s.segment !== seg) {
      seg = s.segment;
      pos = 0;
    }
    return s.kind === 'pad' ? 0 : pos++;
  });
  return { seq_id: `seq_${String(index).padStart(4, '0')}`, slots, input_ids: slots.map((s) => s.id), labels, position_ids };
}

const slotsOf = (p: Piece, segment: number): Slot[] => {
  const out: Slot[] = p.ids.map((id, k) => ({ kind: 'tok', id, occurrence_id: p.occurrence_id, doc_id: p.doc_id, docPos: p.offset + k, segment }));
  if (p.closes) out.push({ kind: 'eos', id: EOS, occurrence_id: p.occurrence_id, doc_id: p.doc_id, docPos: p.offset + p.ids.length, segment });
  return out;
};

export function pack(inputs: PackInput[], config: PackConfig): Packed {
  const { seqLen, policy } = config;
  if (!Number.isInteger(seqLen) || seqLen < 4) throw new Error('seqLen must be an integer of at least 4');
  const sourceTokens = inputs.reduce((n, d) => n + d.ids.length, 0);
  let truncated = 0;
  let droppedTail = 0;
  let eosDropped = 0;
  const seqs: Slot[][] = [];

  if (policy === 'concat') {
    const stream: Slot[] = [];
    inputs.forEach((d, k) => stream.push(...slotsOf({ occurrence_id: d.occurrence_id, doc_id: d.doc_id, ids: d.ids, offset: 0, closes: true }, k)));
    for (let i = 0; i < stream.length; i += seqLen) {
      const part = stream.slice(i, i + seqLen);
      if (part.length < seqLen && config.dropLast) {
        droppedTail += part.filter((s) => s.kind === 'tok').length;
        eosDropped += part.filter((s) => s.kind === 'eos').length;
      } else seqs.push(part);
    }
  } else {
    // Cut documents into pieces that fit one sequence (room is kept for the closing EOS).
    const piecesList: Piece[] = [];
    for (const d of inputs) {
      if (d.ids.length + 1 <= seqLen) piecesList.push({ occurrence_id: d.occurrence_id, doc_id: d.doc_id, ids: d.ids, offset: 0, closes: true });
      else if (config.overflow === 'truncate') {
        // A truncated document gets no EOS: the model must not learn that the text ended here.
        piecesList.push({ occurrence_id: d.occurrence_id, doc_id: d.doc_id, ids: d.ids.slice(0, seqLen), offset: 0, closes: false });
        truncated += d.ids.length - seqLen;
      } else {
        for (let o = 0; o < d.ids.length; ) {
          const rest = d.ids.length - o;
          const take = rest + 1 <= seqLen ? rest : Math.min(seqLen, rest);
          piecesList.push({ occurrence_id: d.occurrence_id, doc_id: d.doc_id, ids: d.ids.slice(o, o + take), offset: o, closes: o + take === d.ids.length && take + 1 <= seqLen });
          o += take;
          if (o === d.ids.length && !piecesList[piecesList.length - 1].closes) eosDropped++;
        }
      }
    }
    if (policy === 'pad') piecesList.forEach((p) => seqs.push(slotsOf(p, 0)));
    else {
      // First-fit decreasing by slot count; ties keep input order, so the result is deterministic.
      const order = piecesList.map((p, i) => ({ p, i, size: p.ids.length + (p.closes ? 1 : 0) })).sort((a, b) => b.size - a.size || a.i - b.i);
      const bins: { slots: Slot[]; segs: number }[] = [];
      for (const { p, size } of order) {
        let bin = bins.find((b) => b.slots.length + size <= seqLen);
        if (!bin) bins.push((bin = { slots: [], segs: 0 }));
        bin.slots.push(...slotsOf(p, bin.segs++));
      }
      bins.forEach((b) => seqs.push(b.slots));
    }
  }

  const sequences = seqs.map((s, i) => finalize(s, config, i));
  let placed = 0;
  let eos = 0;
  let pad = 0;
  let targets = 0;
  let cross = 0;
  for (const s of sequences) {
    s.slots.forEach((sl, i) => {
      if (sl.kind === 'tok') placed++;
      else if (sl.kind === 'eos') eos++;
      else pad++;
      if (s.labels[i] !== IGNORE) {
        targets++;
        if (s.slots[i + 1].occurrence_id !== sl.occurrence_id) cross++;
      }
    });
  }
  const slots = sequences.length * seqLen;
  return {
    config,
    sequences,
    stats: {
      sequences: sequences.length,
      slots,
      sourceTokens,
      placedTokens: placed,
      truncatedTokens: truncated,
      droppedTailTokens: droppedTail,
      eosInserted: eos,
      eosDropped,
      padSlots: pad,
      lossTargets: targets,
      crossDocTargets: cross,
      untargetedSlots: placed + eos - targets,
      padFraction: slots === 0 ? 0 : pad / slots,
    },
  };
}

/**
 * Conservation checks that hold for every policy. Returns the list of violated identities (empty when consistent).
 *   source tokens = placed + truncated + dropped tail
 *   slots = placed + EOS + padding
 *   loss targets + untargeted slots = placed + EOS
 */
export function checkConservation(p: Packed): string[] {
  const s = p.stats;
  const bad: string[] = [];
  if (s.sourceTokens !== s.placedTokens + s.truncatedTokens + s.droppedTailTokens) bad.push('source = placed + truncated + droppedTail');
  if (s.slots !== s.placedTokens + s.eosInserted + s.padSlots) bad.push('slots = placed + eos + pad');
  if (s.lossTargets + s.untargetedSlots !== s.placedTokens + s.eosInserted) bad.push('targets + untargeted = placed + eos');
  return bad;
}
