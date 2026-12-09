/**
 * Capacity and efficiency estimates. Everything here is arithmetic on stated assumptions, for the
 * fictional "Teaching GPU"; none of it is a measurement of real hardware.
 */

/**
 * Rough training compute of a dense Transformer: F ≈ 6 · P · T FLOPs
 * (about 2P per token for the forward pass and about twice that for the backward pass).
 * Limits: counts only the parameter-proportional matrix work; drops the context-length-dependent
 * attention term, so it under-counts long sequences; P is meant as the non-embedding parameter count;
 * it does not apply unchanged to MoE (only the active parameters work on a token) or to arbitrary models.
 * @param params P, parameter count
 * @param tokens T, training tokens processed (sequence slots that go through the model)
 * @returns FLOPs
 */
export function trainFlops6PT(params: number, tokens: number): number {
  return 6 * Math.max(0, params) * Math.max(0, tokens);
}

/** Model FLOPs per trained token under the same approximation: 6P. */
export const modelFlopsPerToken = (params: number) => 6 * Math.max(0, params);

export interface MfuInput {
  /** P, parameter count. */
  params: number;
  /** Observed training throughput, tokens/s (the same token definition as T above: slots through the model). */
  tokensPerSec: number;
  gpus: number;
  /** Stated peak of ONE device at the precision the training actually uses, FLOP/s. */
  peakFlopsPerGpu: number;
  /**
   * Share of the forward pass that is executed a second time (activation recomputation / rematerialisation), 0..1.
   * It changes hardware FLOPs, not model FLOPs.
   */
  recomputeFraction?: number;
}
export interface MfuResult {
  /** 6P · tokens/s, FLOP/s. */
  modelFlopsPerSec: number;
  /** GPUs · peak, FLOP/s. */
  peakFlopsPerSec: number;
  /** Model FLOPs utilisation = modelFlopsPerSec / peakFlopsPerSec. Not the device "GPU utilization" counter. */
  mfu: number;
  /** Hardware FLOPs utilisation: also counts the recomputed forward work. Equal to mfu only when nothing is recomputed. */
  hfu: number;
}

/**
 * MFU = (model FLOPs per token × observed tokens/s) / (GPU count × stated peak FLOP/s).
 * The model-FLOP convention here is 6P per token. A device-level "GPU utilization" counter only says
 * that some kernel was running during the sampling window; it can read 100% at a low MFU.
 */
export function mfu(i: MfuInput): MfuResult {
  const model = modelFlopsPerToken(i.params) * Math.max(0, i.tokensPerSec);
  const peak = Math.max(1, i.gpus) * Math.max(1, i.peakFlopsPerGpu);
  const re = Math.min(1, Math.max(0, i.recomputeFraction ?? 0));
  // Forward is 2P of the 6P; recomputing a share `re` of it adds 2P·re hardware FLOPs per token.
  const hardware = model * (1 + (2 * re) / 6);
  return { modelFlopsPerSec: model, peakFlopsPerSec: peak, mfu: model / peak, hfu: hardware / peak };
}

export type ScalingMode = 'strong' | 'weak';
export interface ScalingInput {
  mode: ScalingMode;
  /**
   * strong: GLOBAL batch in tokens per optimizer step, fixed; each of n devices gets tokens/n.
   * weak:   PER-DEVICE batch in tokens per optimizer step, fixed; the global batch is n × this.
   */
  batchTokens: number;
  /** Compute time per token on one device, ms/token (forward + backward). */
  computeMsPerToken: number;
  /** Per-step time that does not shrink with the per-device batch: optimizer update, launch overhead, ms. */
  fixedMs: number;
  /** Gradient bytes synchronised per step. */
  gradBytes: number;
  /** Link bandwidth, bytes/s. */
  bandwidth: number;
  /** Latency per ring hop, ms. */
  latencyMs: number;
  /** Share of the communication hidden behind backward, 0..1. */
  overlap: number;
}
export interface ScalingPoint {
  gpus: number;
  /** Tokens per optimizer step over all devices. */
  globalBatchTokens: number;
  perDeviceTokens: number;
  computeMs: number;
  fixedMs: number;
  /** Communication that is not hidden behind compute, ms. */
  exposedCommMs: number;
  stepMs: number;
  tokensPerSec: number;
  /**
   * strong: step(1)/step(n) — how much faster the SAME global batch is processed.
   * weak:   throughput(n)/throughput(1) — how much more work is done per second (scaled speedup).
   */
  speedup: number;
  /** speedup / n. */
  efficiency: number;
}

/**
 * Communication of one gradient synchronisation over n devices, ms. Teaching model of a ring all-reduce:
 * 2(n−1) hops, each paying the latency, moving 2(n−1)/n of the buffer in total per device.
 */
export function ringCommMs(gradBytes: number, n: number, bandwidth: number, latencyMs: number): number {
  if (n <= 1) return 0;
  return 2 * (n - 1) * latencyMs + ((gradBytes * 2 * (n - 1)) / n / Math.max(1, bandwidth)) * 1000;
}

/** One point of the scaling model. Step time is the sum of three explicit components. */
export function scalingPoint(i: ScalingInput, gpus: number): ScalingPoint {
  const n = Math.max(1, Math.round(gpus));
  const perDevice = i.mode === 'strong' ? i.batchTokens / n : i.batchTokens;
  const global = perDevice * n;
  const computeMs = perDevice * i.computeMsPerToken;
  const exposed = ringCommMs(i.gradBytes, n, i.bandwidth, i.latencyMs) * (1 - Math.min(1, Math.max(0, i.overlap)));
  const stepMs = computeMs + i.fixedMs + exposed;
  return { gpus: n, globalBatchTokens: global, perDeviceTokens: perDevice, computeMs, fixedMs: i.fixedMs, exposedCommMs: exposed, stepMs, tokensPerSec: global / (stepMs / 1000), speedup: 1, efficiency: 1 };
}

/**
 * Speedup and efficiency against one device, for one mode at a time. Strong and weak scaling answer
 * different questions and are never combined into one curve.
 */
export function scalingCurve(i: ScalingInput, gpuCounts: number[]): ScalingPoint[] {
  const base = scalingPoint(i, 1);
  return gpuCounts.slice(0, 64).map((g) => {
    const p = scalingPoint(i, g);
    const speedup = i.mode === 'strong' ? base.stepMs / p.stepMs : p.tokensPerSec / base.tokensPerSec;
    return { ...p, speedup, efficiency: speedup / p.gpus };
  });
}

export interface CostResult {
  /** Wall-clock hours to process `tokens` at `tokensPerSec`. */
  hours: number;
  gpuHours: number;
  /** price × GPU hours, in the user's currency. Excludes storage, network, CPU, and any idle or failed time. */
  cost: number;
}
/** GPU-hour cost from a user-entered price. Nothing here is a real price. */
export function gpuCost(tokens: number, tokensPerSec: number, gpus: number, pricePerGpuHour: number): CostResult {
  const hours = tokensPerSec > 0 ? Math.max(0, tokens) / tokensPerSec / 3600 : Infinity;
  const gpuHours = hours * Math.max(1, gpus);
  return { hours, gpuHours, cost: gpuHours * Math.max(0, pricePerGpuHour) };
}
