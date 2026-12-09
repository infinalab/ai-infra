import { useMemo, useState } from 'react';
import { bytes, l, num, pct, useT, type L } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig, type Cfg } from '@/app/labconfig';
import { MOMENTS, estimateMemory, type Components, type MemoryInput, type MemoryResult, type ShardMode } from '@/engine/memory';
import { Callout, DataTable, NumField, Rich, Segmented, Select, Stat, Stats, Toggle, type KindId } from '@/ui/basic';
import { Bars, StackBar } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';

const MODES = ['ddp', 'zero1', 'zero2', 'zero3'] as const;
const SCHEMA = {
  pB: numF(0.1, 100, 7),
  wBytes: enumF(['2', '4'] as const, '2'),
  gBytes: enumF(['2', '4'] as const, '2'),
  master: boolF(true),
  optimizer: enumF(['adam', 'sgdm', 'sgd'] as const, 'adam'),
  optBytes: enumF(['2', '4'] as const, '4'),
  mode: enumF(MODES, 'ddp'),
  group: numF(1, 512, 8, true),
  layers: numF(1, 128, 32, true),
  hidden: numF(256, 16384, 4096, true),
  seqLen: numF(128, 8192, 2048, true),
  microBatch: numF(1, 64, 4, true),
  accum: numF(1, 64, 1, true),
  actBytes: enumF(['2', '4'] as const, '2'),
  actMult: numF(1, 64, 16, true),
  recompute: boolF(false),
  recomputeEvery: numF(1, 32, 4, true),
  gatherPct: numF(1, 100, 5, true),
  commGB: numF(0, 20, 1),
  reservePct: numF(0, 30, 10, true),
  tp: numF(1, 8, 1, true),
  pp: numF(1, 8, 1, true),
  capGB: numF(8, 512, 80, true),
};

type CompId = keyof Components;
const COMP: { id: CompId; label: L; kind: KindId; hatch?: boolean; persistent: boolean }[] = [
  { id: 'weights', label: l('Weights（工作精度）', 'Weights (working precision)'), kind: 'data', persistent: true },
  { id: 'master', label: l('FP32 master weights', 'FP32 master weights'), kind: 'data', hatch: true, persistent: true },
  { id: 'grads', label: l('Gradients', 'Gradients'), kind: 'compute', persistent: true },
  { id: 'optimizer', label: l('Optimizer moments', 'Optimizer moments'), kind: 'control', persistent: true },
  { id: 'activations', label: l('Activations', 'Activations'), kind: 'compute', hatch: true, persistent: false },
  { id: 'gatherParams', label: l('All-gather 的完整参数（临时）', 'All-gathered full parameters (transient)'), kind: 'comm', persistent: false },
  { id: 'gatherGrads', label: l('归约前的完整梯度（临时）', 'Full gradient before reduction (transient)'), kind: 'comm', hatch: true, persistent: false },
  { id: 'comm', label: l('通信 buffers', 'Communication buffers'), kind: 'comm', hatch: true, persistent: false },
  { id: 'reserve', label: l('Allocator reserve', 'Allocator reserve'), kind: 'wait', persistent: false },
];
const MODE_LABEL: Record<ShardMode, L> = {
  ddp: l('DDP（全部复制）', 'DDP (all replicated)'),
  zero1: l('ZeRO-1', 'ZeRO-1'),
  zero2: l('ZeRO-2', 'ZeRO-2'),
  zero3: l('ZeRO-3 / fully sharded', 'ZeRO-3 / fully sharded'),
};
const MOMENT_LABEL = {
  rest: l('平时存什么', 'At rest'),
  compute: l('计算这个单元时', 'While the unit is computed'),
  after: l('计算后留什么', 'What remains after'),
} as const;

const c = {
  title: l('训练显存估算器：每个 device 上有什么', 'Training memory estimator: what is on each device'),
  intro: l(
    '所有项都是输入的乘积，可逐项修改。默认是教学配置：2-byte weights + 2-byte gradients + 4-byte master weights + 8-byte Adam moments = 16 bytes/param。',
    'Every term is a product of the inputs and can be edited. The default is the teaching configuration: 2-byte weights + 2-byte gradients + 4-byte master weights + 8-byte Adam moments = 16 bytes/param.',
  ),
  gModel: l('模型状态', 'Model state'),
  gShard: l('分片', 'Sharding'),
  gAct: l('Activations', 'Activations'),
  gOther: l('临时项与容量', 'Transients and capacity'),
  p: l('参数量 P', 'Parameters P'),
  pUnit: l('×10⁹', '×10⁹'),
  w: l('Weights dtype', 'Weights dtype'),
  g: l('Gradients dtype', 'Gradients dtype'),
  b2: l('16-bit（2 bytes）', '16-bit (2 bytes)'),
  b4: l('32-bit（4 bytes）', '32-bit (4 bytes)'),
  master: l('另存一份 FP32 master weights（4 bytes/param）', 'Keep a separate FP32 master copy (4 bytes/param)'),
  opt: l('Optimizer', 'Optimizer'),
  oAdam: l('Adam（2 个 moment）', 'Adam (2 moments)'),
  oSgdm: l('SGD + momentum（1 个）', 'SGD + momentum (1)'),
  oSgd: l('SGD（无状态）', 'SGD (no state)'),
  optB: l('每个 moment 的 dtype', 'dtype of each moment'),
  mode: l('模型状态分片模式', 'Model-state sharding mode'),
  group: l('分片组大小 D（DP 组内的 device 数）', 'Sharding group size D (devices in the DP group)'),
  layers: l('层数', 'Layers'),
  hidden: l('Hidden size', 'Hidden size'),
  seq: l('Sequence length（tokens）', 'Sequence length (tokens)'),
  mb: l('Micro-batch（sequences / device）', 'Micro-batch (sequences / device)'),
  accum: l('Gradient accumulation steps', 'Gradient accumulation steps'),
  actB: l('Activation dtype', 'Activation dtype'),
  actMult: l('每层每 token 保留的 hidden 向量数（简化系数）', 'Hidden-sized vectors kept per token per layer (simplified multiplier)'),
  actMultHint: l('教学旋钮：把 attention 与 MLP 的中间结果合并成一个系数，不是任何真实模型的属性。', 'A teaching knob that lumps attention and MLP intermediates into one factor; not a property of any real model.'),
  rc: l('Activation recomputation（checkpointing）', 'Activation recomputation (checkpointing)'),
  rcK: l('每 k 层保留一个边界 activation', 'Keep one boundary activation every k layers'),
  gather: l('一次 gather 的最大单元占参数的比例', 'Largest unit gathered at once, share of parameters'),
  gatherHint: l('只在 ZeRO-2 / ZeRO-3 下起作用。按层 gather 时约为 1/层数；100% 表示一次 gather 整个模型。', 'Only matters under ZeRO-2 / ZeRO-3. Per-layer gathering is roughly 1/layers; 100% means the whole model is gathered at once.'),
  comm: l('通信 buffers', 'Communication buffers'),
  reserve: l('Allocator reserve（占其余合计的比例）', 'Allocator reserve (share of everything else)'),
  tp: l('TP 度（均匀切分近似）', 'TP degree (uniform-split approximation)'),
  pp: l('PP 度（均匀切分近似）', 'PP degree (uniform-split approximation)'),
  cap: l('Teaching GPU 容量（虚构，可改）', 'Teaching GPU capacity (fictional, editable)'),
  sPersist: l('持久模型状态 / device', 'Persistent model state / device'),
  sTrans: l('临时峰值（activations + gather + 通信）', 'Transient peak (activations + gather + comm)'),
  sPeak: l('总峰值 / device', 'Total peak / device'),
  sFit: l('能否放进 Teaching GPU', 'Fits the Teaching GPU'),
  fitYes: l('放得下', 'fits'),
  fitNo: l('放不下', 'does not fit'),
  headroom: l('余量 {x}', 'headroom {x}'),
  sFile: l('权重文件（P × weight bytes）', 'Weights file (P × weight bytes)'),
  bar: l('一个 device 的显存（条长按 max(容量, 峰值) 归一；容量 = {cap}）', 'Memory of one device (bar relative to max(capacity, peak); capacity = {cap})'),
  modes: l('四种模式下的持久模型状态 / device（当前 D = {d}）', 'Persistent model state per device in the four modes (current D = {d})'),
  life: l('平时存什么 · 计算前取什么 · 计算后留什么（以一次 gather 的那个单元为例，单个 device）', 'At rest · gathered before compute · what remains (for the unit gathered at once, on one device)'),
  lifeLocalW: l('本地常驻的 weights', 'Weights resident locally'),
  lifeGatherW: l('从其他 rank gather 来的 weights', 'Weights gathered from other ranks'),
  lifeLocalG: l('本地保留的 gradient 份额', 'Gradient share kept locally'),
  lifeFullG: l('归约前多出的本地梯度', 'Extra local gradient before reduction'),
  lifeDdp: l('**DDP**：三个时刻完全一样——完整参数一直在本地，梯度算出来后经 all-reduce 得到的仍是一份完整梯度。没有 gather，也没有省下任何常驻内存。', '**DDP**: the three moments are identical — the full parameters are always local, and the gradient is still a full copy after all-reduce. Nothing is gathered and no resident memory is saved.'),
  lifeZ1: l('**ZeRO-1**：weights 与 gradients 的生命周期和 DDP 相同；被分片的只有 optimizer state 与 master weights，每个 device 只更新自己那 1/D。', '**ZeRO-1**: weights and gradients live as under DDP; only optimizer state and master weights are sharded, and each device updates its own 1/D.'),
  lifeZ2: l('**ZeRO-2**：weights 仍然完整常驻；每个单元的梯度先在本地完整算出，再 reduce-scatter 成 1/D 的分片，其余释放。', '**ZeRO-2**: weights stay resident in full; the gradient of each unit is computed in full locally, then reduce-scattered to a 1/D shard and the rest released.'),
  lifeZ3: l('**ZeRO-3 / fully sharded**：平时只存该单元的 1/D；计算前 all-gather 成完整参数，forward/backward 用完即释放；本地完整梯度经 reduce-scatter 只留 1/D。省下的是常驻内存，付出的是每个单元的通信与临时峰值。', '**ZeRO-3 / fully sharded**: only 1/D of the unit is stored at rest; before compute it is all-gathered into full parameters and released after forward/backward; the full local gradient is reduce-scattered down to 1/D. Resident memory is saved; the price is communication and a transient peak for every unit.'),
  comps: l('逐项明细（点击一项查看公式）', 'Itemised breakdown (click an item for its formula)'),
  item: l('项目', 'Item'),
  kindCol: l('性质', 'Nature'),
  persistent: l('常驻', 'resident'),
  transient: l('临时 / 随 step', 'transient / per step'),
  share: l('占峰值', 'Share of peak'),
  pick: l('点击下方明细中的任一项', 'Click any item in the breakdown below'),
  formula: l('公式', 'Formula'),
  value: l('数值', 'Value'),
  scales: l('随什么变化', 'Scales with'),
  rFormula: l(
    '**持久模型状态**（{mode}）：每参数 {wb} + {gb} + {mb} + {ob} = {tot} bytes，其中 {rep} bytes 每个 device 各存一份，{sh} bytes 被分成 D 份。',
    '**Persistent model state** ({mode}): {wb} + {gb} + {mb} + {ob} = {tot} bytes per parameter, of which {rep} bytes are kept in full on every device and {sh} bytes are divided over D.',
  ),
  rPeak: l(
    '**总峰值** = 持久 {persist} + activations {act} + gather {gather} + 通信 {comm} + reserve {reserve} = **{peak}**，Teaching GPU 容量 {cap}：**{verdict}**（余量 {head}）。',
    '**Total peak** = persistent {persist} + activations {act} + gather {gather} + comm {comm} + reserve {reserve} = **{peak}** against a Teaching GPU capacity of {cap}: **{verdict}** (headroom {head}).',
  ),
  rAct: l(
    '**Activations** = micro-batch {mbs} × seq {seq} × hidden {hid} × {ab} bytes × 系数 {mult} × {live} 层{bnd} = {act}。Accumulation = {accum} 不改变它；每 device 每个 optimizer step 处理 {tok} 个 token。',
    '**Activations** = micro-batch {mbs} × seq {seq} × hidden {hid} × {ab} bytes × multiplier {mult} × {live} layers{bnd} = {act}. Accumulation = {accum} does not change it; each device processes {tok} tokens per optimizer step.',
  ),
  rBnd: l(' + {n} 个边界 activation', ' + {n} boundary activations'),
  rRecompute: l(
    '**Recomputation**：只保留 {n} 个段边界，backward 到某一段时把这一段重新 forward 一遍，所以同时存活的只有 {live} 层的完整 activations。代价：多做 {fwd} 的 forward，按 backward ≈ 2 × forward 估算约占一个 step 的 {stepx}。显存不是“自动减半”，而是用这部分计算换来的。',
    '**Recomputation**: only {n} segment boundaries are kept, and a segment is run forward again when backward reaches it, so only {live} layers of full activations are alive at once. The price: {fwd} of a forward pass extra, about {stepx} of a step if backward ≈ 2 × forward. Memory is not "halved automatically"; it is bought with that compute.',
  ),
  rFile: l(
    '权重文件只有 {file}（P × {wb} bytes）。训练时单是持久模型状态就是它的 {ratio} 倍（未分片时每参数 {tot} bytes），再加上 activations 与临时项。**不能用权重文件大小估算训练显存。**',
    'The weights file is only {file} (P × {wb} bytes). In training, persistent model state alone is {ratio} times that when unsharded ({tot} bytes per parameter), before activations and transients. **Weights-file size does not estimate training memory.**',
  ),
  rTpPp: l(
    '**TP × PP = {x}（均匀切分近似）**：参数、梯度、optimizer state 按 P / {x} 计；activations 只按 PP 把层数除以 {pp}，不除以 TP（保守处理：层边界上的 activation 在没有 sequence parallelism 时仍是完整宽度）；micro-batch、通信 buffers 与 reserve 比例不变。真实切分不均匀（embedding、最后一个 stage），pipeline 调度还会让一个 stage 同时持有多个 micro-batch 的 activations——这里没有建模。',
    '**TP × PP = {x} (uniform-split approximation)**: parameters, gradients and optimizer state use P / {x}; activations only have their layer count divided by PP = {pp}, not by TP (conservative: activations at layer boundaries stay full-width without sequence parallelism); micro-batch, communication buffers and the reserve fraction are unchanged. Real splits are uneven (embeddings, the last stage), and a pipeline schedule makes a stage hold activations of several micro-batches at once — not modelled here.',
  ),
  rD1: l('D = 1：没有可以分给别人的份额，四种模式的持久状态相同，gather 临时项为 0。', 'D = 1: there is nobody to share with, so all four modes have the same persistent state and the gather transient is 0.'),
  a1: l('这是教学估算器，不是测量。16 bytes/param 的配置（16-bit weights 与 gradients、FP32 master weights、两个 FP32 Adam moment）与 ZeRO 论文和 Ultra-Scale Playbook 的混合精度 Adam 例子一致，但不是所有 optimizer / FSDP / ZeRO 配置的通则；dtype 与各 buffer 的生命周期因框架和版本而异。', 'A teaching estimator, not a measurement. The 16 bytes/param configuration (16-bit weights and gradients, FP32 master weights, two FP32 Adam moments) matches the mixed-precision Adam example of the ZeRO paper and the Ultra-Scale Playbook, but is not a rule for every optimizer / FSDP / ZeRO configuration; dtypes and buffer lifetimes vary by framework and version.'),
  a2: l('ZeRO 各阶段用理想均匀分片：ZeRO-1 分片 master weights 与 optimizer state，ZeRO-2 再分片 gradients，ZeRO-3 再分片 weights。不含分片不均衡。', 'ZeRO stages use ideal even shards: ZeRO-1 shards master weights and optimizer state, ZeRO-2 also gradients, ZeRO-3 also weights. Uneven shards are not included.'),
  a3: l('Gather 临时项 = 最大单元的完整 weights（ZeRO-3）与完整本地梯度（ZeRO-2/3）中不属于本地分片的 (D−1)/D。假设同一时刻只 gather 一个单元；预取下一个单元或保留已 gather 的参数会更高。', 'Gather transient = the (D−1)/D of the largest unit\'s full weights (ZeRO-3) and full local gradient (ZeRO-2/3) that is not the local shard. One unit is assumed gathered at a time; prefetching the next unit or keeping gathered parameters would be higher.'),
  a4: l('Activations 用一个简化系数代表每层保留的中间结果；recomputation 假设各段等长、最后一段不重算、backward ≈ 2 × forward。', 'Activations use one simplified multiplier for the intermediates kept per layer; recomputation assumes equal segments, no recomputation of the last segment and backward ≈ 2 × forward.'),
  a5: l('通信 buffers 与 allocator reserve 是用户直接给定的量，没有从任何库推导。默认明细里没有推理用的 KV cache：它不是训练的常驻项。', 'Communication buffers and allocator reserve are given directly by the user and not derived from any library. The default breakdown has no inference KV cache: it is not a resident item of training.'),
  a6: l('“Teaching GPU”是虚构设备，容量可改；1 GB = 10⁹ bytes，1 GiB = 2³⁰ bytes。', 'The "Teaching GPU" is a fictional device with editable capacity; 1 GB = 10⁹ bytes, 1 GiB = 2³⁰ bytes.'),
};

const FORMULA: Record<CompId, { f: L; scales: L }> = {
  weights: { f: l('weight bytes × P′ ÷ (ZeRO-3 时为 D，否则 1)', 'weight bytes × P′ ÷ (D under ZeRO-3, else 1)'), scales: l('参数量；ZeRO-3 下随 D 反比', 'Parameter count; inversely with D under ZeRO-3') },
  master: { f: l('4 × P′ ÷ (非 DDP 时为 D)', '4 × P′ ÷ (D unless DDP)'), scales: l('参数量；ZeRO-1 起随 D 反比', 'Parameter count; inversely with D from ZeRO-1 on') },
  grads: { f: l('gradient bytes × P′ ÷ (ZeRO-2/3 时为 D)', 'gradient bytes × P′ ÷ (D under ZeRO-2/3)'), scales: l('参数量；ZeRO-2 起随 D 反比', 'Parameter count; inversely with D from ZeRO-2 on') },
  optimizer: { f: l('moment 数 × moment bytes × P′ ÷ (非 DDP 时为 D)', 'moments × moment bytes × P′ ÷ (D unless DDP)'), scales: l('参数量与 optimizer 种类', 'Parameter count and optimizer type') },
  activations: { f: l('micro-batch × seq × hidden × activation bytes × (系数 × 存活层数 + 边界数)', 'micro-batch × seq × hidden × activation bytes × (multiplier × live layers + boundaries)'), scales: l('micro-batch、序列长度、层数；与参数 dtype 和 D 无关', 'Micro-batch, sequence length, layers; independent of parameter dtypes and of D') },
  gatherParams: { f: l('gather 比例 × P′ × weight bytes × (D − 1)/D，仅 ZeRO-3', 'gather share × P′ × weight bytes × (D − 1)/D, ZeRO-3 only'), scales: l('一次 gather 的单元大小', 'Size of the unit gathered at once') },
  gatherGrads: { f: l('gather 比例 × P′ × gradient bytes × (D − 1)/D，ZeRO-2/3', 'gather share × P′ × gradient bytes × (D − 1)/D, ZeRO-2/3'), scales: l('一次 gather 的单元大小', 'Size of the unit gathered at once') },
  comm: { f: l('用户给定', 'given by the user'), scales: l('实现与配置；本模型不推导', 'Implementation and configuration; not derived here') },
  reserve: { f: l('reserve 比例 × (其余各项之和)', 'reserve fraction × (sum of the other items)'), scales: l('其余各项', 'Everything else') },
};

const gb = (b: number): string => `${num(b / 1e9, 1)} GB`;

function toInput(v: Cfg<typeof SCHEMA>): MemoryInput {
  return {
    params: v.pB * 1e9,
    weightBytes: Number(v.wBytes),
    gradBytes: Number(v.gBytes),
    master: v.master,
    optimizer: v.optimizer,
    optBytes: Number(v.optBytes),
    mode: v.mode,
    group: v.group,
    layers: v.layers,
    hidden: v.hidden,
    seqLen: v.seqLen,
    microBatch: v.microBatch,
    accum: v.accum,
    actBytes: Number(v.actBytes),
    actMult: v.actMult,
    recompute: v.recompute,
    recomputeEvery: v.recomputeEvery,
    gatherFraction: v.gatherPct / 100,
    commBytes: v.commGB * 1e9,
    reserveFraction: v.reservePct / 100,
    tp: v.tp,
    pp: v.pp,
    capacityBytes: v.capGB * 1e9,
  };
}

/** The persistent formula with the numbers put in, e.g. "4 × 7e9 + 12 × 7e9 / 8 = 38.5 GB (35.9 GiB)". */
function instantiate(r: MemoryResult): string {
  const p = `${num(r.paramsPerGroup / 1e9, 3)}e9`;
  const parts: string[] = [];
  if (r.replicatedPerParam > 0) parts.push(`${r.replicatedPerParam} × ${p}`);
  if (r.shardedPerParam > 0) parts.push(`${r.shardedPerParam} × ${p} / ${r.input.group}`);
  return `${parts.join(' + ') || '0'} = ${bytes(r.persistent)}`;
}

export default function Memory() {
  const t = useT();
  const lab = useLabConfig('e.memory', '/labs/e/memory', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<CompId | null>(null);
  const input = useMemo(() => toInput(cfg), [cfg]);
  const r = useMemo(() => estimateMemory(input), [input]);
  const byMode = useMemo(() => MODES.map((mode) => ({ mode, r: estimateMemory({ ...input, mode }) })), [input]);
  const cc = r.components;
  const dt = [
    { value: '2' as const, label: t(c.b2) },
    { value: '4' as const, label: t(c.b4) },
  ];
  const lifeModes: ShardMode[] = cfg.mode === 'ddp' || cfg.mode === 'zero3' ? ['ddp', 'zero3'] : ['ddp', cfg.mode, 'zero3'];
  const unitFull = r.lifecycle[1].unitWeights + r.lifecycle[1].unitGrads;
  const a = r.activation;
  const lifeText = { ddp: c.lifeDdp, zero1: c.lifeZ1, zero2: c.lifeZ2, zero3: c.lifeZ3 }[cfg.mode];
  return (
    <LabFrame
      id="e.memory"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4, c.a5, c.a6]}
      config={lab}
      onReset={() => setSel(null)}
      controls={
        <>
          <h4>{t(c.gModel)}</h4>
          <NumField label={t(c.p)} value={cfg.pB} min={0.1} max={100} step={0.1} unit={t(c.pUnit)} onChange={(v) => set({ pB: v })} testId="e-mem-p" />
          <Segmented label={t(c.w)} value={cfg.wBytes} onChange={(v) => set({ wBytes: v })} options={dt} testId="e-mem-w" />
          <Segmented label={t(c.g)} value={cfg.gBytes} onChange={(v) => set({ gBytes: v })} options={dt} testId="e-mem-g" />
          <Toggle label={t(c.master)} checked={cfg.master} onChange={(v) => set({ master: v })} testId="e-mem-master" />
          <Select label={t(c.opt)} value={cfg.optimizer} onChange={(v) => set({ optimizer: v })} testId="e-mem-opt" options={[{ value: 'adam', label: t(c.oAdam) }, { value: 'sgdm', label: t(c.oSgdm) }, { value: 'sgd', label: t(c.oSgd) }]} />
          {MOMENTS[cfg.optimizer] > 0 && <Segmented label={t(c.optB)} value={cfg.optBytes} onChange={(v) => set({ optBytes: v })} options={dt} testId="e-mem-optb" />}
          <h4>{t(c.gShard)}</h4>
          <Segmented label={t(c.mode)} value={cfg.mode} onChange={(v) => set({ mode: v })} testId="e-mem-mode" options={MODES.map((m) => ({ value: m, label: t(MODE_LABEL[m]) }))} />
          <NumField label={t(c.group)} value={cfg.group} min={1} max={512} onChange={(v) => set({ group: v })} testId="e-mem-d" />
          <NumField label={t(c.gather)} value={cfg.gatherPct} min={1} max={100} unit="%" hint={t(c.gatherHint)} onChange={(v) => set({ gatherPct: v })} testId="e-mem-gather" />
          <NumField label={t(c.tp)} value={cfg.tp} min={1} max={8} onChange={(v) => set({ tp: v })} testId="e-mem-tp" />
          <NumField label={t(c.pp)} value={cfg.pp} min={1} max={8} onChange={(v) => set({ pp: v })} testId="e-mem-pp" />
          <h4>{t(c.gAct)}</h4>
          <NumField label={t(c.mb)} value={cfg.microBatch} min={1} max={64} onChange={(v) => set({ microBatch: v })} testId="e-mem-mb" />
          <NumField label={t(c.accum)} value={cfg.accum} min={1} max={64} onChange={(v) => set({ accum: v })} testId="e-mem-accum" />
          <NumField label={t(c.seq)} value={cfg.seqLen} min={128} max={8192} step={128} onChange={(v) => set({ seqLen: v })} testId="e-mem-seq" />
          <NumField label={t(c.layers)} value={cfg.layers} min={1} max={128} onChange={(v) => set({ layers: v })} testId="e-mem-layers" />
          <NumField label={t(c.hidden)} value={cfg.hidden} min={256} max={16384} step={256} onChange={(v) => set({ hidden: v })} testId="e-mem-hidden" />
          <Segmented label={t(c.actB)} value={cfg.actBytes} onChange={(v) => set({ actBytes: v })} options={dt} />
          <NumField label={t(c.actMult)} value={cfg.actMult} min={1} max={64} hint={t(c.actMultHint)} onChange={(v) => set({ actMult: v })} testId="e-mem-actmult" />
          <Toggle label={t(c.rc)} checked={cfg.recompute} onChange={(v) => set({ recompute: v })} testId="e-mem-recompute" />
          {cfg.recompute && <NumField label={t(c.rcK)} value={cfg.recomputeEvery} min={1} max={32} onChange={(v) => set({ recomputeEvery: v })} testId="e-mem-rck" />}
          <h4>{t(c.gOther)}</h4>
          <NumField label={t(c.comm)} value={cfg.commGB} min={0} max={20} step={0.5} unit="GB" onChange={(v) => set({ commGB: v })} testId="e-mem-comm" />
          <NumField label={t(c.reserve)} value={cfg.reservePct} min={0} max={30} unit="%" onChange={(v) => set({ reservePct: v })} testId="e-mem-reserve" />
          <NumField label={t(c.cap)} value={cfg.capGB} min={8} max={512} unit="GB" onChange={(v) => set({ capGB: v })} testId="e-mem-cap" />
        </>
      }
      inspector={
        sel ? (
          <KV
            rows={[
              [t(c.item), t(COMP.find((x) => x.id === sel)!.label)],
              [t(c.kindCol), t(COMP.find((x) => x.id === sel)!.persistent ? c.persistent : c.transient)],
              [t(c.formula), t(FORMULA[sel].f)],
              ['P′', `${num(r.paramsPerGroup / 1e9, 3)}e9 = P / (TP × PP)`],
              ['D', String(r.input.group)],
              [t(c.value), bytes(cc[sel])],
              [t(c.share), pct(r.totalPeak > 0 ? cc[sel] / r.totalPeak : 0)],
              [t(c.scales), t(FORMULA[sel].scales)],
            ]}
          />
        ) : (
          <p className="muted">{t(c.pick)}</p>
        )
      }
      result={
        <>
          <p>
            <Rich s={c.rFormula} vars={{ mode: t(MODE_LABEL[cfg.mode]), wb: r.perParam.weights, gb: r.perParam.grads, mb: r.perParam.master, ob: r.perParam.optimizer, tot: r.perParam.total, rep: r.replicatedPerParam, sh: r.shardedPerParam }} />{' '}
            <span className="mono" data-testid="e-mem-formula">
              {instantiate(r)}
            </span>
          </p>
          <p>
            <Rich
              s={c.rPeak}
              vars={{ persist: gb(r.persistent), act: gb(cc.activations), gather: gb(cc.gatherParams + cc.gatherGrads), comm: gb(cc.comm), reserve: gb(cc.reserve), peak: bytes(r.totalPeak), cap: bytes(r.input.capacityBytes), verdict: t(r.fits ? c.fitYes : c.fitNo), head: bytes(r.headroom) }}
            />
          </p>
          <p>
            <Rich
              s={c.rAct}
              vars={{ mbs: r.input.microBatch, seq: r.input.seqLen, hid: r.input.hidden, ab: r.input.actBytes, mult: r.input.actMult, live: a.liveLayers, bnd: a.boundariesKept > 0 ? t(c.rBnd, { n: a.boundariesKept }) : '', act: bytes(cc.activations), accum: r.input.accum, tok: num(r.tokensPerStepPerDevice, 0) }}
            />
          </p>
          {cfg.recompute && (
            <p data-testid="e-mem-rc-text">
              <Rich s={c.rRecompute} vars={{ n: a.boundariesKept, live: a.liveLayers, fwd: pct(a.extraForwardFraction), stepx: pct(a.extraStepFraction) }} />
            </p>
          )}
          {r.input.tp * r.input.pp > 1 && (
            <p data-testid="e-mem-tppp">
              <Rich s={c.rTpPp} vars={{ x: r.input.tp * r.input.pp, pp: r.input.pp }} />
            </p>
          )}
          {r.input.group === 1 && (
            <p>
              <Rich s={c.rD1} />
            </p>
          )}
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sPersist)} value={bytes(r.persistent)} testId="e-mem-persistent" />
        <Stat label={t(c.sTrans)} value={bytes(r.transientPeak)} testId="e-mem-transient" />
        <Stat label={t(c.sPeak)} value={bytes(r.totalPeak)} tone={r.fits ? 'good' : 'bad'} testId="e-mem-peak" />
        <Stat label={t(c.sFit)} value={t(r.fits ? c.fitYes : c.fitNo)} tone={r.fits ? 'good' : 'bad'} note={t(c.headroom, { x: gb(r.headroom) })} testId="e-mem-fit" />
        <Stat label={t(c.sFile)} value={bytes(r.weightsFileBytes)} testId="e-mem-file" />
      </Stats>
      <h4>{t(c.bar, { cap: gb(r.input.capacityBytes) })}</h4>
      <StackBar testId="e-mem-stack" total={Math.max(r.input.capacityBytes, r.totalPeak)} format={gb} parts={COMP.map((x) => ({ label: t(x.label), value: cc[x.id], kind: x.kind, hatch: x.hatch }))} />
      <Callout tone="warn" testId="e-mem-warn">
        <Rich s={c.rFile} vars={{ file: bytes(r.weightsFileBytes), wb: r.perParam.weights, ratio: num(r.perParam.total / r.perParam.weights, 1), tot: r.perParam.total }} />
      </Callout>
      <h4>{t(c.modes, { d: r.input.group })}</h4>
      <Bars testId="e-mem-modes" format={gb} max={Math.max(...byMode.map((m) => m.r.persistent), r.input.capacityBytes)} items={byMode.map((m) => ({ label: `${m.mode === cfg.mode ? '▸ ' : ''}${t(MODE_LABEL[m.mode])}`, value: m.r.persistent, kind: 'data' as const, note: `${m.r.replicatedPerParam}P′ + ${m.r.shardedPerParam}P′/D · ${t(m.r.fits ? c.fitYes : c.fitNo)}` }))} />
      <h4>{t(c.life)}</h4>
      <div className="grid g2" data-testid="e-mem-life">
        {lifeModes.map((mode) => {
          const lr = byMode.find((m) => m.mode === mode)!.r;
          return (
            <div key={mode} style={{ border: `1px solid var(--lab-line)`, borderRadius: 10, padding: 10, outline: mode === cfg.mode ? '2px solid var(--lab-ink)' : undefined }} data-testid={`e-mem-life-${mode}`}>
              <strong>{t(MODE_LABEL[mode])}</strong>
              {lr.lifecycle.map((row) => (
                <div key={row.moment} style={{ marginTop: 8 }}>
                  <div className="small muted">{t(MOMENT_LABEL[row.moment])}</div>
                  <StackBar
                    total={unitFull}
                    format={gb}
                    parts={[
                      { label: t(c.lifeLocalW), value: lr.lifecycle[0].unitWeights, kind: 'data' },
                      { label: t(c.lifeGatherW), value: row.unitWeights - lr.lifecycle[0].unitWeights, kind: 'comm' },
                      { label: t(c.lifeLocalG), value: lr.lifecycle[0].unitGrads, kind: 'compute' },
                      { label: t(c.lifeFullG), value: row.unitGrads - lr.lifecycle[0].unitGrads, kind: 'compute', hatch: true },
                    ]}
                  />
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <p>
        <Rich s={lifeText} />
      </p>
      <DataTable
        compact
        caption={t(c.comps)}
        head={[t(c.item), t(c.kindCol), 'bytes', 'GB', 'GiB', t(c.share)]}
        rows={COMP.map((x) => [
          <button key={x.id} type="button" className="btn" aria-pressed={sel === x.id} onClick={() => setSel(x.id)} data-testid={`e-mem-item-${x.id}`} style={{ fontSize: '0.82rem', padding: '2px 8px', textAlign: 'left' }}>
            {t(x.label)}
          </button>,
          t(x.persistent ? c.persistent : c.transient),
          num(cc[x.id], 0),
          num(cc[x.id] / 1e9, 2),
          num(cc[x.id] / 2 ** 30, 2),
          pct(r.totalPeak > 0 ? cc[x.id] / r.totalPeak : 0),
        ])}
      />
    </LabFrame>
  );
}
