import { l } from '@/app/i18n';
import type { Term } from '../types';

export const terms: Term[] = [
  {
    term: 'Training step',
    zh: '训练步',
    def: l(
      '一次参数更新的完整过程：fetch batch → forward → loss → backward →（梯度同步 / 累积）→ optimizer step → zero_grad。本站的 step 指 optimizer step，一个 step 可以包含多个 micro-batch。',
      'The full course of one parameter update: fetch batch → forward → loss → backward → (gradient sync / accumulation) → optimizer step → zero_grad. On this site a step means an optimizer step, which may contain several micro-batches.',
    ),
    chapter: 'c07',
    notSameAs: ['Micro-batch'],
  },
  {
    term: 'Forward pass',
    zh: '前向计算',
    def: l('从 input ids 逐层计算到 logits 的过程。它产生的中间结果（activations）要保留给 backward。', 'Computing layer by layer from input ids to logits. Its intermediate results (activations) are kept for backward.'),
    chapter: 'c07',
  },
  {
    term: 'Backward pass',
    zh: '反向传播',
    def: l('从 loss 出发按链式法则逐层求导，为每个参数得到 gradient。它从最后一层往前完成，所以梯度同步可以与它重叠。', 'Differentiating layer by layer from the loss with the chain rule to obtain a gradient for every parameter. It completes from the last layer forwards, which is why gradient synchronisation can overlap it.'),
    chapter: 'c07',
  },
  {
    term: 'Activation',
    zh: '激活（中间结果）',
    def: l(
      'Forward 中每层算出的中间 tensor。为 backward 保留的 activations 与 micro-batch × sequence length × hidden size × 层数成正比，与参数 dtype 和状态分片无关。',
      'An intermediate tensor produced by a layer during forward. Activations kept for backward scale with micro-batch × sequence length × hidden size × layers and do not depend on parameter dtypes or state sharding.',
    ),
    chapter: 'c07',
    notSameAs: ['Parameter', 'KV cache'],
  },
  {
    term: 'Gradient',
    zh: '梯度',
    def: l('Loss 对某个参数的偏导数，与该参数同形状。训练时每个参数都要有一个 gradient buffer。', 'The partial derivative of the loss with respect to a parameter, with the shape of that parameter. Training needs a gradient buffer for every parameter.'),
    chapter: 'c07',
    notSameAs: ['Activation'],
  },
  {
    term: 'Optimizer state',
    zh: 'Optimizer 状态',
    def: l(
      'Optimizer 为每个参数保存的历史量。Adam 保存两个 moment（梯度与梯度平方的滑动平均），SGD + momentum 保存一个，纯 SGD 没有。它必须随 checkpoint 一起保存。',
      'History the optimizer keeps per parameter. Adam keeps two moments (moving averages of the gradient and of its square), SGD with momentum one, plain SGD none. It has to be saved with a checkpoint.',
    ),
    chapter: 'c07',
    notSameAs: ['Gradient'],
  },
  {
    term: 'Master weights',
    zh: 'Master weights（FP32 主副本）',
    def: l(
      '混合精度训练中以 FP32 保存的那份参数；optimizer 更新它，forward/backward 使用由它转换来的低精度副本。是否存在、以何种形式存在取决于框架与配置。',
      'The FP32 copy of the parameters in mixed-precision training; the optimizer updates it and forward/backward use a lower-precision copy derived from it. Whether and in what form it exists depends on framework and configuration.',
    ),
    chapter: 'c07',
    notSameAs: ['Weights file'],
  },
  {
    term: 'Persistent model state',
    zh: '持久模型状态',
    def: l(
      'Step 之间一直留在 device 上的部分：weights + gradients + master weights + optimizer state。本站教学配置为 16 bytes/param；与 batch 无关。',
      'What stays on the device between steps: weights + gradients + master weights + optimizer state. 16 bytes/param in this site\'s teaching configuration; independent of the batch.',
    ),
    chapter: 'c07',
    notSameAs: ['Weights file', 'Peak memory'],
  },
  {
    term: 'Weights file',
    zh: '权重文件',
    def: l('只保存一种精度下的参数本身的文件，大小约为参数量 × 每参数字节数。它不是训练显存的估计，也不等于可恢复训练的 checkpoint。', 'A file holding only the parameters at one precision, of size about parameters × bytes per parameter. It is neither an estimate of training memory nor a checkpoint from which training can resume.'),
    chapter: 'c07',
    notSameAs: ['Persistent model state', 'Checkpoint'],
  },
  {
    term: 'Micro-batch',
    zh: 'Micro-batch',
    def: l('一个 device 一次 forward/backward 处理的 sequence 数。它决定 activations 的峰值。', 'The number of sequences one device processes in one forward/backward. It sets the activation peak.'),
    chapter: 'c07',
    notSameAs: ['Global batch', 'Training step'],
  },
  {
    term: 'Gradient accumulation',
    zh: '梯度累积',
    def: l(
      '连续做 K 个 micro-batch 的 forward/backward，把梯度加在一起后才做一次 optimizer step。每次更新的样本数是 K 倍，而峰值显存仍由一个 micro-batch 决定。',
      'Running forward/backward on K micro-batches in a row and adding their gradients before a single optimizer step. Samples per update are K times larger while peak memory is still set by one micro-batch.',
    ),
    chapter: 'c07',
    notSameAs: ['Gradient synchronization'],
  },
  {
    term: 'Activation recomputation',
    zh: 'Activation 重算（activation checkpointing）',
    def: l(
      '只保留若干层边界的 activations，backward 到某一段时把该段重新 forward 一遍。用额外的 forward 计算换 activation 显存；对 weights 与 optimizer state 无效。',
      'Keeping only the activations at some layer boundaries and running a segment forward again when backward reaches it. It trades extra forward compute for activation memory and has no effect on weights or optimizer state.',
    ),
    chapter: 'c07',
    notSameAs: ['Checkpoint'],
  },
  {
    term: 'ZeRO stages',
    zh: 'ZeRO 阶段',
    def: l(
      '在 DP 组内分片模型状态的三个层次：stage 1 分片 optimizer states，stage 2 再分片 gradients，stage 3 再分片 parameters。教学配置下每 device 理想常驻量为 4P + 12P/D、2P + 14P/D、16P/D。',
      'Three levels of sharding model state across the DP group: stage 1 shards optimizer states, stage 2 also gradients, stage 3 also parameters. Ideal resident amounts per device in the teaching configuration are 4P + 12P/D, 2P + 14P/D and 16P/D.',
    ),
    chapter: 'c07',
    notSameAs: ['Tensor parallelism'],
  },
  {
    term: 'Fully sharded (FSDP / ZeRO-3)',
    zh: '完全分片',
    def: l(
      '每个 device 平时只保存参数、梯度和 optimizer state 的 1/D；计算一个单元前 all-gather 出完整参数，计算后释放，梯度经 reduce-scatter 回到分片。模型仍是 data parallel：每个 replica 计算完整的 forward。',
      'Each device keeps only 1/D of parameters, gradients and optimizer state at rest; a unit\'s full parameters are all-gathered before it is computed and released afterwards, and gradients return to shards through reduce-scatter. The model is still data parallel: each replica computes the whole forward.',
    ),
    chapter: 'c07',
    notSameAs: ['DDP', 'Tensor parallelism'],
  },
  {
    term: 'Peak memory',
    zh: '峰值显存',
    def: l(
      '一个 step 内 device 显存的最大值：持久模型状态 + activations + gather 的临时参数与梯度 + 通信 buffers + allocator reserve。决定是否 OOM 的是它，而不是静止时的占用。',
      'The maximum device memory within a step: persistent model state + activations + transiently gathered parameters and gradients + communication buffers + allocator reserve. It, not the amount at rest, decides whether a run goes out of memory.',
    ),
    chapter: 'c07',
    notSameAs: ['Persistent model state'],
  },
  {
    term: 'GB vs GiB',
    zh: 'GB 与 GiB',
    def: l('1 GB = 10⁹ bytes，1 GiB = 2³⁰ bytes ≈ 1.074 GB。112 GB = 104.3 GiB；容量与占用必须用同一种单位比较。', '1 GB = 10⁹ bytes, 1 GiB = 2³⁰ bytes ≈ 1.074 GB. 112 GB = 104.3 GiB; capacity and usage must be compared in the same unit.'),
    chapter: 'c07',
  },
];
