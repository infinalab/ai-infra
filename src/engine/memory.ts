/**
 * Teaching estimator of per-device training memory (spec §7.3).
 *
 * Everything here is an editable model, not a measurement: every term is a product of the inputs,
 * and the inputs state their own simplifications. All sizes are in bytes unless a name says otherwise;
 * GB is 1e9 bytes and GiB is 2^30 bytes.
 *
 * What is modelled
 * - persistent model state: working weights, gradients, optional FP32 master weights, optimizer moments;
 * - how DDP / ZeRO-1 / ZeRO-2 / ZeRO-3 replicate or shard each of those over a sharding group of size D;
 * - activations kept for backward, with activation recomputation modelled as "keep boundaries, recompute segments";
 * - the transient full parameters (and full local gradients) of the unit being computed under sharding;
 * - communication buffers and allocator reserve as explicit inputs;
 * - an optional uniform TP / PP split applied only to the items it applies to.
 *
 * What is not modelled: uneven shards, fragmentation beyond the reserve fraction, framework overhead,
 * in-flight micro-batches of a pipeline schedule, and inference-only state such as a KV cache.
 */

export type ShardMode = 'ddp' | 'zero1' | 'zero2' | 'zero3';
export type OptimizerKind = 'adam' | 'sgdm' | 'sgd';

export interface MemoryInput {
  /** P: number of scalar parameters of the whole model. Bounded to [1, 1e12]. */
  params: number;
  /** Bytes per parameter of the working weights used by forward / backward (2 = 16-bit, 4 = 32-bit). */
  weightBytes: number;
  /** Bytes per parameter of the gradient buffer. */
  gradBytes: number;
  /** Whether a separate FP32 master copy of the weights exists (4 bytes per parameter). */
  master: boolean;
  optimizer: OptimizerKind;
  /** Bytes per parameter of ONE optimizer moment (Adam keeps two, SGD with momentum one, plain SGD none). */
  optBytes: number;
  mode: ShardMode;
  /** D: size of the group over which model state is sharded (the data-parallel group). Integer ≥ 1. */
  group: number;
  /** Number of transformer layers (uniform layers assumed). */
  layers: number;
  /** Hidden size (values per token at a layer boundary). */
  hidden: number;
  /** Sequence length in tokens. */
  seqLen: number;
  /** Micro-batch: sequences processed by one device in one forward / backward. */
  microBatch: number;
  /** Gradient-accumulation steps per optimizer step. Does not change memory; changes tokens per optimizer step. */
  accum: number;
  /** Bytes per stored activation value. */
  actBytes: number;
  /**
   * Simplified multiplier: how many hidden-sized vectors per token one layer keeps for backward
   * (attention and MLP intermediates lumped together). A teaching knob, not a property of any real model.
   */
  actMult: number;
  /** Activation recomputation on / off. */
  recompute: boolean;
  /** k: with recomputation, keep only the boundary activation of every k-th layer and recompute inside each k-layer segment. */
  recomputeEvery: number;
  /** Largest unit gathered at once under ZeRO-3, as a fraction (0–1] of the parameters held per device group. */
  gatherFraction: number;
  /** Communication buffers (send / receive workspace), bytes per device. */
  commBytes: number;
  /** Allocator reserve as a fraction (0–1) of everything else at peak. */
  reserveFraction: number;
  /** Tensor-parallel degree used for the uniform-split approximation (1 = off). */
  tp: number;
  /** Pipeline-parallel degree used for the uniform-split approximation (1 = off). */
  pp: number;
  /** Capacity of the fictional "Teaching GPU", bytes. */
  capacityBytes: number;
}

export const GB = 1e9;
export const GIB = 2 ** 30;
export const toGB = (b: number): number => b / GB;
export const toGiB = (b: number): number => b / GIB;

/** Ratio of backward to forward compute used to turn "extra forward" into a share of a step. A stated assumption. */
export const BACKWARD_TO_FORWARD = 2;

/** The teaching configuration of spec §7.3: 2 + 2 + 4 + 8 = 16 bytes per parameter. */
export const DEFAULT_MEMORY: MemoryInput = {
  params: 7e9,
  weightBytes: 2,
  gradBytes: 2,
  master: true,
  optimizer: 'adam',
  optBytes: 4,
  mode: 'ddp',
  group: 8,
  layers: 32,
  hidden: 4096,
  seqLen: 2048,
  microBatch: 4,
  accum: 1,
  actBytes: 2,
  actMult: 16,
  recompute: false,
  recomputeEvery: 4,
  gatherFraction: 0.05,
  commBytes: 1e9,
  reserveFraction: 0.1,
  tp: 1,
  pp: 1,
  capacityBytes: 80e9,
};

export const MOMENTS: Record<OptimizerKind, number> = { adam: 2, sgdm: 1, sgd: 0 };

export interface Components {
  /** Working weights resident on the device. */
  weights: number;
  /** Gradient buffer resident on the device. */
  grads: number;
  /** FP32 master weights resident on the device (0 if none). */
  master: number;
  /** Optimizer moments resident on the device. */
  optimizer: number;
  /** Activations kept for backward at the activation peak. */
  activations: number;
  /** Extra full working weights of the unit being computed (ZeRO-3 all-gather), beyond the local shard. */
  gatherParams: number;
  /** Extra full local gradient of the unit before reduce-scatter (ZeRO-2 / ZeRO-3), beyond the local shard. */
  gatherGrads: number;
  /** Communication buffers. */
  comm: number;
  /** Allocator reserve. */
  reserve: number;
}

export interface ActivationModel {
  /** Layers whose activations live on one device (layers / pp, rounded up). */
  layersPerDevice: number;
  /** Bytes of one layer's full set of kept activations. */
  perLayerBytes: number;
  /** Bytes of one boundary activation (micro-batch × sequence × hidden values). */
  boundaryBytes: number;
  /** Boundary activations stored (0 without recomputation). */
  boundariesKept: number;
  /** Layers whose full activations are alive at the peak. */
  liveLayers: number;
  /** Layers run forward a second time, as a fraction of one forward pass. */
  extraForwardFraction: number;
  /** The same cost as a fraction of a whole step (forward + backward), using BACKWARD_TO_FORWARD. */
  extraStepFraction: number;
}

/** One device's view of the unit (largest gathered layer) at three moments. Bytes. */
export interface LifecycleRow {
  moment: 'rest' | 'compute' | 'after';
  /** Working weights of the unit present on the device. */
  unitWeights: number;
  /** Gradient of the unit present on the device. */
  unitGrads: number;
}

export interface MemoryResult {
  input: MemoryInput;
  /** Parameters that the uniform TP / PP split leaves in one device group: P / (tp · pp). */
  paramsPerGroup: number;
  /** Bytes per parameter of the four model-state items. */
  perParam: { weights: number; grads: number; master: number; optimizer: number; total: number };
  /** Bytes per parameter that every device keeps in full, and bytes per parameter that are divided by D. */
  replicatedPerParam: number;
  shardedPerParam: number;
  components: Components;
  /** weights + grads + master + optimizer. */
  persistent: number;
  /** activations + gather buffers + communication buffers. */
  transientPeak: number;
  /** persistent + transientPeak + reserve. */
  totalPeak: number;
  fits: boolean;
  /** capacity − totalPeak; negative when it does not fit. */
  headroom: number;
  /** Size of a file holding only the working-precision weights of the whole model: P × weightBytes. */
  weightsFileBytes: number;
  activation: ActivationModel;
  /** Sequence tokens one device contributes to one optimizer step: microBatch × seqLen × accum. */
  tokensPerStepPerDevice: number;
  lifecycle: LifecycleRow[];
}

const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const clampInt = (v: number, lo: number, hi: number): number => Math.round(clamp(v, lo, hi));

/** Bring every input into its supported range. The estimator never sees values outside these bounds. */
export function normalizeMemory(i: MemoryInput): MemoryInput {
  return {
    params: clamp(i.params, 1, 1e12),
    weightBytes: clamp(i.weightBytes, 1, 8),
    gradBytes: clamp(i.gradBytes, 1, 8),
    master: !!i.master,
    optimizer: i.optimizer in MOMENTS ? i.optimizer : 'adam',
    optBytes: clamp(i.optBytes, 1, 8),
    mode: (['ddp', 'zero1', 'zero2', 'zero3'] as const).includes(i.mode) ? i.mode : 'ddp',
    group: clampInt(i.group, 1, 4096),
    layers: clampInt(i.layers, 1, 1024),
    hidden: clampInt(i.hidden, 1, 65536),
    seqLen: clampInt(i.seqLen, 1, 1 << 20),
    microBatch: clampInt(i.microBatch, 1, 4096),
    accum: clampInt(i.accum, 1, 4096),
    actBytes: clamp(i.actBytes, 1, 8),
    actMult: clamp(i.actMult, 1, 256),
    recompute: !!i.recompute,
    recomputeEvery: clampInt(i.recomputeEvery, 1, 1024),
    gatherFraction: clamp(i.gatherFraction, 0, 1),
    commBytes: clamp(i.commBytes, 0, 1e13),
    reserveFraction: clamp(i.reserveFraction, 0, 1),
    tp: clampInt(i.tp, 1, 64),
    pp: clampInt(i.pp, 1, 64),
    capacityBytes: clamp(i.capacityBytes, 1e6, 1e13),
  };
}

/**
 * Ideal persistent model state per device in bytes for a model with `p` parameters:
 * `replicated · p + sharded · p / D`. With 2 / 2 / 4 / 8 bytes this is 16P (DDP), 4P + 12P/D (ZeRO-1),
 * 2P + 14P/D (ZeRO-2) and 16P/D (ZeRO-3).
 */
export function persistentSplit(i: Pick<MemoryInput, 'weightBytes' | 'gradBytes' | 'master' | 'optimizer' | 'optBytes' | 'mode'>): { replicated: number; sharded: number; weights: number; grads: number; master: number; optimizer: number } {
  const weights = i.weightBytes;
  const grads = i.gradBytes;
  const master = i.master ? 4 : 0;
  const optimizer = MOMENTS[i.optimizer] * i.optBytes;
  const k = master + optimizer;
  const replicated = i.mode === 'ddp' ? weights + grads + k : i.mode === 'zero1' ? weights + grads : i.mode === 'zero2' ? weights : 0;
  return { replicated, sharded: weights + grads + k - replicated, weights, grads, master, optimizer };
}

/** Activation model of one device. See `MemoryInput.recomputeEvery` and `actMult`. */
export function activationModel(i: MemoryInput): ActivationModel & { bytes: number } {
  const layersPerDevice = Math.ceil(i.layers / i.pp);
  const boundaryBytes = i.microBatch * i.seqLen * i.hidden * i.actBytes;
  const perLayerBytes = boundaryBytes * i.actMult;
  if (!i.recompute) {
    return { layersPerDevice, perLayerBytes, boundaryBytes, boundariesKept: 0, liveLayers: layersPerDevice, extraForwardFraction: 0, extraStepFraction: 0, bytes: layersPerDevice * perLayerBytes };
  }
  // Segments of k layers. The first forward keeps only each segment's input (a boundary). The last segment
  // is kept in full because backward starts there; every earlier segment is run forward again when backward reaches it.
  const k = Math.min(i.recomputeEvery, layersPerDevice);
  const segments = Math.ceil(layersPerDevice / k);
  const lastSegment = layersPerDevice - k * (segments - 1);
  const liveLayers = Math.max(k, lastSegment);
  const recomputed = layersPerDevice - lastSegment;
  const extraForwardFraction = recomputed / layersPerDevice;
  return {
    layersPerDevice,
    perLayerBytes,
    boundaryBytes,
    boundariesKept: segments,
    liveLayers,
    extraForwardFraction,
    extraStepFraction: extraForwardFraction / (1 + BACKWARD_TO_FORWARD),
    bytes: segments * boundaryBytes + liveLayers * perLayerBytes,
  };
}

/** Estimate per-device memory. Pure and deterministic. */
export function estimateMemory(raw: MemoryInput): MemoryResult {
  const i = normalizeMemory(raw);
  const D = i.group;
  // Uniform-split approximation: TP and PP divide the parameters (and with them gradients and optimizer
  // state) held by one device group. They do NOT divide the micro-batch, the communication buffers or the reserve.
  const p = i.params / (i.tp * i.pp);
  const s = persistentSplit(i);
  const share = (bytesPerParam: number, sharded: boolean): number => (bytesPerParam * p) / (sharded ? D : 1);
  const weights = share(s.weights, i.mode === 'zero3');
  const grads = share(s.grads, i.mode === 'zero2' || i.mode === 'zero3');
  const master = share(s.master, i.mode !== 'ddp');
  const optimizer = share(s.optimizer, i.mode !== 'ddp');
  const act = activationModel(i);
  // The unit being computed needs its full working weights on every device. The local shard is already
  // counted in `weights`, so the extra is the other (D − 1)/D of the unit.
  const unit = i.gatherFraction * p;
  const away = 1 - 1 / D;
  const gatherParams = i.mode === 'zero3' ? unit * s.weights * away : 0;
  // Backward produces the full local gradient of the unit before it is reduced to a shard.
  const gatherGrads = i.mode === 'zero2' || i.mode === 'zero3' ? unit * s.grads * away : 0;
  const persistent = weights + grads + master + optimizer;
  const transientPeak = act.bytes + gatherParams + gatherGrads + i.commBytes;
  const reserve = i.reserveFraction * (persistent + transientPeak);
  const totalPeak = persistent + transientPeak + reserve;
  const { bytes: activations, ...activation } = act;
  const wRest = (unit * s.weights) / (i.mode === 'zero3' ? D : 1);
  const gRest = (unit * s.grads) / (i.mode === 'zero2' || i.mode === 'zero3' ? D : 1);
  return {
    input: i,
    paramsPerGroup: p,
    perParam: { weights: s.weights, grads: s.grads, master: s.master, optimizer: s.optimizer, total: s.replicated + s.sharded },
    replicatedPerParam: s.replicated,
    shardedPerParam: s.sharded,
    components: { weights, grads, master, optimizer, activations, gatherParams, gatherGrads, comm: i.commBytes, reserve },
    persistent,
    transientPeak,
    totalPeak,
    fits: totalPeak <= i.capacityBytes,
    headroom: i.capacityBytes - totalPeak,
    weightsFileBytes: i.params * s.weights,
    activation,
    tokensPerStepPerDevice: i.microBatch * i.seqLen * i.accum,
    lifecycle: [
      { moment: 'rest', unitWeights: wRest, unitGrads: gRest },
      { moment: 'compute', unitWeights: unit * s.weights, unitGrads: unit * s.grads },
      { moment: 'after', unitWeights: wRest, unitGrads: gRest },
    ],
  };
}
