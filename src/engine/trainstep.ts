/**
 * One exact training step of a toy next-token model, small enough to check by hand.
 *
 * Model (all FP32 in this toy, 4 bytes per element):
 *   h      = E[x]                 embedding lookup          [B, d]
 *   a      = tanh(h)              activation                [B, d]
 *   logits = a · W + b            output projection         [B, V]
 *   probs  = softmax(logits)                                [B, V]
 *   loss   = mean_i −log probs[i, y_i]                      scalar (nats)
 *
 * Phases: rest → for each micro-batch (fetch → forward → loss → backward) → optimizer step → zero_grad.
 * With gradient accumulation over K micro-batches each micro-batch loss is scaled by 1/K before backward,
 * so the accumulated gradient equals the gradient of the mean loss over all K·B samples.
 *
 * This is a single-process step. In a distributed run gradient synchronisation is an additional activity
 * that can overlap backward (per layer or per bucket); it is deliberately not a phase here.
 */
import { Rng, seedFrom } from './rng';

export const VOCAB = ['<bos>', 'the', 'gpu', 'runs', 'hot', '.'] as const;
export const V = VOCAB.length;
export const DIM = 3;
export const BYTES_PER_ELEMENT = 4;

/** Fixed teaching stream of token ids; training pairs are (stream[i] → stream[i + 1]). */
export const STREAM: readonly number[] = [0, 1, 2, 3, 4, 5, 1, 2, 3, 5, 1, 2, 4, 5];

export type Role = 'data' | 'param' | 'grad' | 'opt' | 'act' | 'temp';
export const ROLES: readonly Role[] = ['param', 'grad', 'opt', 'data', 'act', 'temp'];
export type PhaseKind = 'rest' | 'fetch' | 'forward' | 'loss' | 'backward' | 'step' | 'zero_grad';
export type Matrix = number[][];

export interface Params {
  /** Embedding table [V, d]. */
  E: Matrix;
  /** Output projection [d, V]. */
  W: Matrix;
  /** Output bias [1, V]. */
  b: Matrix;
}
export const PARAM_NAMES = ['E', 'W', 'b'] as const;
export type ParamName = (typeof PARAM_NAMES)[number];

export interface StepConfig {
  seed: number;
  /** Samples per micro-batch, 1–4. */
  microBatch: number;
  /** Micro-batches accumulated before one optimizer step, 1–3. */
  accum: number;
  optimizer: 'sgd' | 'adam';
  /** Learning rate, 0.001–1. */
  lr: number;
}
export const DEFAULT_STEP: StepConfig = { seed: 7, microBatch: 2, accum: 2, optimizer: 'adam', lr: 0.1 };

export const ADAM = { beta1: 0.9, beta2: 0.999, eps: 1e-8 } as const;

export interface Tensor {
  name: string;
  role: Role;
  /** Logical shape, e.g. [2, 6]; scalars are []. */
  shape: number[];
  /** Values laid out as rows (a vector or scalar is one row). */
  values: Matrix;
  /** True when the values are integer token ids. */
  ids?: boolean;
}

export interface Phase {
  id: string;
  kind: PhaseKind;
  /** Micro-batch index for fetch / forward / loss / backward; null otherwise. */
  micro: number | null;
  /** Every buffer alive at the end of this phase, with its values at that moment. */
  tensors: Tensor[];
  /** Names created in this phase. */
  created: string[];
  /** Names whose values changed in this phase. */
  updated: string[];
  /** Names that were alive in the previous phase and are released on entering this one. */
  freed: string[];
  /** Elements alive per role. */
  elements: Record<Role, number>;
  /** Total bytes alive: elements × BYTES_PER_ELEMENT. */
  bytes: number;
}

export interface StepTrace {
  cfg: StepConfig;
  phases: Phase[];
  before: Params;
  after: Params;
  /** Unscaled mean loss of each micro-batch, nats. */
  microLoss: number[];
  /** Mean loss over all samples of the step before the update, nats. */
  lossBefore: number;
  /** The same samples evaluated after the update, nats. */
  lossAfter: number;
  /** L2 norm of the accumulated gradient. */
  gradNorm: number;
  /** Largest absolute parameter change. */
  maxDelta: number;
  /** Largest number of bytes alive in any phase, and the phase where it happens. */
  peakBytes: number;
  peakPhase: string;
  /** Bytes alive at rest. */
  restBytes: number;
  /** All (x, y) pairs used, in order. */
  x: number[];
  y: number[];
}

const zeros = (r: number, c: number): Matrix => Array.from({ length: r }, () => new Array<number>(c).fill(0));
const clone = (m: Matrix): Matrix => m.map((r) => r.slice());
const count = (m: Matrix): number => m.reduce((s, r) => s + r.length, 0);

export function normalizeStep(c: StepConfig): StepConfig {
  const int = (v: number, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
  return {
    seed: int(c.seed, 0, 9999, DEFAULT_STEP.seed),
    microBatch: int(c.microBatch, 1, 4, DEFAULT_STEP.microBatch),
    accum: int(c.accum, 1, 3, DEFAULT_STEP.accum),
    optimizer: c.optimizer === 'sgd' ? 'sgd' : 'adam',
    lr: Number.isFinite(c.lr) ? Math.min(1, Math.max(0.001, c.lr)) : DEFAULT_STEP.lr,
  };
}

/** Small seeded initial parameters in (−0.5, 0.5), rounded to 2 decimals so they can be read. */
export function initParams(seed: number): Params {
  const rng = new Rng(seedFrom(seed, 'trainstep.params'));
  const m = (r: number, c: number): Matrix => Array.from({ length: r }, () => Array.from({ length: c }, () => Math.round((rng.next() - 0.5) * 100) / 100));
  return { E: m(V, DIM), W: m(DIM, V), b: zeros(1, V) };
}

/** Deterministic batch: `n` consecutive (x → y) pairs of the stream from a seeded offset, wrapping around. */
export function fetchPairs(seed: number, n: number): { x: number[]; y: number[] } {
  const pairs = STREAM.length - 1;
  const start = new Rng(seedFrom(seed, 'trainstep.data')).int(0, pairs - 1);
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (start + i) % pairs;
    x.push(STREAM[j]);
    y.push(STREAM[j + 1]);
  }
  return { x, y };
}

export interface Forward {
  h: Matrix;
  a: Matrix;
  logits: Matrix;
  probs: Matrix;
}

export function forward(p: Params, x: number[]): Forward {
  const h = x.map((id) => p.E[id].slice());
  const a = h.map((r) => r.map(Math.tanh));
  const logits = a.map((r) => p.b[0].map((bj, j) => bj + r.reduce((s, ak, k) => s + ak * p.W[k][j], 0)));
  const probs = logits.map((r) => {
    const mx = Math.max(...r);
    const e = r.map((z) => Math.exp(z - mx));
    const sum = e.reduce((s, v) => s + v, 0);
    return e.map((v) => v / sum);
  });
  return { h, a, logits, probs };
}

/** Mean cross-entropy over the batch, in nats. */
export function lossOf(p: Params, x: number[], y: number[]): number {
  const { probs } = forward(p, x);
  return -probs.reduce((s, r, i) => s + Math.log(r[y[i]]), 0) / x.length;
}

export interface Backward {
  grads: Params;
  dlogits: Matrix;
  da: Matrix;
  dh: Matrix;
}

/**
 * Analytic gradients of `scale × mean cross-entropy`.
 * dlogits = scale · (probs − onehot(y)) / B; dW = aᵀ·dlogits; db = Σ_i dlogits; da = dlogits·Wᵀ;
 * dh = da ⊙ (1 − a²); dE[x_i] += dh_i.
 */
export function backward(p: Params, x: number[], y: number[], f: Forward, scale = 1): Backward {
  const B = x.length;
  const dlogits = f.probs.map((r, i) => r.map((pj, j) => (scale * (pj - (j === y[i] ? 1 : 0))) / B));
  const dW = zeros(DIM, V);
  const db = zeros(1, V);
  const da = zeros(B, DIM);
  for (let i = 0; i < B; i++)
    for (let j = 0; j < V; j++) {
      db[0][j] += dlogits[i][j];
      for (let k = 0; k < DIM; k++) {
        dW[k][j] += f.a[i][k] * dlogits[i][j];
        da[i][k] += dlogits[i][j] * p.W[k][j];
      }
    }
  const dh = da.map((r, i) => r.map((v, k) => v * (1 - f.a[i][k] ** 2)));
  const dE = zeros(V, DIM);
  for (let i = 0; i < B; i++) for (let k = 0; k < DIM; k++) dE[x[i]][k] += dh[i][k];
  return { grads: { E: dE, W: dW, b: db }, dlogits, da, dh };
}

/** Gradient of the mean loss by central finite differences; used by tests to check `backward`. */
export function numericGrad(p: Params, x: number[], y: number[], eps = 1e-5): Params {
  const out: Params = { E: zeros(V, DIM), W: zeros(DIM, V), b: zeros(1, V) };
  for (const name of PARAM_NAMES) {
    const m = p[name];
    for (let r = 0; r < m.length; r++)
      for (let c = 0; c < m[r].length; c++) {
        const keep = m[r][c];
        m[r][c] = keep + eps;
        const up = lossOf(p, x, y);
        m[r][c] = keep - eps;
        const down = lossOf(p, x, y);
        m[r][c] = keep;
        out[name][r][c] = (up - down) / (2 * eps);
      }
  }
  return out;
}

const SHAPES: Record<ParamName, number[]> = { E: [V, DIM], W: [DIM, V], b: [V] };

/** Run one optimizer step and record every phase. Pure: the same config gives the same trace. */
export function runStep(raw: StepConfig): StepTrace {
  const cfg = normalizeStep(raw);
  const B = cfg.microBatch;
  const K = cfg.accum;
  const params = initParams(cfg.seed);
  const before: Params = { E: clone(params.E), W: clone(params.W), b: clone(params.b) };
  const grads: Params = { E: zeros(V, DIM), W: zeros(DIM, V), b: zeros(1, V) };
  const m: Params = { E: zeros(V, DIM), W: zeros(DIM, V), b: zeros(1, V) };
  const v: Params = { E: zeros(V, DIM), W: zeros(DIM, V), b: zeros(1, V) };
  const data = fetchPairs(cfg.seed, B * K);

  const persistent = (): Tensor[] => [
    ...PARAM_NAMES.map((n): Tensor => ({ name: n, role: 'param', shape: SHAPES[n], values: clone(params[n]) })),
    ...PARAM_NAMES.map((n): Tensor => ({ name: `grad.${n}`, role: 'grad', shape: SHAPES[n], values: clone(grads[n]) })),
    ...(cfg.optimizer === 'adam'
      ? PARAM_NAMES.flatMap((n): Tensor[] => [
          { name: `m.${n}`, role: 'opt', shape: SHAPES[n], values: clone(m[n]) },
          { name: `v.${n}`, role: 'opt', shape: SHAPES[n], values: clone(v[n]) },
        ])
      : []),
  ];

  const phases: Phase[] = [];
  const push = (id: string, kind: PhaseKind, micro: number | null, extra: Tensor[], created: string[], updated: string[]) => {
    const tensors = [...persistent(), ...extra];
    const prev = phases[phases.length - 1];
    const names = new Set(tensors.map((t) => t.name));
    const freed = prev ? prev.tensors.filter((t) => !names.has(t.name)).map((t) => t.name) : [];
    const elements: Record<Role, number> = { data: 0, param: 0, grad: 0, opt: 0, act: 0, temp: 0 };
    for (const t of tensors) elements[t.role] += count(t.values);
    const total = ROLES.reduce((s, r) => s + elements[r], 0);
    phases.push({ id, kind, micro, tensors, created, updated, freed, elements, bytes: total * BYTES_PER_ELEMENT });
  };

  push('rest', 'rest', null, [], [], []);
  const microLoss: number[] = [];
  for (let k = 0; k < K; k++) {
    const x = data.x.slice(k * B, (k + 1) * B);
    const y = data.y.slice(k * B, (k + 1) * B);
    const tx: Tensor = { name: 'x', role: 'data', shape: [B], values: [x], ids: true };
    const ty: Tensor = { name: 'y', role: 'data', shape: [B], values: [y], ids: true };
    push(`m${k}.fetch`, 'fetch', k, [tx, ty], ['x', 'y'], []);
    const f = forward(params, x);
    const acts: Tensor[] = [
      { name: 'h', role: 'act', shape: [B, DIM], values: f.h },
      { name: 'a', role: 'act', shape: [B, DIM], values: f.a },
      { name: 'logits', role: 'act', shape: [B, V], values: f.logits },
    ];
    push(`m${k}.forward`, 'forward', k, [tx, ty, ...acts], ['h', 'a', 'logits'], []);
    const loss = -f.probs.reduce((s, r, i) => s + Math.log(r[y[i]]), 0) / B;
    microLoss.push(loss);
    const lossT: Tensor[] = [
      { name: 'probs', role: 'act', shape: [B, V], values: f.probs },
      { name: 'loss', role: 'temp', shape: [], values: [[loss]] },
    ];
    push(`m${k}.loss`, 'loss', k, [tx, ty, ...acts, ...lossT], ['probs', 'loss'], []);
    const bw = backward(params, x, y, f, 1 / K);
    for (const n of PARAM_NAMES) grads[n] = grads[n].map((r, i) => r.map((g, j) => g + bw.grads[n][i][j]));
    const temps: Tensor[] = [
      { name: 'd.logits', role: 'temp', shape: [B, V], values: bw.dlogits },
      { name: 'd.a', role: 'temp', shape: [B, DIM], values: bw.da },
      { name: 'd.h', role: 'temp', shape: [B, DIM], values: bw.dh },
    ];
    push(`m${k}.backward`, 'backward', k, [tx, ty, ...acts, ...lossT, ...temps], ['d.logits', 'd.a', 'd.h'], PARAM_NAMES.map((n) => `grad.${n}`));
  }

  const gradNorm = Math.sqrt(PARAM_NAMES.reduce((s, n) => s + grads[n].reduce((a, r) => a + r.reduce((b, g) => b + g * g, 0), 0), 0));
  const lossBefore = lossOf(params, data.x, data.y);
  // Optimizer step. The update tensors are temporaries of the step itself.
  const updates: Tensor[] = [];
  let maxDelta = 0;
  for (const n of PARAM_NAMES) {
    const upd = grads[n].map((r, i) =>
      r.map((g, j) => {
        if (cfg.optimizer === 'sgd') return cfg.lr * g;
        m[n][i][j] = ADAM.beta1 * m[n][i][j] + (1 - ADAM.beta1) * g;
        v[n][i][j] = ADAM.beta2 * v[n][i][j] + (1 - ADAM.beta2) * g * g;
        // First step from fresh state: bias correction with t = 1.
        const mhat = m[n][i][j] / (1 - ADAM.beta1);
        const vhat = v[n][i][j] / (1 - ADAM.beta2);
        return (cfg.lr * mhat) / (Math.sqrt(vhat) + ADAM.eps);
      }),
    );
    params[n] = params[n].map((r, i) => r.map((w, j) => w - upd[i][j]));
    for (const r of upd) for (const u of r) maxDelta = Math.max(maxDelta, Math.abs(u));
    updates.push({ name: `update.${n}`, role: 'temp', shape: SHAPES[n], values: upd });
  }
  push('step', 'step', null, updates, updates.map((u) => u.name), [...PARAM_NAMES, ...(cfg.optimizer === 'adam' ? PARAM_NAMES.flatMap((n) => [`m.${n}`, `v.${n}`]) : [])]);
  for (const n of PARAM_NAMES) grads[n] = zeros(grads[n].length, grads[n][0].length);
  push('zero_grad', 'zero_grad', null, [], [], PARAM_NAMES.map((n) => `grad.${n}`));

  const peak = phases.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  return {
    cfg,
    phases,
    before,
    after: params,
    microLoss,
    lossBefore,
    lossAfter: lossOf(params, data.x, data.y),
    gradNorm,
    maxDelta,
    peakBytes: peak.bytes,
    peakPhase: peak.id,
    restBytes: phases[0].bytes,
    x: data.x,
    y: data.y,
  };
}
