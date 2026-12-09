import { bytes, l, num, pct } from '@/app/i18n';
import { DEFAULT_MEMORY, estimateMemory, type MemoryInput, type MemoryResult } from '@/engine/memory';
import type { IncidentDef, Outcome } from './types';

/**
 * Incident 4: a job was sized from the weights file. Faulty configuration: 7e9 parameters, the 16 bytes / parameter
 * teaching configuration, plain DDP over 8 devices, and a fictional Teaching GPU of 80 GB.
 */
export const FAULTY: MemoryInput = { ...DEFAULT_MEMORY, mode: 'ddp', group: 8, capacityBytes: 80e9 };
const BASE_TOKENS = estimateMemory(FAULTY).tokensPerStepPerDevice;

/** Transparent rule: the engine's peak fits the device, and the tokens per optimizer step per device did not shrink. */
const resolved = (r: MemoryResult): boolean => r.fits && r.tokensPerStepPerDevice >= BASE_TOKENS;

function outcome(input: MemoryInput, note: Outcome['note']): Outcome {
  const r = estimateMemory(input);
  const c = r.components;
  return {
    metrics: [
      { label: l('持久模型状态 / device', 'Persistent model state / device'), value: bytes(r.persistent), tone: r.persistent > r.input.capacityBytes ? 'bad' : 'good' },
      { label: l('Activations 峰值 / device', 'Activation peak / device'), value: bytes(c.activations) },
      { label: l('Gather 临时峰值（参数 + 梯度）', 'Gather transient (parameters + gradients)'), value: bytes(c.gatherParams + c.gatherGrads) },
      { label: l('总峰值 / device', 'Total peak / device'), value: bytes(r.totalPeak), tone: r.fits ? 'good' : 'bad' },
      { label: l('Teaching GPU 容量', 'Teaching GPU capacity'), value: bytes(r.input.capacityBytes) },
      { label: l('余量', 'Headroom'), value: bytes(r.headroom), tone: r.fits ? 'good' : 'bad' },
      { label: l('每 device 每 optimizer step 的 token', 'Tokens per optimizer step per device'), value: num(r.tokensPerStepPerDevice, 0), tone: r.tokensPerStepPerDevice < BASE_TOKENS ? 'warn' : undefined },
      { label: l('额外 forward 计算（占一个 step）', 'Extra forward compute (share of a step)'), value: pct(r.activation.extraStepFraction), tone: r.activation.extraStepFraction > 0 ? 'warn' : undefined },
    ],
    resolved: resolved(r),
    note,
  };
}

export const incident: IncidentDef = {
  id: 'i4',
  n: 4,
  title: l('把权重文件大小当成训练显存', 'Weights-file size mistaken for training memory'),
  chapters: ['c07', 'c08'],
  panel: 'e.memory',
  symptom: [
    l(
      '一个 7B 参数的模型，16-bit 权重文件约 14 GB。容量评审写着“单卡 80 GB，放得下 5 份”，于是作业按 DDP、8 个 device 提交。每个 rank 都在第一个 optimizer step 之前报 out-of-memory。',
      'A 7B-parameter model whose 16-bit weights file is about 14 GB. The capacity review says "80 GB per device, room for five copies", so the job is submitted as plain DDP on 8 devices. Every rank reports out-of-memory before the first optimizer step.',
    ),
    l(
      '有人提议把 micro-batch 调小，有人怀疑显存碎片，也有人说减少 DataLoader worker。请先看证据，再只改一处配置。',
      'Someone proposes a smaller micro-batch, someone suspects fragmentation, someone wants fewer DataLoader workers. Look at the evidence first, then change exactly one thing.',
    ),
  ],
  baseline: () =>
    outcome(
      FAULTY,
      l(
        '故障配置：DDP 下每个 device 都保存完整的 weights、gradients、master weights 和 Adam moments。',
        'Faulty configuration: under DDP every device keeps the full weights, gradients, master weights and Adam moments.',
      ),
    ),
  evidence: () => {
    const r = estimateMemory(FAULTY);
    const noAct = estimateMemory({ ...FAULTY, microBatch: 1, layers: 1, actMult: 1, hidden: 1, seqLen: 1 });
    const z3 = estimateMemory({ ...FAULTY, mode: 'zero3' });
    const z3whole = estimateMemory({ ...FAULTY, mode: 'zero3', gatherFraction: 1 });
    return [
      {
        id: 'file',
        label: l('权重文件大小（P × weight bytes）', 'Weights-file size (P × weight bytes)'),
        value: bytes(r.weightsFileBytes),
        key: false,
        supports: l(
          '这正是容量评审用的数字。它只描述一份工作精度的权重，不含任何训练状态；看上去“放得下”正是误判的来源。',
          'This is the number the capacity review used. It describes one working-precision copy of the weights and no training state; the fact that it "fits" is the source of the mistake.',
        ),
      },
      {
        id: 'perparam',
        label: l('训练时每个参数的持久字节数', 'Persistent bytes per parameter while training'),
        value: `${r.perParam.weights} + ${r.perParam.grads} + ${r.perParam.master} + ${r.perParam.optimizer} = ${r.perParam.total} bytes`,
        key: true,
        supports: l(
          'weights + gradients + FP32 master weights + 两个 Adam moment。是权重文件每参数字节数的 {x} 倍。',
          'Weights + gradients + FP32 master weights + two Adam moments: {x} times the bytes per parameter of the weights file.',
        ),
      },
      {
        id: 'persistent',
        label: l('DDP 下每个 device 的持久模型状态 vs 容量', 'Persistent model state per device under DDP vs capacity'),
        value: `${bytes(r.persistent)} vs ${bytes(r.input.capacityBytes)}`,
        key: true,
        supports: l(
          '还没算任何 activation，持久状态已经超过容量。只动 batch 相关的配置不可能修好。',
          'Before a single activation is counted, persistent state already exceeds capacity. No batch-related change can fix that.',
        ),
      },
      {
        id: 'noact',
        label: l('假设 activations 几乎为 0 时的总峰值', 'Total peak if activations were almost zero'),
        value: bytes(noAct.totalPeak),
        key: true,
        supports: l(
          '把 activation 项压到接近 0 重新估算，仍然放不下：排除“batch 太大是根因”。',
          'Re-estimating with the activation term pushed to nearly zero still does not fit: this rules out "the batch is the root cause".',
        ),
      },
      {
        id: 'act',
        label: l(`Activations 峰值（micro-batch = ${r.input.microBatch}）`, `Activation peak (micro-batch = ${r.input.microBatch})`),
        value: bytes(r.components.activations),
        key: false,
        supports: l(
          '数字不小，看起来像元凶；但它与 micro-batch 成正比，而持久状态与 batch 无关。它是第二位的项，不是根因。',
          'A large number that looks guilty; but it scales with the micro-batch, while persistent state does not depend on the batch at all. It is the second-largest term, not the root cause.',
        ),
      },
      {
        id: 'reserve',
        label: l('Allocator reserve（估算项）', 'Allocator reserve (estimated term)'),
        value: `${bytes(r.components.reserve)} (${pct(r.input.reserveFraction, 0)})`,
        key: false,
        supports: l(
          '像是“碎片”的证据，但把它整项去掉也差得远。碎片解释不了超出容量的那一大截。',
          'Looks like evidence for "fragmentation", but removing the whole term still leaves a large gap. Fragmentation cannot explain the excess.',
        ),
      },
      {
        id: 'cluster',
        label: l('8 个 device 的总容量 vs 一份完整模型状态', 'Total capacity of 8 devices vs one full copy of model state'),
        value: `${bytes(8 * r.input.capacityBytes)} vs ${bytes(r.perParam.total * r.input.params)}`,
        key: false,
        supports: l(
          '集群总量足够放一份完整状态，但 DDP 让每个 device 各存一份。总量充足不代表单 device 放得下——除非状态被分片。',
          'The cluster as a whole could hold one full copy, but DDP stores one copy on every device. Enough in total does not mean it fits per device — unless the state is sharded.',
        ),
      },
      {
        id: 'gather',
        label: l('若改为 ZeRO-3：gather 临时峰值（最大单元 = 参数的 5% / 100%）', 'If switched to ZeRO-3: gather transient (largest unit = 5% / 100% of parameters)'),
        value: `${bytes(z3.components.gatherParams + z3.components.gatherGrads)} / ${bytes(z3whole.components.gatherParams + z3whole.components.gatherGrads)}`,
        key: false,
        supports: l(
          '分片不是免费的：计算某个单元前要把它的完整参数 all-gather 到本地。单元越大，临时峰值越高；一次 gather 整个模型时，总峰值为 {whole}。',
          'Sharding is not free: before a unit is computed its full parameters are all-gathered locally. The larger the unit, the higher the transient; gathering the whole model at once gives a total peak of {whole}.',
        ),
      },
    ].map((e) => ({
      ...e,
      supports: {
        zh: e.supports.zh.replace('{x}', num(r.perParam.total / r.perParam.weights, 0)).replace('{whole}', bytes(z3whole.totalPeak)),
        en: e.supports.en.replace('{x}', num(r.perParam.total / r.perParam.weights, 0)).replace('{whole}', bytes(z3whole.totalPeak)),
      },
    }));
  },
  hypotheses: [
    {
      id: 'state',
      label: l('容量按权重文件估算；DDP 下每个 device 要存完整的训练状态（约 16 bytes/param），持久状态本身就超过容量。', 'Capacity was sized from the weights file; under DDP every device stores the full training state (about 16 bytes/param), and persistent state alone exceeds capacity.'),
      correct: true,
      feedback: l(
        '对。关键证据是每参数字节数、DDP 下的持久状态，以及“activation 归零仍放不下”。',
        'Correct. The key evidence is the bytes per parameter, the persistent state under DDP, and "still does not fit with activations at zero".',
      ),
    },
    {
      id: 'batch',
      label: l('micro-batch 太大，activations 撑爆了显存。', 'The micro-batch is too large and activations exhaust memory.'),
      correct: false,
      feedback: l(
        'Activations 确实占不少，但把它压到接近 0 后仍然放不下。它不是能单独解释故障的项。',
        'Activations are substantial, but with them near zero the job still does not fit. They cannot explain the failure on their own.',
      ),
    },
    {
      id: 'frag',
      label: l('Allocator 碎片 / reserve 太多。', 'Allocator fragmentation / too much reserve.'),
      correct: false,
      feedback: l(
        'Reserve 只是总量的一个比例；持久状态在加上 reserve 之前就已经超过容量。',
        'The reserve is a fraction of the total; persistent state exceeds capacity before any reserve is added.',
      ),
    },
    {
      id: 'loader',
      label: l('DataLoader worker 太多，占用了显存。', 'Too many DataLoader workers are using the memory.'),
      correct: false,
      feedback: l(
        'DataLoader worker 是 host 上的 CPU 进程，占的是 host RAM。本模型的 device 显存项里没有任何一项随 worker 数变化。',
        'DataLoader workers are CPU processes on the host and use host RAM. No device-memory term in this model depends on the number of workers.',
      ),
    },
  ],
  fixes: [
    {
      id: 'zero3',
      label: l('不加硬件：DDP → ZeRO-3 / fully sharded，D = 8', 'No new hardware: DDP → ZeRO-3 / fully sharded, D = 8'),
      run: () =>
        outcome(
          { ...FAULTY, mode: 'zero3' },
          l(
            '每个 device 只常驻 1/8 的 weights、gradients、master weights 和 moments；代价是每个单元计算前的 all-gather 和之后的 reduce-scatter（通信量与临时峰值）。',
            'Each device keeps only 1/8 of weights, gradients, master weights and moments at rest; the price is an all-gather before each unit is computed and a reduce-scatter after it (communication and a transient peak).',
          ),
        ),
    },
    {
      id: 'zero1',
      label: l('DDP → ZeRO-1（只分片 optimizer state 与 master weights），D = 8', 'DDP → ZeRO-1 (shard only optimizer state and master weights), D = 8'),
      run: () =>
        outcome(
          { ...FAULTY, mode: 'zero1' },
          l(
            '12 bytes/param 被分片，但 weights 与 gradients 的 4 bytes/param 仍然每个 device 一份；是否放得下由剩余的 activations 决定。',
            '12 bytes/param are sharded, but the 4 bytes/param of weights and gradients are still replicated; whether it fits is decided by the activations on top.',
          ),
        ),
    },
    {
      id: 'microbatch',
      label: l('micro-batch 4 → 1，gradient accumulation 1 → 4', 'Micro-batch 4 → 1, gradient accumulation 1 → 4'),
      run: () =>
        outcome(
          { ...FAULTY, microBatch: 1, accum: 4 },
          l(
            'Activations 降为 1/4，每个 optimizer step 的 token 数不变；但持久模型状态与 batch 无关，一个字节也没少。',
            'Activations fall to a quarter and tokens per optimizer step are unchanged; but persistent model state does not depend on the batch and has not shrunk by a byte.',
          ),
        ),
    },
    {
      id: 'recompute',
      label: l('开启 activation recomputation（每 4 层保留一个边界）', 'Enable activation recomputation (keep one boundary every 4 layers)'),
      run: () =>
        outcome(
          { ...FAULTY, recompute: true, recomputeEvery: 4 },
          l(
            '只保留段边界并在 backward 时重算段内 activations：activation 峰值下降，多付一部分 forward 计算；持久模型状态不变。',
            'Only segment boundaries are kept and activations inside a segment are recomputed during backward: the activation peak falls at the price of extra forward compute; persistent model state is unchanged.',
          ),
        ),
    },
  ],
  rule: l(
    '判定规则：memory 估算器给出的每 device 总峰值 ≤ Teaching GPU 容量，并且每 device 每 optimizer step 的 token 数不低于故障配置（不允许靠缩小有效 batch “修好”）。',
    'Rule: the estimator\'s total peak per device ≤ the Teaching GPU capacity, and tokens per optimizer step per device are not lower than in the faulty configuration (shrinking the effective batch does not count as a fix).',
  ),
  explanation: [
    l(
      '权重文件回答的是“存一份推理用的权重要多少字节”。训练时每个参数还带着一个 gradient、通常一份 FP32 master weight 和 optimizer 的 moment。在本站的教学配置里是 2 + 2 + 4 + 8 = 16 bytes/param，是 16-bit 权重文件的 8 倍。',
      'A weights file answers "how many bytes does one copy of the weights for inference take". In training each parameter also carries a gradient, usually an FP32 master weight, and the optimizer\'s moments. In this site\'s teaching configuration that is 2 + 2 + 4 + 8 = 16 bytes/param, eight times the 16-bit weights file.',
    ),
    l(
      'DDP 把这 16 bytes/param 在每个 device 上各存一份，所以加 device 不会让单 device 更宽裕。ZeRO / fully sharded 把状态按 DP 组切开：ZeRO-3 下常驻只有 16P/D，但计算一个单元前必须把它的完整参数 all-gather 回来，计算后再释放——这就是临时峰值的来源，它取决于一次 gather 的单元有多大。',
      'DDP stores those 16 bytes/param on every device, so adding devices does not relieve any single one. ZeRO / fully sharded training cuts the state across the DP group: under ZeRO-3 only 16P/D stays resident, but before a unit is computed its full parameters must be all-gathered and released afterwards — that is where the transient peak comes from, and it depends on how large one gathered unit is.',
    ),
    l(
      '调小 micro-batch、开启 recomputation 都只作用于 activations。它们是真实有效的手段，但只有当超出的部分来自 activations 时才对症。先分清“与 batch 无关的持久项”和“与 batch 成正比的项”，再选手段。',
      'A smaller micro-batch and recomputation act only on activations. They are real tools, but they fit only when the excess comes from activations. Separate "persistent terms that ignore the batch" from "terms proportional to the batch" before choosing.',
    ),
    l(
      '这些数字来自教学估算器，不是任何真实硬件或框架版本的实测；真实的 dtype、生命周期和缓冲区因框架与版本而异。',
      'These numbers come from a teaching estimator, not from measurements of real hardware or of any framework version; real dtypes, lifetimes and buffers vary by framework and version.',
    ),
  ],
  nextMetric: l(
    '在模型与 optimizer 构建完成、第一个 forward 之前记录一次 device 已分配显存，再在一个 step 内记录峰值。前者接近持久状态，两者之差是 activations 与临时缓冲。若前者已接近容量，batch 相关的假设即可排除；若前者很低而峰值很高，再区分 activations（随 micro-batch 线性变化）与 gather 峰值（随 gather 单元大小变化）。',
    'Record allocated device memory once after the model and optimizer are built and before the first forward, then record the peak within one step. The first is close to persistent state; the difference is activations and transient buffers. If the first is already near capacity, batch-related hypotheses are ruled out; if it is low and the peak is high, separate activations (linear in micro-batch) from the gather peak (changes with the size of the gathered unit).',
  ),
  reference: l(
    '根因是容量口径错误：用权重文件（2 bytes/param，14 GB）代表训练显存，而 DDP 下每个 device 的持久模型状态是 16 bytes/param（112 GB），在任何 activation 之前就超过 80 GB。验证方法：把 activation 项压到接近 0 仍放不下。修复应改变状态的存放方式（ZeRO-3 / fully sharded，常驻 16P/D），并为 all-gather 的临时峰值、activations、通信缓冲和 reserve 留出余量；ZeRO-1 只分片 12 bytes/param，是否足够要按数字算。调 micro-batch 或 recomputation 只影响 activations，不对症。',
    'The root cause is the wrong sizing basis: the weights file (2 bytes/param, 14 GB) was taken for training memory, while under DDP persistent model state is 16 bytes/param per device (112 GB), above 80 GB before any activation. Check: with the activation term near zero it still does not fit. The fix must change where state lives (ZeRO-3 / fully sharded, 16P/D resident) and leave room for the all-gather transient, activations, communication buffers and reserve; ZeRO-1 shards only 12 bytes/param, and whether that is enough has to be computed. A smaller micro-batch or recomputation only touches activations and does not address the cause.',
  ),
};
