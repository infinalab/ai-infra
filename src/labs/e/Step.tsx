import { useMemo, useState } from 'react';
import { l, num, useT, type L } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import { BYTES_PER_ELEMENT, ROLES, VOCAB, runStep, type PhaseKind, type Role, type Tensor } from '@/engine/trainstep';
import { Callout, DataTable, KIND_GLYPH, NumField, Rich, Segmented, Stat, Stats, type KindId } from '@/ui/basic';
import { StackBar } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  seed: numF(0, 9999, 7, true),
  microBatch: numF(1, 4, 2, true),
  accum: numF(1, 3, 2, true),
  optimizer: enumF(['adam', 'sgd'] as const, 'adam'),
  lr: numF(0.01, 1, 0.1),
};

/** One colour + shape per buffer role, reused by the memory estimator. */
const ROLE_KIND: Record<Role, { kind: KindId; hatch?: boolean }> = {
  param: { kind: 'data' },
  grad: { kind: 'compute' },
  opt: { kind: 'control' },
  data: { kind: 'data', hatch: true },
  act: { kind: 'compute', hatch: true },
  temp: { kind: 'wait' },
};
const ROLE_LABEL: Record<Role, L> = {
  param: l('Parameters', 'Parameters'),
  grad: l('Gradients', 'Gradients'),
  opt: l('Optimizer state', 'Optimizer state'),
  data: l('Batch（token ids）', 'Batch (token ids)'),
  act: l('Activations', 'Activations'),
  temp: l('Temporaries', 'Temporaries'),
};
const PHASE_LABEL: Record<PhaseKind, L> = {
  rest: l('静止', 'at rest'),
  fetch: l('fetch batch', 'fetch batch'),
  forward: l('forward', 'forward'),
  loss: l('loss', 'loss'),
  backward: l('backward', 'backward'),
  step: l('optimizer step', 'optimizer step'),
  zero_grad: l('zero_grad', 'zero_grad'),
};
const PHASE_TEXT: Record<PhaseKind, L> = {
  rest: l(
    '**静止**：step 之间一直留在 device 上的只有 parameters、gradient 缓冲（此刻为 0）和 optimizer state。这就是“持久模型状态”。',
    '**At rest**: between steps only parameters, the gradient buffers (zero right now) and optimizer state stay on the device. This is the "persistent model state".',
  ),
  fetch: l(
    '**Fetch batch**：取一个 micro-batch。`x` 是输入 token id，`y` 是每个位置要预测的下一个 token。它们是整数，和模型状态相比很小。',
    '**Fetch batch**: take one micro-batch. `x` holds input token ids and `y` the next token to predict at each position. They are integers and tiny next to model state.',
  ),
  forward: l(
    '**Forward**：`h = E[x]` 查 embedding，`a = tanh(h)`，`logits = a·W + b`。这些 activations 必须留着——backward 要用它们算梯度。它们的大小与 micro-batch 成正比。',
    '**Forward**: `h = E[x]` looks up embeddings, `a = tanh(h)`, `logits = a·W + b`. These activations must be kept — backward needs them to compute gradients. Their size is proportional to the micro-batch.',
  ),
  loss: l(
    '**Loss**：`probs = softmax(logits)`，loss 是正确 token 的 $-\\log p$ 在 micro-batch 上的平均（单位 nat）。一个标量，却依赖前面所有 activations。',
    '**Loss**: `probs = softmax(logits)`; the loss is the mean of $-\\log p$ of the correct token over the micro-batch (in nats). A single scalar that depends on every activation before it.',
  ),
  backward: l(
    '**Backward**：从 loss 反向逐层求导，把结果**累加**进 `grad.*`。此刻 activations、临时导数和 gradients 同时存在——单进程 step 的内存峰值在这里。分布式训练里，梯度同步可以在 backward 还在进行时按层/按 bucket 开始，不必等全部算完。',
    '**Backward**: differentiate from the loss back through each layer and **add** the result into `grad.*`. Activations, temporary derivatives and gradients all exist at once — this is the memory peak of a single-process step. In distributed training gradient synchronisation can start per layer or per bucket while backward is still running; it need not wait for all of it.',
  ),
  step: l(
    '**Optimizer step**：用累积好的梯度更新 parameters。Adam 还要更新每个参数的两个 moment（`m`、`v`）；它们和参数同形状，所以 optimizer state 是参数量的整数倍。上一阶段的 activations 已经释放。',
    '**Optimizer step**: update parameters from the accumulated gradient. Adam also updates two moments per parameter (`m`, `v`); they have the shape of the parameters, so optimizer state is a whole multiple of the parameter count. The activations of the previous phase are already released.',
  ),
  zero_grad: l(
    '**zero_grad**：把梯度清零，否则下一个 step 会在旧梯度上继续累加。这里保留缓冲并置 0；有的框架选择直接释放缓冲，内存曲线会略有不同。',
    '**zero_grad**: clear the gradients, otherwise the next step would keep adding to the old ones. Here the buffers are kept and zeroed; some frameworks release them instead, which changes the memory curve slightly.',
  ),
};

const c = {
  title: l('一个训练步：tensor 与内存块', 'One training step: tensors and memory blocks'),
  intro: l(
    '一个 6 个 token 的词表、3 维 embedding 的 next-token 小模型（42 个参数）。所有数值都是真实算出来的，可以用计算器核对。',
    'A next-token toy model with a 6-token vocabulary and 3-dimensional embeddings (42 parameters). Every value is actually computed and can be checked with a calculator.',
  ),
  seed: l('随机种子（初始参数与 batch）', 'Random seed (initial parameters and batch)'),
  mb: l('Micro-batch（样本数）', 'Micro-batch (samples)'),
  accum: l('Gradient accumulation（micro-batch 数）', 'Gradient accumulation (micro-batches)'),
  opt: l('Optimizer', 'Optimizer'),
  lr: l('Learning rate', 'Learning rate'),
  phases: l('阶段（点击跳转）', 'Phases (click to jump)'),
  mem: l('此刻存活的内存块（条长按整个 step 的峰值归一）', 'Memory blocks alive now (bar length relative to the peak of the whole step)'),
  tensors: l('此刻存活的 tensor（点击查看）', 'Tensors alive now (click to inspect)'),
  freed: l('进入本阶段时释放：', 'Released on entering this phase: '),
  nothing: l('无', 'none'),
  sNow: l('此刻占用', 'Alive now'),
  sRest: l('静止时', 'At rest'),
  sPeak: l('本 step 峰值', 'Peak of this step'),
  sLoss: l('Loss（本 micro-batch）', 'Loss (this micro-batch)'),
  isNew: l('新', 'new'),
  isUpd: l('已更新', 'updated'),
  pick: l('点击任一 tensor', 'Click any tensor'),
  table: l('每个阶段各类 buffer 的元素数（图的文字版）', 'Elements per buffer role in each phase (text version of the bar)'),
  phase: l('阶段', 'Phase'),
  total: l('合计 bytes', 'Total bytes'),
  role: l('类别', 'Role'),
  shape: l('Shape', 'Shape'),
  elems: l('元素数', 'Elements'),
  size: l('大小', 'Size'),
  alive: l('存活阶段', 'Alive during'),
  what: l('含义', 'Meaning'),
  scalar: l('标量', 'scalar'),
  result1: l(
    '这个 step 用了 {k} 个 micro-batch × {b} 个样本。各 micro-batch 的 loss 为 {losses} nat；每个 loss 乘以 1/{k} 后 backward，累加出的梯度等于全部 {n} 个样本平均 loss 的梯度，L2 范数 {gnorm}。',
    'This step used {k} micro-batches × {b} samples. The micro-batch losses are {losses} nats; each is scaled by 1/{k} before backward, so the accumulated gradient equals the gradient of the mean loss over all {n} samples, with L2 norm {gnorm}.',
  ),
  result2: l(
    '{opt} 以 lr = {lr} 更新后，参数最大变化 {delta}；同一批样本上的平均 loss 从 {l0} 变为 {l1} nat。',
    'After the {opt} update with lr = {lr} the largest parameter change is {delta}; the mean loss on the same samples goes from {l0} to {l1} nats.',
  ),
  result3: l(
    '内存：静止时 {rest} bytes（parameters {p} + gradients {g} + optimizer state {o} 个元素 × 4 bytes），峰值 {peak} bytes 出现在 `{where}`。把 micro-batch 调大只增加 activations 与 temporaries；把 accumulation 调大不增加峰值，只是多走几遍。把 Adam 换成 SGD，optimizer state 整块消失。',
    'Memory: {rest} bytes at rest (parameters {p} + gradients {g} + optimizer state {o} elements × 4 bytes), peaking at {peak} bytes in `{where}`. A larger micro-batch adds only activations and temporaries; more accumulation does not raise the peak, it just repeats the passes. Switching Adam to SGD removes the optimizer-state block entirely.',
  ),
  sync: l(
    '这是单进程的一步。多 device 训练时还有梯度同步；它常与 backward 重叠进行（某一层的梯度算完即可开始归约），所以这里没有把它画成排在 backward 之后的独立阶段。',
    'This is a single-process step. Multi-device training adds gradient synchronisation, which often overlaps backward (a layer\'s gradient can be reduced as soon as it is ready), so it is not drawn here as a separate phase after backward.',
  ),
  a1: l('模型是教学玩具：embedding → tanh → 线性层 → softmax cross-entropy，全部 FP32（每元素 4 bytes）。没有 attention、没有 normalization；真实 transformer 每层保留的 activations 种类多得多。', 'The model is a teaching toy: embedding → tanh → linear → softmax cross-entropy, all FP32 (4 bytes per element). No attention and no normalisation; a real transformer keeps many more kinds of activations per layer.'),
  a2: l('“内存块”按 tensor 元素数计，不含框架对象、allocator 的取整与缓存。阶段显示的是该阶段结束时的状态。', '"Memory blocks" count tensor elements only, without framework objects or allocator rounding and caching. A phase shows the state at its end.'),
  a3: l('Adam 的 moments 从 0 开始，这里是第 1 个 step（bias correction 取 t = 1）；β₁ = 0.9，β₂ = 0.999，ε = 1e-8。zero_grad 保留缓冲并置 0 是本模型的选择。', 'Adam moments start at 0 and this is step 1 (bias correction with t = 1); β₁ = 0.9, β₂ = 0.999, ε = 1e-8. Keeping the buffers and zeroing them in zero_grad is this model\'s choice.'),
  a4: l('梯度累积假设各 micro-batch 样本数相同，loss 是按样本平均；换成按 token 求和或 micro-batch 大小不等时，缩放方式要相应改变。', 'Accumulation assumes equal-sized micro-batches and a per-sample mean loss; with a summed loss or unequal micro-batches the scaling must change accordingly.'),
};

const DESCR: Record<string, L> = {
  x: l('输入 token id（整数）。', 'Input token ids (integers).'),
  y: l('目标 token id：每个输入位置的下一个 token。', 'Target token ids: the next token for each input position.'),
  E: l('Embedding 表：每个 token 一行，把 id 变成 3 维向量。', 'Embedding table: one row per token, turning an id into a 3-dimensional vector.'),
  W: l('输出投影：把 3 维向量映射到 6 个 token 的 logits。', 'Output projection: maps a 3-dimensional vector to logits over 6 tokens.'),
  b: l('输出 bias。', 'Output bias.'),
  h: l('`h = E[x]`：查出的 embedding 行。backward 需要它所在的位置来把梯度送回 E。', '`h = E[x]`: the embedding rows that were looked up. Backward needs their positions to route gradient back into E.'),
  a: l('`a = tanh(h)`：activation。backward 用 `1 − a²` 作为 tanh 的导数，所以必须保留。', '`a = tanh(h)`: the activation. Backward uses `1 − a²` as the derivative of tanh, so it has to be kept.'),
  logits: l('`logits = a·W + b`：每个样本对 6 个 token 的未归一化分数。', '`logits = a·W + b`: unnormalised scores over the 6 tokens for each sample.'),
  probs: l('`softmax(logits)`：每行和为 1。', '`softmax(logits)`: every row sums to 1.'),
  loss: l('本 micro-batch 的平均 cross-entropy（nat）。', 'Mean cross-entropy of this micro-batch (nats).'),
  'd.logits': l('∂loss/∂logits = 缩放 × (probs − onehot(y)) / B。', '∂loss/∂logits = scale × (probs − onehot(y)) / B.'),
  'd.a': l('∂loss/∂a = d.logits · Wᵀ。', '∂loss/∂a = d.logits · Wᵀ.'),
  'd.h': l('∂loss/∂h = d.a ⊙ (1 − a²)。', '∂loss/∂h = d.a ⊙ (1 − a²).'),
  grad: l('累积梯度，与对应参数同形状。每个 micro-batch 的 backward 往里加；zero_grad 清零。', 'Accumulated gradient with the shape of its parameter. Every micro-batch backward adds into it; zero_grad clears it.'),
  m: l('Adam 一阶 moment：梯度的指数滑动平均。与参数同形状。', 'Adam first moment: an exponential moving average of the gradient. Same shape as the parameter.'),
  v: l('Adam 二阶 moment：梯度平方的指数滑动平均。与参数同形状。', 'Adam second moment: an exponential moving average of the squared gradient. Same shape as the parameter.'),
  update: l('本次要从参数中减去的量。step 结束即释放。', 'The amount subtracted from the parameter in this step. Released when the step ends.'),
};
const descrOf = (name: string): L => DESCR[name] ?? DESCR[name.split('.')[0]] ?? l('', '');

const cell = (v: number, t: Tensor): string => (t.ids ? `${v} ${VOCAB[v]}` : num(v, 3));

export default function Step() {
  const t = useT();
  const lab = useLabConfig('e.step', '/labs/e/step', SCHEMA);
  const { cfg, set } = lab;
  const trace = useMemo(() => runStep(cfg), [cfg]);
  const pb = usePlayback(trace.phases.length, 1100);
  const [sel, setSel] = useState<string | null>(null);
  const i = Math.min(pb.i, trace.phases.length - 1);
  const ph = trace.phases[i];
  const phaseName = (k: number): string => {
    const p = trace.phases[k];
    return `${p.micro !== null ? `mb${p.micro} · ` : ''}${t(PHASE_LABEL[p.kind])}`;
  };
  const selT = ph.tensors.find((x) => x.name === sel) ?? null;
  const life = (name: string): string => {
    const idx = trace.phases.map((p, k) => (p.tensors.some((x) => x.name === name) ? k : -1)).filter((k) => k >= 0);
    return idx.length === trace.phases.length ? `${phaseName(0)} → ${phaseName(idx.length - 1)}` : idx.map((k) => phaseName(k)).join(', ');
  };
  const rest = trace.phases[0];
  return (
    <LabFrame
      id="e.step"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(null)}
      playback={pb}
      playbackLabel={`${i + 1} / ${trace.phases.length} · ${phaseName(i)}`}
      controls={
        <>
          <NumField label={t(c.mb)} value={cfg.microBatch} min={1} max={4} onChange={(v) => set({ microBatch: v })} testId="e-step-mb" />
          <NumField label={t(c.accum)} value={cfg.accum} min={1} max={3} onChange={(v) => set({ accum: v })} testId="e-step-accum" />
          <Segmented label={t(c.opt)} value={cfg.optimizer} onChange={(v) => set({ optimizer: v })} testId="e-step-opt" options={[{ value: 'adam', label: 'Adam' }, { value: 'sgd', label: 'SGD' }]} />
          <NumField label={t(c.lr)} value={cfg.lr} min={0.01} max={1} step={0.01} onChange={(v) => set({ lr: v })} testId="e-step-lr" />
          <NumField label={t(c.seed)} value={cfg.seed} min={0} max={9999} onChange={(v) => set({ seed: v })} testId="e-step-seed" />
        </>
      }
      inspector={
        selT ? (
          <>
            <KV
              rows={[
                ['tensor', <code key="n">{selT.name}</code>],
                [t(c.role), t(ROLE_LABEL[selT.role])],
                [t(c.shape), selT.shape.length ? `[${selT.shape.join(', ')}]` : t(c.scalar)],
                [t(c.elems), String(selT.values.flat().length)],
                [t(c.size), `${selT.values.flat().length * BYTES_PER_ELEMENT} bytes`],
                [t(c.alive), life(selT.name)],
              ]}
            />
            <p>
              <Rich s={descrOf(selT.name)} />
            </p>
          </>
        ) : (
          <p className="muted">{t(c.pick)}</p>
        )
      }
      result={
        <>
          <p>
            <Rich s={c.result1} vars={{ k: trace.cfg.accum, b: trace.cfg.microBatch, n: trace.x.length, losses: trace.microLoss.map((v) => num(v, 4)).join(', '), gnorm: num(trace.gradNorm, 4) }} />
          </p>
          <p>
            <Rich s={c.result2} vars={{ opt: trace.cfg.optimizer === 'adam' ? 'Adam' : 'SGD', lr: num(trace.cfg.lr, 2), delta: num(trace.maxDelta, 4), l0: num(trace.lossBefore, 4), l1: num(trace.lossAfter, 4) }} />
          </p>
          <p>
            <Rich s={c.result3} vars={{ rest: trace.restBytes, p: rest.elements.param, g: rest.elements.grad, o: rest.elements.opt, peak: trace.peakBytes, where: trace.peakPhase }} />
          </p>
        </>
      }
    >
      <h4>{t(c.phases)}</h4>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }} data-testid="e-step-phases">
        {trace.phases.map((p, k) => (
          <button key={p.id} type="button" className="btn" aria-pressed={k === i} onClick={() => pb.seek(k)} data-testid={`e-step-phase-${p.id}`} style={{ fontSize: '0.8rem', padding: '3px 8px' }}>
            {phaseName(k)}
          </button>
        ))}
      </div>
      <p data-testid="e-step-text">
        <Rich s={PHASE_TEXT[ph.kind]} />
      </p>
      <Stats>
        <Stat label={t(c.sNow)} value={ph.bytes} unit="bytes" testId="e-step-bytes" />
        <Stat label={t(c.sRest)} value={trace.restBytes} unit="bytes" />
        <Stat label={t(c.sPeak)} value={trace.peakBytes} unit="bytes" note={trace.peakPhase} testId="e-step-peak" />
        <Stat label={t(c.sLoss)} value={ph.micro !== null && (ph.kind === 'loss' || ph.kind === 'backward') ? num(trace.microLoss[ph.micro], 4) : '–'} unit="nat" testId="e-step-loss" />
      </Stats>
      <h4>{t(c.mem)}</h4>
      <StackBar testId="e-step-mem" total={trace.peakBytes} format={(v) => `${num(v, 0)} B`} parts={ROLES.map((r) => ({ label: t(ROLE_LABEL[r]), value: ph.elements[r] * BYTES_PER_ELEMENT, ...ROLE_KIND[r] }))} />
      <p className="muted small" data-testid="e-step-freed">
        {t(c.freed)}
        {ph.freed.length ? ph.freed.join(', ') : t(c.nothing)}
      </p>
      <h4>{t(c.tensors)}</h4>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' }} data-testid="e-step-tensors">
        {ph.tensors.map((x) => {
          const isNew = ph.created.includes(x.name);
          const isUpd = ph.updated.includes(x.name);
          return (
            <button
              key={x.name}
              type="button"
              className={`k-${ROLE_KIND[x.role].kind}`}
              onClick={() => setSel(x.name)}
              aria-pressed={sel === x.name}
              aria-label={`${x.name}, ${t(ROLE_LABEL[x.role])}, [${x.shape.join(', ')}]`}
              data-testid={`e-step-t-${x.name}`}
              style={{ background: '#0f141b', color: 'inherit', border: `1px ${ROLE_KIND[x.role].hatch ? 'dashed' : 'solid'} var(--k)`, borderRadius: 8, padding: '6px 8px', textAlign: 'left', cursor: 'pointer', outline: sel === x.name ? '2px solid #fff' : undefined, font: 'inherit' }}
            >
              <span style={{ display: 'flex', gap: 6, alignItems: 'baseline', fontSize: '0.8rem' }}>
                <span style={{ color: 'var(--k)' }} aria-hidden="true">
                  {KIND_GLYPH[ROLE_KIND[x.role].kind]}
                </span>
                <b className="mono">{x.name}</b>
                <span className="muted">{x.shape.length ? `[${x.shape.join('×')}]` : t(c.scalar)}</span>
                {(isNew || isUpd) && <span className="pill" style={{ background: 'transparent', color: 'inherit', borderColor: 'var(--k)', fontSize: '0.7rem' }}>{t(isNew ? c.isNew : c.isUpd)}</span>}
              </span>
              <span className="mono" style={{ display: 'grid', gridTemplateColumns: `repeat(${x.values[0].length}, auto)`, gap: '1px 8px', fontSize: '0.72rem', marginTop: 4, justifyItems: 'end' }}>
                {x.values.flatMap((row, r) => row.map((v, k) => <span key={`${r}-${k}`}>{cell(v, x)}</span>))}
              </span>
            </button>
          );
        })}
      </div>
      <Callout>
        <Rich s={c.sync} />
      </Callout>
      <DataTable
        compact
        caption={t(c.table)}
        head={[t(c.phase), ...ROLES.map((r) => t(ROLE_LABEL[r])), t(c.total)]}
        rows={trace.phases.map((p, k) => [k === i ? <b key="p">▸ {phaseName(k)}</b> : phaseName(k), ...ROLES.map((r) => p.elements[r]), p.bytes])}
      />
    </LabFrame>
  );
}
