import { describe, expect, it } from 'vitest';
import { DEFAULT_MEMORY, activationModel, estimateMemory, normalizeMemory, toGB, toGiB, type MemoryInput, type ShardMode } from '@/engine/memory';
import { ADAM, DEFAULT_STEP, PARAM_NAMES, backward, fetchPairs, forward, initParams, lossOf, numericGrad, runStep, type Params } from '@/engine/trainstep';
import { incident } from '@/incidents/i4';

const P = 7e9;
const est = (patch: Partial<MemoryInput>) => estimateMemory({ ...DEFAULT_MEMORY, ...patch });
const MODES: ShardMode[] = ['ddp', 'zero1', 'zero2', 'zero3'];

describe('memory estimator: persistent model state (spec 7.3)', () => {
  it('teaching configuration is 16 bytes per parameter and 112e9 bytes for 7B under DDP', () => {
    const r = est({ mode: 'ddp' });
    expect(r.perParam).toEqual({ weights: 2, grads: 2, master: 4, optimizer: 8, total: 16 });
    expect(r.persistent).toBe(112e9);
    expect(toGB(r.persistent)).toBe(112);
    expect(toGiB(r.persistent)).toBeCloseTo(104.308, 3);
    expect(r.weightsFileBytes).toBe(14e9);
  });

  it('ZeRO stages follow 4P + 12P/D, 2P + 14P/D and 16P/D', () => {
    for (const D of [1, 2, 8, 64, 512]) {
      expect(est({ mode: 'ddp', group: D }).persistent).toBeCloseTo(16 * P, 0);
      expect(est({ mode: 'zero1', group: D }).persistent).toBeCloseTo(4 * P + (12 * P) / D, 0);
      expect(est({ mode: 'zero2', group: D }).persistent).toBeCloseTo(2 * P + (14 * P) / D, 0);
      expect(est({ mode: 'zero3', group: D }).persistent).toBeCloseTo((16 * P) / D, 0);
    }
  });

  it('every stage returns to 16P at D = 1, with no gather transient', () => {
    for (const mode of MODES) {
      const r = est({ mode, group: 1 });
      expect(r.persistent).toBe(16 * P);
      expect(r.components.gatherParams).toBe(0);
      expect(r.components.gatherGrads).toBe(0);
      expect(r.totalPeak).toBe(est({ mode: 'ddp', group: 1 }).totalPeak);
    }
  });

  it('replicated + sharded bytes per parameter always add up to the per-parameter total', () => {
    for (const mode of MODES)
      for (const optimizer of ['adam', 'sgdm', 'sgd'] as const)
        for (const master of [true, false]) {
          const r = est({ mode, optimizer, master, weightBytes: 4, gradBytes: 4 });
          expect(r.replicatedPerParam + r.shardedPerParam).toBe(r.perParam.total);
          expect(r.perParam.total).toBe(4 + 4 + (master ? 4 : 0) + { adam: 8, sgdm: 4, sgd: 0 }[optimizer]);
          expect(r.persistent).toBeCloseTo(r.replicatedPerParam * P + (r.shardedPerParam * P) / 8, 0);
        }
  });

  it('components add up, and peak = persistent + transient + reserve', () => {
    for (const mode of MODES) {
      const r = est({ mode, recompute: mode === 'zero2' });
      const c = r.components;
      expect(c.weights + c.grads + c.master + c.optimizer).toBeCloseTo(r.persistent, 0);
      expect(c.activations + c.gatherParams + c.gatherGrads + c.comm).toBeCloseTo(r.transientPeak, 0);
      expect(c.reserve).toBeCloseTo(0.1 * (r.persistent + r.transientPeak), 0);
      expect(r.totalPeak).toBeCloseTo(r.persistent + r.transientPeak + c.reserve, 0);
      expect(r.fits).toBe(r.totalPeak <= r.input.capacityBytes);
      expect(r.headroom).toBeCloseTo(r.input.capacityBytes - r.totalPeak, 0);
    }
  });

  it('more sharding never raises persistent state, for any D', () => {
    for (const D of [1, 2, 3, 16]) {
      const p = MODES.map((mode) => est({ mode, group: D }).persistent);
      expect(p[0]).toBeGreaterThanOrEqual(p[1]);
      expect(p[1]).toBeGreaterThanOrEqual(p[2]);
      expect(p[2]).toBeGreaterThanOrEqual(p[3]);
    }
  });
});

describe('memory estimator: transients, activations, TP / PP', () => {
  it('ZeRO-3 gather adds the non-local part of the unit; DDP and ZeRO-1 gather nothing', () => {
    const r = est({ mode: 'zero3', group: 8, gatherFraction: 0.25 });
    expect(r.components.gatherParams).toBeCloseTo(0.25 * P * 2 * (7 / 8), 0);
    expect(r.components.gatherGrads).toBeCloseTo(0.25 * P * 2 * (7 / 8), 0);
    expect(est({ mode: 'zero2', gatherFraction: 0.25 }).components.gatherParams).toBe(0);
    expect(est({ mode: 'zero2', gatherFraction: 0.25 }).components.gatherGrads).toBeGreaterThan(0);
    for (const mode of ['ddp', 'zero1'] as const) {
      expect(est({ mode }).components.gatherParams).toBe(0);
      expect(est({ mode }).components.gatherGrads).toBe(0);
    }
    // While the unit is computed, a device holds the whole unit in every mode.
    for (const mode of MODES) expect(est({ mode, gatherFraction: 0.25 }).lifecycle[1].unitWeights).toBeCloseTo(0.25 * P * 2, 0);
    expect(r.lifecycle[0].unitWeights).toBeCloseTo((0.25 * P * 2) / 8, 0);
    expect(r.lifecycle[2]).toEqual({ ...r.lifecycle[0], moment: 'after' });
  });

  it('gathering the whole model at once under ZeRO-3 costs almost a full copy of the weights', () => {
    const r = est({ mode: 'zero3', group: 64, gatherFraction: 1 });
    expect(r.components.weights + r.components.gatherParams).toBeCloseTo(2 * P, 0);
  });

  it('activations scale with micro-batch, not with accumulation', () => {
    const a = est({ microBatch: 4, accum: 1 });
    const b = est({ microBatch: 1, accum: 4 });
    expect(b.components.activations).toBeCloseTo(a.components.activations / 4, 0);
    expect(b.tokensPerStepPerDevice).toBe(a.tokensPerStepPerDevice);
    expect(b.persistent).toBe(a.persistent);
    expect(a.components.activations).toBe(4 * 2048 * 4096 * 2 * 16 * 32);
  });

  it('recomputation keeps boundaries plus one segment and reports its extra forward work', () => {
    const off = activationModel(normalizeMemory({ ...DEFAULT_MEMORY }));
    expect(off.extraForwardFraction).toBe(0);
    const on = activationModel(normalizeMemory({ ...DEFAULT_MEMORY, recompute: true, recomputeEvery: 4 }));
    expect(on.boundariesKept).toBe(8);
    expect(on.liveLayers).toBe(4);
    expect(on.bytes).toBe(8 * on.boundaryBytes + 4 * on.perLayerBytes);
    expect(on.extraForwardFraction).toBeCloseTo(28 / 32, 12);
    expect(on.extraStepFraction).toBeCloseTo(28 / 32 / 3, 12);
    expect(on.bytes).toBeLessThan(off.bytes);
    // One segment covering all layers recomputes nothing and saves nothing.
    const whole = activationModel(normalizeMemory({ ...DEFAULT_MEMORY, recompute: true, recomputeEvery: 32 }));
    expect(whole.extraForwardFraction).toBe(0);
    expect(whole.bytes).toBeGreaterThanOrEqual(off.bytes);
    // Smaller segments: less memory, more recomputation.
    const k2 = activationModel(normalizeMemory({ ...DEFAULT_MEMORY, recompute: true, recomputeEvery: 2 }));
    const k8 = activationModel(normalizeMemory({ ...DEFAULT_MEMORY, recompute: true, recomputeEvery: 8 }));
    expect(k2.extraForwardFraction).toBeGreaterThan(k8.extraForwardFraction);
  });

  it('TP / PP divide model state but not the micro-batch, buffers or the weights file', () => {
    const base = est({});
    const tp = est({ tp: 4 });
    expect(tp.persistent).toBeCloseTo(base.persistent / 4, 0);
    expect(tp.components.activations).toBe(base.components.activations);
    expect(tp.components.comm).toBe(base.components.comm);
    expect(tp.weightsFileBytes).toBe(base.weightsFileBytes);
    const pp = est({ pp: 4 });
    expect(pp.persistent).toBeCloseTo(base.persistent / 4, 0);
    expect(pp.components.activations).toBeCloseTo(base.components.activations / 4, 0);
    expect(pp.totalPeak).toBeGreaterThan(base.totalPeak / 4);
  });

  it('out-of-range inputs are clamped and the default breakdown has no inference cache', () => {
    const r = estimateMemory({ ...DEFAULT_MEMORY, params: 1e30, group: 0, layers: -5, reserveFraction: 9, microBatch: NaN });
    expect(r.input.params).toBe(1e12);
    expect(r.input.group).toBe(1);
    expect(r.input.layers).toBe(1);
    expect(r.input.reserveFraction).toBe(1);
    expect(r.input.microBatch).toBe(1);
    expect(Number.isFinite(r.totalPeak)).toBe(true);
    expect(Object.keys(est({}).components).some((k) => /kv|cache/i.test(k))).toBe(false);
  });
});

describe('toy training step', () => {
  const flat = (p: Params) => PARAM_NAMES.flatMap((n) => p[n].flat());

  it('analytic gradients match central finite differences', () => {
    for (const seed of [1, 7, 42]) {
      const p = initParams(seed);
      const { x, y } = fetchPairs(seed, 4);
      const g = flat(backward(p, x, y, forward(p, x)).grads);
      const n = flat(numericGrad(p, x, y));
      expect(g.length).toBe(6 * 3 + 3 * 6 + 6);
      g.forEach((v, i) => expect(v).toBeCloseTo(n[i], 7));
      expect(Math.max(...g.map(Math.abs))).toBeGreaterThan(1e-3);
    }
  });

  it('softmax rows sum to 1 and the loss is the mean negative log-likelihood', () => {
    const p = initParams(3);
    const { x, y } = fetchPairs(3, 3);
    const f = forward(p, x);
    for (const r of f.probs) expect(r.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 12);
    expect(lossOf(p, x, y)).toBeCloseTo(-(Math.log(f.probs[0][y[0]]) + Math.log(f.probs[1][y[1]]) + Math.log(f.probs[2][y[2]])) / 3, 12);
  });

  it('accumulated gradient over K micro-batches equals the gradient of the full-batch mean loss', () => {
    const t = runStep({ ...DEFAULT_STEP, microBatch: 2, accum: 3, optimizer: 'sgd' });
    const p = initParams(t.cfg.seed);
    const full = flat(backward(p, t.x, t.y, forward(p, t.x)).grads);
    const lastBackward = t.phases.filter((ph) => ph.kind === 'backward').at(-1)!;
    const acc = lastBackward.tensors.filter((x) => x.role === 'grad').flatMap((x) => x.values.flat());
    acc.forEach((v, i) => expect(v).toBeCloseTo(full[i], 12));
    expect(t.lossBefore).toBeCloseTo(t.microLoss.reduce((s, v) => s + v, 0) / 3, 12);
  });

  it('SGD moves each parameter by −lr × gradient; the first Adam step moves by about lr × sign(gradient)', () => {
    const sgd = runStep({ ...DEFAULT_STEP, optimizer: 'sgd', lr: 0.5 });
    const p = initParams(sgd.cfg.seed);
    const g = flat(backward(p, sgd.x, sgd.y, forward(p, sgd.x)).grads);
    const d = flat(sgd.after).map((v, i) => v - flat(sgd.before)[i]);
    d.forEach((v, i) => expect(v).toBeCloseTo(-0.5 * g[i], 12));
    expect(sgd.lossAfter).toBeLessThan(sgd.lossBefore);

    const adam = runStep({ ...DEFAULT_STEP, optimizer: 'adam', lr: 0.1 });
    const da = flat(adam.after).map((v, i) => v - flat(adam.before)[i]);
    da.forEach((v, i) => {
      if (Math.abs(g[i]) > 1e-4) expect(v).toBeCloseTo(-0.1 * Math.sign(g[i]), 4);
      else if (g[i] === 0) expect(v).toBe(0);
    });
    const step = adam.phases.find((ph) => ph.kind === 'step')!;
    const m = step.tensors.filter((x) => x.name.startsWith('m.')).flatMap((x) => x.values.flat());
    m.forEach((v, i) => expect(v).toBeCloseTo((1 - ADAM.beta1) * g[i], 12));
  });

  it('buffers appear and are freed in the stated phases', () => {
    const t = runStep(DEFAULT_STEP);
    expect(t.phases.map((p) => p.kind)).toEqual(['rest', 'fetch', 'forward', 'loss', 'backward', 'fetch', 'forward', 'loss', 'backward', 'step', 'zero_grad']);
    const rest = t.phases[0];
    expect(rest.elements.act + rest.elements.temp + rest.elements.data).toBe(0);
    expect(rest.elements.param).toBe(42);
    expect(rest.elements.grad).toBe(42);
    expect(rest.elements.opt).toBe(84);
    expect(runStep({ ...DEFAULT_STEP, optimizer: 'sgd' }).phases[0].elements.opt).toBe(0);
    // Activations of micro-batch 0 are gone once micro-batch 1 is fetched.
    expect(t.phases[5].freed).toEqual(expect.arrayContaining(['h', 'a', 'logits', 'probs', 'd.logits']));
    expect(t.phases[5].elements.act).toBe(0);
    expect(t.peakPhase).toMatch(/backward$/);
    expect(t.peakBytes).toBeGreaterThan(t.restBytes);
    const last = t.phases.at(-1)!;
    expect(last.tensors.filter((x) => x.role === 'grad').flatMap((x) => x.values.flat()).every((v) => v === 0)).toBe(true);
    expect(last.bytes).toBe(t.restBytes);
    // Gradients after the first backward are non-zero and carried into the second micro-batch.
    expect(t.phases[4].tensors.find((x) => x.name === 'grad.W')!.values.flat().some((v) => v !== 0)).toBe(true);
    expect(t.phases[6].tensors.find((x) => x.name === 'grad.W')!.values).toEqual(t.phases[4].tensors.find((x) => x.name === 'grad.W')!.values);
  });

  it('is deterministic and bounded', () => {
    expect(runStep(DEFAULT_STEP)).toEqual(runStep(DEFAULT_STEP));
    const t = runStep({ seed: 1e9, microBatch: 99, accum: 99, optimizer: 'adam', lr: 50 });
    expect(t.cfg).toMatchObject({ microBatch: 4, accum: 3, lr: 1, seed: 9999 });
    expect(t.phases.length).toBe(3 + 4 * 3);
  });
});

describe('incident 4', () => {
  it('baseline does not fit although the weights file would', () => {
    const b = incident.baseline();
    expect(b.resolved).toBe(false);
    const r = estimateMemory(DEFAULT_MEMORY);
    expect(r.weightsFileBytes).toBeLessThan(r.input.capacityBytes);
    expect(r.persistent).toBeGreaterThan(r.input.capacityBytes);
  });

  it('fixes are decided by the engine: at least one resolves, at least one does not, and each changes the result', () => {
    const base = incident.baseline();
    const out = incident.fixes.map((f) => f.run());
    expect(out.some((o) => o.resolved)).toBe(true);
    expect(out.some((o) => !o.resolved)).toBe(true);
    for (const o of out) expect(o.metrics.map((m) => m.value)).not.toEqual(base.metrics.map((m) => m.value));
    expect(incident.hypotheses.filter((h) => h.correct).length).toBe(1);
    expect(incident.evidence().filter((e) => e.key).length).toBeGreaterThanOrEqual(2);
  });
});
