import { l } from '@/app/i18n';
import type { Chapter } from '../types';

export const chapter: Chapter = {
  id: 'c07',
  n: 7,
  path: 'distributed',
  title: l('一个训练步与显存', 'One training step and its memory'),
  question: l('一个模型训练时为什么比权重文件大得多？', 'Why does a model need so much more memory to train than its weights file takes?'),
  scenario: [
    l(
      '一个 7B 参数的 decoder-only 模型，16-bit 的权重文件约 14 GB。容量评审据此写下“单个 device 80 GB，绰绰有余”。作业按 DDP 提交到 8 个 device 上，每个 rank 都在第一个 optimizer step 之前 out-of-memory。',
      'A 7B-parameter decoder-only model whose 16-bit weights file is about 14 GB. The capacity review concludes "80 GB per device, plenty of room". The job is submitted as DDP on 8 devices, and every rank runs out of memory before the first optimizer step.',
    ),
    l(
      '日志里没有任何“数据太大”的迹象：batch 只有 4 条 sequence。有人把 batch 调成 1，仍然失败。问题不在 batch，而在“训练一个参数需要随身带多少东西”。',
      'Nothing in the logs suggests "too much data": the batch is 4 sequences. Someone sets it to 1 and it still fails. The problem is not the batch; it is how much has to travel with every parameter while it is being trained.',
    ),
  ],
  predict: {
    prompt: l(
      '同一个 7B 模型：16-bit weights、16-bit gradients、FP32 master weights、Adam。不分片（DDP）时，每个 device 在算上任何 activation 之前的持久模型状态大约是多少？',
      'The same 7B model: 16-bit weights, 16-bit gradients, FP32 master weights, Adam. Without sharding (DDP), about how much persistent model state does each device hold before any activation is counted?',
    ),
    options: [
      {
        label: l('约 14 GB——就是权重文件的大小', 'About 14 GB — the size of the weights file'),
        correct: false,
        feedback: l('14 GB 只是一份工作精度的权重（2 bytes × 7e9）。训练还要为每个参数保存 gradient、master weight 和 optimizer moments。', '14 GB is one working-precision copy of the weights (2 bytes × 7e9). Training also stores a gradient, a master weight and optimizer moments for every parameter.'),
      },
      {
        label: l('约 28 GB——权重加梯度', 'About 28 GB — weights plus gradients'),
        correct: false,
        feedback: l('漏掉了 4 bytes/param 的 FP32 master weights 和 8 bytes/param 的两个 Adam moment，它们加起来是 weights + gradients 的 3 倍。', 'This misses the 4 bytes/param of FP32 master weights and the 8 bytes/param of two Adam moments, which together are three times weights + gradients.'),
      },
      {
        label: l('约 112 GB——每个参数 16 bytes', 'About 112 GB — 16 bytes per parameter'),
        correct: true,
        feedback: l('对：2 + 2 + 4 + 8 = 16 bytes/param，16 × 7e9 = 112e9 bytes = 112 GB（104.3 GiB），是权重文件的 8 倍，而且还没算 activations。', 'Right: 2 + 2 + 4 + 8 = 16 bytes/param, 16 × 7e9 = 112e9 bytes = 112 GB (104.3 GiB), eight times the weights file, and activations are not counted yet.'),
      },
      {
        label: l('取决于 batch 大小，没法说', 'It depends on the batch size, so it cannot be said'),
        correct: false,
        feedback: l('持久模型状态与 batch 无关——这正是关键。随 batch 变化的是 activations，它是在这 112 GB 之上另加的。', 'Persistent model state does not depend on the batch — that is exactly the point. What varies with the batch is activations, added on top of these 112 GB.'),
      },
    ],
  },
  panels: [
    {
      id: 'e.step',
      task: l(
        '单步走完整个 step。在 `mb0 · backward` 停下，数一数此刻同时存活的 buffer 种类；再把 optimizer 从 Adam 换成 SGD，看“静止时”占用少了哪一块；把 micro-batch 从 2 调到 4，看哪几块变大、哪几块不变。',
        'Step through the whole step. Stop at `mb0 · backward` and count the kinds of buffer alive at once; switch the optimizer from Adam to SGD and see which block disappears "at rest"; raise the micro-batch from 2 to 4 and see which blocks grow and which do not.',
      ),
    },
    {
      id: 'e.memory',
      task: l(
        '保持默认（7B、DDP、D = 8、容量 80 GB），确认它放不下。然后每次只改一项：micro-batch 4 → 1；开启 recomputation；切到 ZeRO-1；切到 ZeRO-3。哪一项让它放得下？再把 ZeRO-3 的“一次 gather 的最大单元”拉到 100%，看临时峰值如何把它重新推过容量。',
        'Keep the defaults (7B, DDP, D = 8, 80 GB capacity) and confirm it does not fit. Then change one thing at a time: micro-batch 4 → 1; recomputation on; ZeRO-1; ZeRO-3. Which one makes it fit? Then pull "largest unit gathered at once" to 100% under ZeRO-3 and watch the transient peak push it over capacity again.',
      ),
    },
  ],
  plain: [
    l(
      '先把名词对齐。**Token** 是文本切成的整数 id；**embedding** 是一张表，把每个 id 换成一个向量。**Forward** 是把这些向量逐层算下去，直到对“下一个 token 是谁”给出一组分数；每层算出的中间结果叫 **activation**。**Loss** 是一个标量，衡量预测有多错。**Backward** 从 loss 往回走，为每个参数算出一个 **gradient**——“这个参数往哪个方向动一点，loss 会下降”。**Optimizer step** 按 gradient 更新参数。',
      'First, the vocabulary. A **token** is an integer id that text is cut into; an **embedding** is a table that turns each id into a vector. **Forward** computes those vectors through the layers until there is a score for "which token comes next"; the intermediate results of each layer are **activations**. The **loss** is one scalar that measures how wrong the prediction is. **Backward** walks back from the loss and computes a **gradient** for every parameter — "which way to nudge this parameter so the loss falls". The **optimizer step** updates the parameters using the gradients.',
    ),
    l(
      '从基础设施的角度，这一串动作的要点是：**每个参数在训练时都不是孤身一人**。它有一个同形状的 gradient；用 Adam 时还有两个同形状的 moment（历史梯度的滑动平均）；混合精度训练时通常还有一份 FP32 的 master copy，用来承接很小的更新量。权重文件只保存了参数本身。',
      'From an infrastructure point of view the essential fact is that **no parameter trains alone**. It has a gradient of the same shape; with Adam it has two moments of the same shape (moving averages of past gradients); in mixed-precision training there is usually also an FP32 master copy to absorb very small updates. A weights file stores only the parameter itself.',
    ),
    l(
      '第二个要点：**forward 的中间结果不能算完就扔**。Backward 求导时要用到它们，所以每一层的 activations 都要一直留到 backward 经过那一层为止。这一项与参数量没有直接关系，而是与 micro-batch × sequence length × hidden size × 层数成正比。',
      'Second: **forward results cannot be thrown away as they are produced**. Backward needs them to differentiate, so each layer\'s activations stay alive until backward has passed that layer. This term does not depend directly on the parameter count; it is proportional to micro-batch × sequence length × hidden size × layers.',
    ),
    l(
      '所以一个 device 上的显存分成两类。**常驻的**：weights、gradients、master weights、optimizer state——与 batch 无关，step 之间一直在。**随 step 起落的**：activations、求导用的临时量、分片模式下 gather 来的完整参数、通信用的 buffers，再加上 allocator 为了复用而预留的部分。容量规划要分别估算这两类，再看峰值出现在哪一刻。',
      'So memory on a device falls into two classes. **Resident**: weights, gradients, master weights, optimizer state — independent of the batch and present between steps. **Rising and falling within a step**: activations, temporaries of differentiation, full parameters gathered under sharding, communication buffers, plus whatever the allocator keeps in reserve for reuse. Capacity planning estimates the two classes separately and then asks at which moment the peak occurs.',
    ),
    l(
      '当常驻部分本身就放不下时，调 batch 没有用，要改的是“状态放在哪里”：把 optimizer state、gradients 乃至 weights 在 data-parallel 组内切成 D 份，每个 device 只常驻 1/D，用到时再临时取回。这就是 ZeRO / fully sharded 的思路，代价是通信和一个临时峰值。',
      'When the resident part alone does not fit, changing the batch is useless; what has to change is where the state lives: cut optimizer state, gradients and even weights into D shards across the data-parallel group, keep 1/D resident per device and fetch the rest temporarily when needed. That is the idea of ZeRO / fully sharded training, paid for with communication and a transient peak.',
    ),
  ],
  deep: [
    {
      title: l('一个 step 的七个动作，以及每个动作让什么出现、让什么消失', 'The seven actions of a step, and what each makes appear and disappear'),
      blocks: [
        {
          t: 'p',
          s: l(
            '实验 `e.step` 用一个 42 个参数的小模型（6 个 token 的词表，3 维 embedding）把一个 step 真实地算了一遍。下表是它的生命周期视角；数值请在实验里看。',
            'Panel `e.step` actually computes one step of a 42-parameter toy model (6-token vocabulary, 3-dimensional embedding). The table below is the lifetime view; see the panel for the values.',
          ),
        },
        {
          t: 'table',
          head: [l('动作', 'Action'), l('做什么', 'What it does'), l('新出现', 'Appears'), l('被释放 / 改变', 'Released / changed')],
          rows: [
            [l('fetch batch', 'fetch batch'), l('取一个 micro-batch 的 input ids 与 labels', 'Take one micro-batch of input ids and labels'), l('`x`、`y`（整数，很小）', '`x`, `y` (integers, tiny)'), l('上一个 micro-batch 的 activations 已释放', 'Activations of the previous micro-batch are gone')],
            [l('forward', 'forward'), l('`h = E[x]`，`a = tanh(h)`，`logits = a·W + b`', '`h = E[x]`, `a = tanh(h)`, `logits = a·W + b`'), l('各层 activations', 'Activations of every layer'), l('—', '—')],
            [l('loss', 'loss'), l('softmax + cross-entropy，按样本平均', 'Softmax + cross-entropy, mean over samples'), l('`probs`、标量 `loss`', '`probs`, scalar `loss`'), l('—', '—')],
            [l('backward', 'backward'), l('链式法则，从 loss 反向逐层', 'Chain rule from the loss backwards'), l('临时导数；梯度累加进 `grad.*`', 'Temporary derivatives; gradients added into `grad.*`'), l('一层的 activations 在 backward 经过后即可释放', 'A layer\'s activations can go once backward has passed it')],
            [l('gradient sync / accumulation', 'gradient sync / accumulation'), l('多 device 时归约各 replica 的梯度；累积时重复前四步', 'Reduce gradients across replicas; with accumulation repeat the four actions above'), l('通信 buffers', 'Communication buffers'), l('`grad.*` 变为全组一致的值', '`grad.*` becomes the group-wide value')],
            [l('optimizer step', 'optimizer step'), l('用梯度更新 moments 与 parameters', 'Update moments and parameters from the gradient'), l('更新量（临时）', 'The update (temporary)'), l('parameters、`m`、`v` 的值改变', 'Values of parameters, `m`, `v` change')],
            [l('zero_grad', 'zero_grad'), l('清空梯度，准备下一个 step', 'Clear gradients for the next step'), l('—', '—'), l('`grad.*` 归零（或被释放）', '`grad.*` zeroed (or released)')],
          ],
        },
        {
          t: 'note',
          s: l(
            '表里把 gradient sync 写成一行，只是为了列出它；它**不是**一定排在 backward 之后的独立阶段。Backward 是从最后一层往前逐层完成的，某一层（或一个 bucket）的梯度一旦算好，就可以在其余层还在 backward 时开始归约。计算与通信重叠，正是为了不让 device 等通信。第 08、10 章会回到这一点。',
            'The table gives gradient sync a row only to list it; it is **not** necessarily a separate phase after backward. Backward finishes layer by layer from the last layer forwards, and as soon as one layer (or one bucket) has its gradient, its reduction can start while the remaining layers are still in backward. Compute and communication overlap precisely so that devices do not wait for the network. Chapters 08 and 10 return to this.',
          ),
        },
        {
          t: 'code',
          lang: 'python',
          kind: 'pseudocode',
          caption: l('带 gradient accumulation 的一个 optimizer step（伪代码，未运行）', 'One optimizer step with gradient accumulation (pseudocode, not executed)'),
          code: `for k in range(K):                       # K micro-batches per optimizer step
    x, y = next(batches)                 # fetch
    logits = model(x)                    # forward: activations are kept
    loss = cross_entropy(logits, y) / K  # scale so the sum is a mean over K
    loss.backward()                      # gradients ADD into .grad;
                                         # this micro-batch's activations are freed
# in a distributed run, gradient reduction may already have been
# running per layer / per bucket while backward was still going
optimizer.step()                         # uses the accumulated gradient
optimizer.zero_grad()                    # otherwise the next step adds to it`,
        },
        {
          t: 'p',
          s: l(
            'Gradient accumulation 的意义也在这张表里：K 个 micro-batch 的 activations **不同时存在**，所以峰值显存只由一个 micro-batch 决定，而一次更新用到的样本数是 K 倍。它用时间换显存，不改变常驻状态的任何一项。',
            'The meaning of gradient accumulation is in this table too: the activations of K micro-batches **never coexist**, so peak memory is set by one micro-batch while one update uses K times the samples. It trades time for memory and changes no resident item.',
          ),
        },
      ],
    },
    {
      title: l('持久模型状态：每个参数到底带了多少字节', 'Persistent model state: how many bytes each parameter really carries'),
      blocks: [
        {
          t: 'tex',
          tex: 'M_{\\text{state}} = (b_w + b_g + b_m + n_{\\text{mom}}\\, b_o)\\; P',
          where: [
            l('$M_{\\text{state}}$：不分片时一个 device 上的持久模型状态，bytes', '$M_{\\text{state}}$: persistent model state on one device without sharding, bytes'),
            l('$P$：参数个数（无量纲）', '$P$: number of parameters (dimensionless)'),
            l('$b_w$：工作精度 weights 每参数字节数（16-bit 为 2）', '$b_w$: bytes per parameter of the working-precision weights (2 for 16-bit)'),
            l('$b_g$：gradient 每参数字节数', '$b_g$: bytes per parameter of the gradient'),
            l('$b_m$：FP32 master weights 每参数字节数（存在时为 4，否则 0）', '$b_m$: bytes per parameter of FP32 master weights (4 if present, else 0)'),
            l('$n_{\\text{mom}}$：optimizer 的 moment 个数（Adam 2，SGD + momentum 1，SGD 0）', '$n_{\\text{mom}}$: number of optimizer moments (Adam 2, SGD with momentum 1, SGD 0)'),
            l('$b_o$：每个 moment 每参数字节数（FP32 为 4）', '$b_o$: bytes per parameter of one moment (4 for FP32)'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**7B 的例子，一步一步。** 教学配置是 $b_w = 2$、$b_g = 2$、$b_m = 4$、$n_{\\text{mom}} b_o = 2 \\times 4 = 8$，合计 16 bytes/param。这与 ZeRO 论文和 Ultra-Scale Playbook 里混合精度 Adam 的记法一致：$2\\Psi + 2\\Psi + 12\\Psi = 16\\Psi$。',
            '**The 7B example, step by step.** The teaching configuration is $b_w = 2$, $b_g = 2$, $b_m = 4$, $n_{\\text{mom}} b_o = 2 \\times 4 = 8$, 16 bytes/param in total. This matches the mixed-precision Adam accounting of the ZeRO paper and the Ultra-Scale Playbook: $2\\Psi + 2\\Psi + 12\\Psi = 16\\Psi$.',
          ),
        },
        {
          t: 'table',
          head: [l('项目', 'Item'), l('bytes/param', 'bytes/param'), l('P = 7e9 时', 'At P = 7e9'), l('权重文件里有吗', 'In the weights file?')],
          rows: [
            [l('Weights（16-bit）', 'Weights (16-bit)'), l('2', '2'), l('14 GB', '14 GB'), l('有——这就是文件的全部', 'Yes — this is the whole file')],
            [l('Gradients（16-bit）', 'Gradients (16-bit)'), l('2', '2'), l('14 GB', '14 GB'), l('没有', 'No')],
            [l('FP32 master weights', 'FP32 master weights'), l('4', '4'), l('28 GB', '28 GB'), l('没有', 'No')],
            [l('Adam moments（2 × FP32）', 'Adam moments (2 × FP32)'), l('8', '8'), l('56 GB', '56 GB'), l('没有', 'No')],
            [l('合计', 'Total'), l('16', '16'), l('112 GB = 104.3 GiB', '112 GB = 104.3 GiB'), l('文件只占其中 1/8', 'The file is 1/8 of it')],
          ],
        },
        {
          t: 'p',
          s: l(
            '单位要写清：112 GB 指 $112 \\times 10^9$ bytes；换成二进制单位是 $112 \\times 10^9 / 2^{30} \\approx 104.3$ GiB。设备标称容量和工具显示常常一个用 GB、一个用 GiB，7% 的差别足以让一个“刚好放得下”的估算落空。',
            'Units matter: 112 GB means $112 \\times 10^9$ bytes; in binary units that is $112 \\times 10^9 / 2^{30} \\approx 104.3$ GiB. Nominal device capacity and tool output often differ in which they use, and a 7% gap is enough to sink an estimate that "just fits".',
          ),
        },
        {
          t: 'note',
          s: l(
            '16 bytes/param 是一个教学配置，不是定律。全 FP32 训练没有单独的 master copy（4 + 4 + 8 = 16，巧合同为 16）；纯 SGD 没有 moments；有的实现把梯度以 FP32 归约；FSDP 的 mixed-precision 策略可以让参数以 bfloat16 参与计算、以 float32 做梯度归约。实际的 dtype 与每个 buffer 的生命周期取决于框架和版本，估算时要按所用配置逐项填写——估算器的每一项都可以改，原因在此。',
            '16 bytes/param is a teaching configuration, not a law. All-FP32 training has no separate master copy (4 + 4 + 8 = 16, the same number by coincidence); plain SGD has no moments; some implementations reduce gradients in FP32; an FSDP mixed-precision policy can cast parameters to bfloat16 for compute and reduce gradients in float32. Actual dtypes and the lifetime of each buffer depend on framework and version, so an estimate must be filled in item by item for the configuration in use — which is why every item of the estimator can be edited.',
          ),
        },
      ],
    },
    {
      title: l('把状态分片：DDP、ZeRO-1/2/3 的每 device 公式与生命周期', 'Sharding the state: per-device formulas and lifetimes for DDP and ZeRO-1/2/3'),
      blocks: [
        {
          t: 'p',
          s: l(
            '设 D 为分片组的大小（data-parallel 组里的 device 数）。DDP 让每个 device 保存全部状态。ZeRO 的三个阶段依次把更多的项切成 D 份——stage 1 切 optimizer states，stage 2 再切 gradients，stage 3 再切 parameters。在教学配置下（把 master weights 与 moments 合计为 12 bytes/param）：',
            'Let D be the size of the sharding group (the devices of the data-parallel group). DDP keeps all state on every device. The three ZeRO stages cut successively more items into D shards — stage 1 the optimizer states, stage 2 also the gradients, stage 3 also the parameters. In the teaching configuration (master weights and moments together are 12 bytes/param):',
          ),
        },
        {
          t: 'tex',
          tex: '\\begin{aligned} M_{\\text{DDP}} &= 16P \\\\ M_{\\text{ZeRO-1}} &= 4P + \\frac{12P}{D} \\\\ M_{\\text{ZeRO-2}} &= 2P + \\frac{14P}{D} \\\\ M_{\\text{ZeRO-3}} &= \\frac{16P}{D} \\end{aligned}',
          where: [
            l('$M$：理想情况下每个 device 的持久模型状态，bytes', '$M$: ideal persistent model state per device, bytes'),
            l('$P$：参数个数；系数的单位是 bytes/param', '$P$: number of parameters; the coefficients are in bytes/param'),
            l('$D$：状态分片组大小（device 数，$D \\ge 1$）', '$D$: size of the state-sharding group (devices, $D \\ge 1$)'),
            l('$D = 1$ 时四个式子都等于 $16P$：没有别人可以分担', 'At $D = 1$ all four equal $16P$: there is nobody to share with'),
          ],
        },
        {
          t: 'table',
          head: [l('模式（P = 7e9，D = 8）', 'Mode (P = 7e9, D = 8)'), l('代入', 'Substituted'), l('每 device 持久状态', 'Persistent per device')],
          rows: [
            [l('DDP', 'DDP'), l('16 × 7e9', '16 × 7e9'), l('112 GB（104.3 GiB）', '112 GB (104.3 GiB)')],
            [l('ZeRO-1', 'ZeRO-1'), l('4 × 7e9 + 12 × 7e9 / 8', '4 × 7e9 + 12 × 7e9 / 8'), l('38.5 GB（35.9 GiB）', '38.5 GB (35.9 GiB)')],
            [l('ZeRO-2', 'ZeRO-2'), l('2 × 7e9 + 14 × 7e9 / 8', '2 × 7e9 + 14 × 7e9 / 8'), l('26.25 GB（24.4 GiB）', '26.25 GB (24.4 GiB)')],
            [l('ZeRO-3 / fully sharded', 'ZeRO-3 / fully sharded'), l('16 × 7e9 / 8', '16 × 7e9 / 8'), l('14 GB（13.0 GiB）', '14 GB (13.0 GiB)')],
          ],
        },
        {
          t: 'p',
          s: l(
            '这些是**理想的常驻量**，没有包含 activations、all-gather 的临时参数、通信 workspace、allocator reserve 和分片不均衡。切换 DDP 与 fully sharded 时，真正要看清的是一个参数单元（比如一层）的生命周期：',
            'These are **ideal resident amounts**; they exclude activations, all-gathered temporary parameters, communication workspace, allocator reserve and uneven shards. When switching between DDP and fully sharded, what really has to be understood is the lifetime of one unit of parameters (say, a layer):',
          ),
        },
        {
          t: 'table',
          head: [l('时刻', 'Moment'), l('DDP', 'DDP'), l('ZeRO-3 / fully sharded', 'ZeRO-3 / fully sharded')],
          rows: [
            [l('平时存什么', 'At rest'), l('该单元的完整 weights、gradients、optimizer state', 'The unit\'s full weights, gradients and optimizer state'), l('各项只存 1/D 的分片', 'Only a 1/D shard of each')],
            [l('计算前取什么', 'Fetched before compute'), l('什么都不用取', 'Nothing'), l('all-gather：从其余 D − 1 个 rank 取回分片，拼成完整 weights', 'All-gather: fetch the shards of the other D − 1 ranks and assemble full weights')],
            [l('计算中', 'During compute'), l('forward / backward 用本地完整 weights，得到本地梯度', 'Forward / backward on the local full weights give a local gradient'), l('同左，但完整 weights 是临时的；backward 得到该单元的完整本地梯度', 'The same, but the full weights are temporary; backward yields the unit\'s full local gradient')],
            [l('计算后留什么', 'What remains after'), l('all-reduce 后仍是一份完整梯度', 'A full gradient, after all-reduce'), l('reduce-scatter：只留下属于自己的 1/D 梯度；完整 weights 释放，重新回到分片状态', 'Reduce-scatter: only one\'s own 1/D of the gradient remains; the full weights are released and the unit is sharded again')],
            [l('更新', 'Update'), l('每个 device 更新全部参数（结果相同）', 'Every device updates all parameters (identically)'), l('每个 device 只更新自己那 1/D', 'Each device updates only its own 1/D')],
          ],
        },
        {
          t: 'p',
          s: l(
            '所以 fully sharded 的**临时峰值**大约是“一次 gather 的那个单元”的完整 weights 与完整梯度中不属于本地分片的部分。本站估算器把它写成 $f \\cdot P \\cdot (b_w + b_g) \\cdot (D-1)/D$，其中 $f$ 是最大单元占参数的比例。按层 gather、$f = 5\\%$ 时它只有约 1.2 GB；如果一次 gather 整个模型（$f = 100\\%$），就是约 24.5 GB——几乎把省下的 weights 与 gradients 又付了一遍。gather 的粒度是分片训练里最值得确认的配置之一。',
            'So the **transient peak** of fully sharded training is roughly the part of "the unit gathered at once" — its full weights and full gradient — that is not the local shard. This site\'s estimator writes it as $f \\cdot P \\cdot (b_w + b_g) \\cdot (D-1)/D$, where $f$ is the largest unit\'s share of the parameters. Gathering per layer with $f = 5\\%$ it is only about 1.2 GB; gathering the whole model at once ($f = 100\\%$) it is about 24.5 GB — nearly paying again for the weights and gradients that were saved. The granularity of gathering is one of the settings most worth checking in sharded training.',
          ),
        },
        {
          t: 'note',
          s: l(
            '来源边界：PyTorch FSDP2 教程说明 FSDP 分片参数、梯度与 optimizer state，在 forward/backward 之前 all-gather、之后重新分片，本地梯度经 reduce-scatter 变为分片梯度；DeepSpeed 教程说明三个 stage 各分片什么。每 device 公式在 Ultra-Scale Playbook 中逐字核对过；ZeRO 论文第 5 节的同一组公式本站未能逐字核对。预取、保留已 gather 参数等具体行为因实现与版本而异，这里不作陈述。',
            'Limits of the sources: the PyTorch FSDP2 tutorial states that FSDP shards parameters, gradients and optimizer state, all-gathers before forward/backward and reshards afterwards, and reduce-scatters local gradients into sharded ones; the DeepSpeed tutorial states what each stage partitions. The per-device formulas were checked verbatim in the Ultra-Scale Playbook; the same formulas in section 5 of the ZeRO paper could not be checked verbatim by this site. Prefetching, keeping gathered parameters and similar behaviour vary by implementation and version and are not asserted here.',
          ),
        },
      ],
    },
    {
      title: l('Activations 与 recomputation：与 batch 成正比的那一半', 'Activations and recomputation: the half that scales with the batch'),
      blocks: [
        {
          t: 'tex',
          tex: 'M_{\\text{act}} \\approx B_{\\mu} \\cdot S \\cdot H \\cdot b_a \\cdot c \\cdot L',
          where: [
            l('$M_{\\text{act}}$：为 backward 保留的 activations，bytes', '$M_{\\text{act}}$: activations kept for backward, bytes'),
            l('$B_{\\mu}$：micro-batch，一个 device 一次 forward 的 sequence 数', '$B_{\\mu}$: micro-batch, sequences per device per forward'),
            l('$S$：sequence length，tokens', '$S$: sequence length, tokens'),
            l('$H$：hidden size，每个 token 在层边界上的数值个数', '$H$: hidden size, values per token at a layer boundary'),
            l('$b_a$：每个 activation 数值的字节数', '$b_a$: bytes per activation value'),
            l('$c$：简化系数——每层每 token 保留多少个 hidden 大小的向量（本站的教学旋钮，默认 16）', '$c$: simplified multiplier — hidden-sized vectors kept per token per layer (this site\'s teaching knob, 16 by default)'),
            l('$L$：层数', '$L$: number of layers'),
          ],
        },
        {
          t: 'p',
          s: l(
            '代入默认值：$4 \\times 2048 \\times 4096 \\times 2 \\times 16 \\times 32 \\approx 34.4$ GB（32 GiB）。注意它不含 $P$ 也不含 $D$：分片模式不会让它变小，micro-batch 减半它就减半。真实模型里 $c$ 取决于结构与实现细节（attention 的中间量、MLP 的扩展维度、是否就地运算），所以它在估算器里是显式的、可改的一项，而不是一个伪装成事实的常数。',
            'With the defaults: $4 \\times 2048 \\times 4096 \\times 2 \\times 16 \\times 32 \\approx 34.4$ GB (32 GiB). Note that neither $P$ nor $D$ appears: sharding does not shrink it, halving the micro-batch halves it. In a real model $c$ depends on architecture and implementation details (attention intermediates, the MLP expansion, in-place operations), so the estimator exposes it as an explicit editable item rather than a constant dressed up as fact.',
          ),
        },
        {
          t: 'p',
          s: l(
            '**Activation recomputation（checkpointing）** 是一笔明确的交易，而不是一个“显存减半”的开关。把 $L$ 层切成每段 $k$ 层：',
            '**Activation recomputation (checkpointing)** is an explicit trade, not a "halve the memory" switch. Cut the $L$ layers into segments of $k$:',
          ),
        },
        {
          t: 'list',
          items: [
            l('第一遍 forward 只保留每段的输入（一个边界 activation，$B_{\\mu} S H b_a$ bytes），段内中间结果不留。', 'The first forward keeps only each segment\'s input (one boundary activation of $B_{\\mu} S H b_a$ bytes) and none of the intermediates inside.'),
            l('Backward 到达某一段时，从它的边界重新 forward 这一段，这次保留完整 activations，随即对这一段 backward，然后释放。', 'When backward reaches a segment, that segment is run forward again from its boundary, this time keeping full activations, then differentiated and released.'),
            l('因此同时存活的是 $\\lceil L/k \\rceil$ 个边界加上一段（$k$ 层）的完整 activations。', 'So what is alive at once is $\\lceil L/k \\rceil$ boundaries plus one segment ($k$ layers) of full activations.'),
            l('代价是除最后一段外每一段都多 forward 一次。', 'The price is one extra forward of every segment but the last.'),
          ],
        },
        {
          t: 'tex',
          tex: "M_{\\text{act}}^{\\text{rc}} \\approx B_{\\mu} S H b_a \\left( \\lceil L/k \\rceil + c\\,k \\right), \\qquad \\Delta_{\\text{fwd}} = \\frac{L - k_{\\text{last}}}{L}",
          where: [
            l('$k$：每段的层数', '$k$: layers per segment'),
            l('$k_{\\text{last}}$：最后一段的层数（它在第一遍 forward 时就完整保留，不必重算）', '$k_{\\text{last}}$: layers in the last segment (kept in full by the first forward, so not recomputed)'),
            l('$\\Delta_{\\text{fwd}}$：多做的 forward，占一次完整 forward 的比例（无量纲）', '$\\Delta_{\\text{fwd}}$: extra forward work as a fraction of one full forward (dimensionless)'),
          ],
        },
        {
          t: 'p',
          s: l(
            '默认值下取 $k = 4$：8 个边界 + 4 层完整 activations ≈ 4.8 GB，比 34.4 GB 少了约 86%；多做 $28/32 = 87.5\\%$ 的 forward。若粗略假设 backward 的计算量约为 forward 的 2 倍，这相当于一个 step 多出约 29% 的计算。$k$ 越小越省显存、越费计算；$k = L$ 时什么也没省。这些比例是本站模型的结论，不是任何框架的实测。',
            'With the defaults and $k = 4$: 8 boundaries + 4 layers of full activations ≈ 4.8 GB, about 86% less than 34.4 GB, for $28/32 = 87.5\\%$ more forward work. Under the rough assumption that backward costs about twice forward, that is about 29% more compute per step. Smaller $k$ saves more memory and costs more compute; $k = L$ saves nothing. These ratios are conclusions of this site\'s model, not measurements of any framework.',
          ),
        },
      ],
    },
    {
      title: l('把所有项加起来：峰值、TP/PP 的近似，以及不该出现的项', 'Adding it all up: the peak, the TP/PP approximation, and what does not belong'),
      blocks: [
        {
          t: 'tex',
          tex: 'M_{\\text{peak}} = \\bigl(M_{\\text{state}} + M_{\\text{act}} + M_{\\text{gather}} + M_{\\text{comm}}\\bigr)\\,(1 + r)',
          where: [
            l('$M_{\\text{peak}}$：每 device 总峰值，bytes', '$M_{\\text{peak}}$: total peak per device, bytes'),
            l('$M_{\\text{state}}$：按分片模式计算的持久模型状态', '$M_{\\text{state}}$: persistent model state for the sharding mode'),
            l('$M_{\\text{gather}}$：分片模式下的临时完整参数与梯度', '$M_{\\text{gather}}$: transient full parameters and gradients under sharding'),
            l('$M_{\\text{comm}}$：通信 buffers（用户给定）', '$M_{\\text{comm}}$: communication buffers (given by the user)'),
            l('$r$：allocator reserve 占其余合计的比例（用户给定）', '$r$: allocator reserve as a fraction of everything else (given by the user)'),
          ],
        },
        {
          t: 'table',
          head: [l('7B，D = 8，micro-batch 4，容量 80 GB', '7B, D = 8, micro-batch 4, 80 GB capacity'), l('持久', 'Persistent'), l('Activations', 'Activations'), l('Gather', 'Gather'), l('总峰值', 'Total peak'), l('结论', 'Verdict')],
          rows: [
            [l('DDP', 'DDP'), l('112', '112'), l('34.4', '34.4'), l('0', '0'), l('162.1 GB', '162.1 GB'), l('放不下', 'does not fit')],
            [l('DDP，micro-batch 1 × accumulation 4', 'DDP, micro-batch 1 × accumulation 4'), l('112', '112'), l('8.6', '8.6'), l('0', '0'), l('133.7 GB', '133.7 GB'), l('放不下', 'does not fit')],
            [l('DDP + recomputation（k = 4）', 'DDP + recomputation (k = 4)'), l('112', '112'), l('4.8', '4.8'), l('0', '0'), l('129.6 GB', '129.6 GB'), l('放不下', 'does not fit')],
            [l('ZeRO-1', 'ZeRO-1'), l('38.5', '38.5'), l('34.4', '34.4'), l('0', '0'), l('81.2 GB', '81.2 GB'), l('差 1.2 GB', '1.2 GB short')],
            [l('ZeRO-3，按层 gather（5%）', 'ZeRO-3, per-layer gather (5%)'), l('14', '14'), l('34.4', '34.4'), l('1.2', '1.2'), l('55.6 GB', '55.6 GB'), l('放得下', 'fits')],
            [l('ZeRO-3，一次 gather 整个模型', 'ZeRO-3, whole model gathered at once'), l('14', '14'), l('34.4', '34.4'), l('24.5', '24.5'), l('81.2 GB', '81.2 GB'), l('放不下', 'does not fit')],
          ],
        },
        {
          t: 'p',
          s: l(
            '（通信 buffers 取 1 GB，reserve 取 10%；数值来自 `e.memory`，可以在那里复现。）这张表把本章的三个结论摆在一起：常驻项超出时，只动 activations 的手段无效；ZeRO-1 是否够用要算，不能凭感觉；fully sharded 的结论依赖 gather 粒度。',
            '(Communication buffers 1 GB, reserve 10%; the numbers come from `e.memory` and can be reproduced there.) The table puts this chapter\'s three conclusions side by side: when the resident items are over, tools that only touch activations do not help; whether ZeRO-1 is enough has to be computed, not guessed; and the verdict on fully sharded depends on the granularity of gathering.',
          ),
        },
        {
          t: 'p',
          s: l(
            '**加入 TP / PP 时**，估算器只做均匀切分近似，并且**只除该除的项**：参数、梯度、optimizer state 按 $P / (\\text{TP} \\times \\text{PP})$ 计；activations 只把层数除以 PP，不除以 TP；micro-batch、通信 buffers、reserve 比例都不变。真实情况不均匀：embedding 和输出层不随层均分，pipeline 的调度会让一个 stage 同时持有多个 micro-batch 的 activations，TP 对层内 activations 的影响取决于是否同时使用 sequence parallelism。把所有项统一除以“并行度”得到的数字没有意义。',
            '**With TP / PP** the estimator only makes a uniform-split approximation and **divides only what should be divided**: parameters, gradients and optimizer state use $P / (\\text{TP} \\times \\text{PP})$; activations only have their layer count divided by PP, not by TP; micro-batch, communication buffers and the reserve fraction are unchanged. Reality is uneven: embeddings and the output layer do not split with the layers, a pipeline schedule makes a stage hold activations of several micro-batches at once, and the effect of TP on activations inside a layer depends on whether sequence parallelism is used with it. A number obtained by dividing every item by one "degree of parallelism" means nothing.',
          ),
        },
        {
          t: 'note',
          s: l(
            '默认明细里**没有 KV cache**。KV cache 是自回归推理时为避免重复计算而保存的 attention key/value；训练时整条 sequence 一次 forward，不存在这一常驻项。反过来，推理没有 gradients、optimizer state 和为 backward 保留的 activations。两种工作负载的显存构成不同，不能互相套用。',
            'The default breakdown has **no KV cache**. A KV cache holds attention keys and values during autoregressive inference to avoid recomputation; training runs a whole sequence in one forward and has no such resident item. Conversely, inference has no gradients, no optimizer state and no activations kept for backward. The two workloads have different memory compositions and cannot stand in for one another.',
          ),
        },
      ],
    },
  ],
  tradeoffs: [
    {
      option: l('DDP：每个 device 保存全部模型状态', 'DDP: every device holds all model state'),
      when: l('每 device 的 16P（或所用配置下的总和）加 activations 明显小于容量时；实现最简单，没有 gather / scatter。', 'When 16P per device (or the total for the configuration in use) plus activations is clearly below capacity; simplest, with no gather / scatter.'),
      cost: l('常驻显存不随 device 数下降；加 device 只增加吞吐，不增加单 device 的余量。', 'Resident memory does not fall as devices are added; more devices add throughput, not headroom per device.'),
    },
    {
      option: l('ZeRO-1 / ZeRO-2：分片 optimizer state（与 gradients）', 'ZeRO-1 / ZeRO-2: shard optimizer state (and gradients)'),
      when: l('超出部分主要来自 optimizer state 时；weights 仍完整常驻，forward/backward 之前不需要 gather 参数。', 'When the excess is mostly optimizer state; weights stay resident in full and no parameters need gathering before forward/backward.'),
      cost: l('教学配置下最多省到 4P 或 2P 的下限，D 再大也不会更低；更新后的参数需要重新分发到全组。', 'In the teaching configuration the floor is 4P or 2P however large D gets; updated parameters must be redistributed to the group.'),
    },
    {
      option: l('ZeRO-3 / fully sharded：连 weights 一起分片', 'ZeRO-3 / fully sharded: shard the weights too'),
      when: l('完整的 weights + gradients 都放不下，或需要把显存让给 activations / 更大的 micro-batch 时。', 'When even full weights + gradients do not fit, or memory must be freed for activations / a larger micro-batch.'),
      cost: l('每个单元每个 step 都有 all-gather 与 reduce-scatter 的通信；有与 gather 粒度相关的临时峰值；对网络带宽和慢 rank 更敏感。', 'An all-gather and a reduce-scatter for every unit in every step; a transient peak tied to gathering granularity; more sensitivity to network bandwidth and slow ranks.'),
    },
    {
      option: l('减小 micro-batch + gradient accumulation', 'Smaller micro-batch + gradient accumulation'),
      when: l('超出部分来自 activations，且希望保持每个 optimizer step 的样本数不变时。', 'When the excess comes from activations and the samples per optimizer step should stay the same.'),
      cost: l('每个 optimizer step 要做 K 次 forward/backward，墙钟时间变长；小 micro-batch 可能降低 device 利用率；对常驻状态无效。', 'K forward/backward passes per optimizer step and longer wall-clock time; a small micro-batch may lower device utilisation; no effect on resident state.'),
    },
    {
      option: l('Activation recomputation', 'Activation recomputation'),
      when: l('层数多、activations 是主要项，且可以接受多做一部分 forward 时。', 'When there are many layers, activations dominate, and some extra forward compute is acceptable.'),
      cost: l('每个 step 多出最多约一次 forward 的计算；对常驻状态无效；段越短越省显存、越费计算。', 'Up to about one extra forward per step; no effect on resident state; shorter segments save more memory and cost more compute.'),
    },
  ],
  bridge: [
    {
      concept: l('Spark executor 的内存：storage 与 execution', 'Spark executor memory: storage and execution'),
      link: l(
        '常驻的模型状态像被 cache 的数据集，占住一块不随任务大小变化的内存；activations 像 shuffle / 聚合时的 execution 内存，随当前处理的数据量起落。容量规划同样要分开估算这两类。',
        'Resident model state is like a cached dataset occupying a block that does not vary with the task; activations are like execution memory during a shuffle or aggregation, rising and falling with the data being processed. Capacity planning estimates the two separately there too.',
      ),
      boundary: l(
        'Spark 内存不够时可以 spill 到磁盘或被驱逐后重算；device 显存在本章的模型里没有 spill，超出就是 OOM。此外模型状态每个 step 都被写，不是只读缓存。',
        'Spark can spill to disk or evict and recompute when memory is short; device memory in this chapter\'s model has no spill, and exceeding it is an OOM. Model state is also written every step, unlike a read-only cache.',
      ),
    },
    {
      concept: l('Broadcast join 与 shuffle（partitioned）join', 'Broadcast join versus shuffle (partitioned) join'),
      link: l(
        'DDP 像把一张表 broadcast 到每个 executor：访问快，但每个 executor 都要放得下整张表。Fully sharded 像把表分区存放，需要时通过网络把所需分区取来：单机内存小了，换来每次都要通信。',
        'DDP is like broadcasting a table to every executor: fast access, but every executor must hold the whole table. Fully sharded is like keeping the table partitioned and fetching the needed partitions over the network: less memory per machine in exchange for communication every time.',
      ),
      boundary: l(
        'Join 的分区在一次作业里只读一遍；被分片的参数每个 step 都要 gather 两个方向的数据（参数出、梯度回），而且所有 rank 必须在同步点对齐，一个慢 rank 会拖住全组。',
        'A join reads its partitions once per job; sharded parameters are gathered every step in both directions (parameters out, gradients back), and all ranks must meet at synchronisation points, so one slow rank holds up the group.',
      ),
    },
    {
      concept: l('文件大小与内存占用（Parquet 文件 vs 解码后的表）', 'File size versus memory footprint (a Parquet file vs the decoded table)'),
      link: l(
        '数据工程师都见过“磁盘上 1 GB 的 Parquet 读进内存变成 10 GB”。权重文件与训练显存的关系类似：文件只是状态的一个投影。',
        'Every data engineer has seen "1 GB of Parquet on disk becomes 10 GB in memory". Weights file versus training memory is similar: the file is one projection of the state.',
      ),
      boundary: l(
        'Parquet 的膨胀来自解压与解码，数据本身是同一份；训练的膨胀来自**额外的状态**（gradients、moments、master weights、activations），这些东西在文件里根本不存在。',
        'Parquet inflates through decompression and decoding of the same data; training inflates through **additional state** (gradients, moments, master weights, activations) that is simply not in the file.',
      ),
    },
    {
      concept: l('Lineage 重算与中间结果缓存', 'Lineage recomputation versus caching intermediates'),
      link: l(
        'Activation recomputation 与“不缓存中间 RDD、需要时按 lineage 重算”是同一种取舍：少存中间结果，多付计算；隔几步存一个 checkpoint 可以截断重算的长度。',
        'Activation recomputation is the same trade as "do not cache the intermediate RDD, recompute from lineage when needed": store fewer intermediates, pay more compute; a checkpoint every few steps bounds how much is recomputed.',
      ),
      boundary: l(
        'Lineage 重算是容错或缓存未命中时才发生的例外路径；activation recomputation 是每个 step 都会发生的固定成本，而且边界存在显存里、只活一个 step，与第 06 章讲的训练 checkpoint 完全不是一回事。',
        'Lineage recomputation is an exceptional path taken on failure or a cache miss; activation recomputation is a fixed cost in every step, and its boundaries live in device memory for one step only — entirely unrelated to the training checkpoints of chapter 06.',
      ),
    },
  ],
  transfer: {
    q: l(
      '一个 20B 参数的模型，教学配置（16 bytes/param），Teaching GPU 容量设为 80 GB。activations + 通信 buffers 合计 20 GB，reserve 取 10%，按层 gather 的临时项忽略不计。ZeRO-3 下分片组 D 至少要多大才放得下？如果团队说“那就用 ZeRO-1，D 取得足够大”，行得通吗？',
      'A 20B-parameter model in the teaching configuration (16 bytes/param) and a Teaching GPU capacity set to 80 GB. Activations + communication buffers total 20 GB, reserve is 10%, and the per-layer gather transient is neglected. How large must the sharding group D be under ZeRO-3? And if the team says "use ZeRO-1 with a large enough D", does that work?',
    ),
    a: l(
      '总峰值 = (持久 + 20 GB) × 1.1 ≤ 80 GB，所以持久状态 ≤ 52.7 GB。ZeRO-3：16 × 20e9 / D = 320 GB / D ≤ 52.7 GB，D ≥ 6.07，取 D = 7（6 时为 53.3 GB，刚好超出）。ZeRO-1：4 × 20e9 + 240 GB / D，光是不随 D 下降的 80 GB 就已经超过 52.7 GB，D 取多大都不行；ZeRO-2 的下限 2P = 40 GB，需要 280 / D ≤ 12.7，即 D ≥ 22。要点：先看公式里不随 D 变化的那一项，再谈 D；并且真实场景还要加上 gather 临时项与分片不均衡。',
      'Total peak = (persistent + 20 GB) × 1.1 ≤ 80 GB, so persistent ≤ 52.7 GB. ZeRO-3: 16 × 20e9 / D = 320 GB / D ≤ 52.7 GB, so D ≥ 6.07, i.e. D = 7 (at 6 it is 53.3 GB, just over). ZeRO-1: 4 × 20e9 + 240 GB / D — the 80 GB that does not fall with D already exceeds 52.7 GB, so no D works; ZeRO-2 has a floor of 2P = 40 GB and needs 280 / D ≤ 12.7, i.e. D ≥ 22. The point: look first at the term that does not depend on D, then discuss D; and a real case must add the gather transient and uneven shards.',
    ),
  },
  interview: [
    {
      q: 'A 7B-parameter model has a 14 GB half-precision checkpoint. Why might it fail to train on a device with several times that much memory, and how would you estimate what it needs?',
      explainZh:
        '考察是否能区分“权重文件”和“训练状态”，能否逐项列出常驻项与随 batch 变化的项，并说明自己的 dtype / optimizer 假设，而不是背一个倍数。好的回答会主动说出单位（GB 与 GiB）和估算的边界。',
      answerEn:
        'A checkpoint of weights stores one copy of the parameters at one precision. Training carries more per parameter: a gradient, optimizer state, and often an FP32 master copy when the working weights are 16-bit. Under a common mixed-precision Adam accounting that is 2 + 2 + 4 + 8 = 16 bytes per parameter, so 7B parameters need about 112 GB (104 GiB) of persistent state per device if nothing is sharded, before any activation. On top of that come activations kept for backward, which scale with micro-batch × sequence length × hidden size × layers rather than with parameter count, plus communication buffers and allocator reserve. I would estimate each item explicitly for the actual configuration, because the 16 bytes is an assumption: plain SGD has no moments, an all-FP32 run has no separate master copy, and frameworks differ in dtypes and buffer lifetimes. Then I would validate against measured memory after model and optimizer construction (close to persistent state) and the peak within a step (adds activations and transients). If persistent state alone is over capacity, the remedy is to shard state across the data-parallel group, not to shrink the batch.',
      followUps: [
        'Which of those items does gradient accumulation reduce, and which does it leave unchanged?',
        'How does the answer change with SGD with momentum instead of Adam, or with FP32 weights throughout?',
        'What would you measure first on a real run to tell persistent state from activation memory?',
      ],
      mistakes: [
        l('把“参数数 × 2 bytes”当成训练显存。', 'Taking "parameters × 2 bytes" for training memory.'),
        l('把 16 bytes/param 说成适用于所有 optimizer 与框架的定律。', 'Presenting 16 bytes/param as a law for every optimizer and framework.'),
        l('把推理的 KV cache 算进训练的常驻项，或忘了 activations 与参数量无直接关系。', 'Counting an inference KV cache as a resident training item, or forgetting that activations do not depend directly on parameter count.'),
        l('GB 与 GiB 混用。', 'Mixing up GB and GiB.'),
      ],
    },
    {
      q: 'Compare DDP with fully sharded training (ZeRO-3 / FSDP-style) from a memory and communication point of view. When would you not choose full sharding?',
      explainZh:
        '考察是否理解“状态放在哪里”的取舍：常驻量如何随 D 变化、每个单元的 gather / reshard 生命周期、临时峰值从哪里来，以及它带来的通信与同步代价。能说出 ZeRO-1/2 的下限、并指出实现细节因版本而异的，是成熟的回答。',
      answerEn:
        'With DDP every device holds the full weights, gradients and optimizer state and only gradients are reduced, so resident memory per device is independent of the number of devices. Sharding divides state across the data-parallel group of size D: sharding only optimizer state (and master weights) gives roughly 4P + 12P/D in the 16-bytes-per-parameter accounting, adding gradients gives 2P + 14P/D, and sharding weights too gives 16P/D. Full sharding changes the lifetime of parameters: each device keeps a 1/D shard at rest, all-gathers the full parameters of a unit before computing it, and releases them afterwards; the local gradient is reduce-scattered so only the local shard remains. The costs are an all-gather and a reduce-scatter per unit per step, a transient peak roughly the size of the gathered unit, and tighter coupling to network performance and to the slowest rank. I would not choose it when the full state fits comfortably — DDP is simpler and communicates less — or when the network is the bottleneck and a partial stage already fits. These are ideal formulas: uneven shards, prefetching and the exact dtypes and buffer lifetimes depend on the implementation and its version, so I would confirm against the documentation of the version in use and against measurement.',
      followUps: [
        'Why does ZeRO-1 stop helping beyond a certain D in this accounting?',
        'What determines the size of the transient peak under full sharding, and how could a configuration make it large?',
        'Does sharding model state reduce activation memory? Why or why not?',
      ],
      mistakes: [
        l('认为分片会让 activations 变小。', 'Believing that sharding shrinks activations.'),
        l('只讲常驻量，不提 all-gather 的临时峰值与通信代价。', 'Discussing only resident memory and omitting the all-gather transient and the communication cost.'),
        l('把 D 说成“GPU 总数”：D 是状态分片组（DP 组）的大小，不应把 TP / PP 的度数乘进去。', 'Calling D "the total number of GPUs": D is the size of the state-sharding (DP) group and must not be multiplied by TP / PP degrees.'),
      ],
    },
    {
      q: 'What does activation checkpointing (recomputation) trade, and how would you decide whether to enable it?',
      explainZh:
        '考察能否把 recomputation 讲成一笔可量化的交易：保留什么、重算什么、多付多少计算；并能判断它什么时候不对症（超出部分来自常驻状态时）。',
      answerEn:
        'Backward needs the activations of forward, so normally every layer\'s intermediates stay alive until backward reaches that layer. With recomputation the layers are cut into segments; the first forward keeps only each segment\'s input, and when backward reaches a segment it is run forward again, this time keeping its activations, and then differentiated. Memory falls from all layers\' activations to the stored boundaries plus one segment; compute rises by roughly one extra forward of the recomputed segments — on the order of a third of a step if backward costs about twice forward, though that ratio is an assumption to measure. I would enable it when activations dominate the peak and the alternative is a smaller micro-batch that hurts utilisation or does not fit at all. I would not expect it to help when persistent model state is what exceeds capacity; that calls for sharding. Segment length is the tuning knob: shorter segments save more memory and recompute the same amount, up to the cost of storing more boundaries.',
      followUps: [
        'How does it interact with gradient accumulation — are they alternatives or complements?',
        'Why is "it halves memory" not a safe description?',
      ],
      mistakes: [
        l('把它和训练 checkpoint（保存到存储用于恢复）混为一谈。', 'Confusing it with training checkpoints saved to storage for recovery.'),
        l('只说“省显存”，不说多付的 forward 计算。', 'Saying "it saves memory" without the extra forward compute.'),
        l('期望它减少 weights / optimizer state 的占用。', 'Expecting it to reduce weights or optimizer state.'),
      ],
    },
  ],
  sources: ['zero-paper', 'playbook', 'deepspeed-zero', 'fsdp2'],
  assumptions: [
    l('本章所有显存数字来自本站的教学估算器（`engine/memory.ts`），不是任何真实硬件或框架版本的测量。“Teaching GPU”是虚构设备，容量可改。', 'Every memory number in this chapter comes from this site\'s teaching estimator (`engine/memory.ts`), not from measurements of real hardware or of any framework version. The "Teaching GPU" is a fictional device with editable capacity.'),
    l('16 bytes/param（2 + 2 + 4 + 8）是教学配置，与 ZeRO 论文和 Ultra-Scale Playbook 的混合精度 Adam 例子一致；ZeRO 各阶段的每 device 公式在 Playbook 中逐字核对，论文第 5 节未能逐字核对。它不是所有 PyTorch optimizer / FSDP 配置的通则。', '16 bytes/param (2 + 2 + 4 + 8) is a teaching configuration matching the mixed-precision Adam example of the ZeRO paper and the Ultra-Scale Playbook; the per-device formulas of the ZeRO stages were checked verbatim in the Playbook, not in section 5 of the paper. It is not a rule for every PyTorch optimizer / FSDP configuration.'),
    l('分片公式是理想均匀分片；gather 临时项假设同一时刻只 gather 一个单元；activations 用一个简化系数；recomputation 假设等长分段和 backward ≈ 2 × forward。', 'Sharding formulas assume ideal even shards; the gather transient assumes one unit gathered at a time; activations use one simplified multiplier; recomputation assumes equal segments and backward ≈ 2 × forward.'),
    l('FSDP / ZeRO 的具体 dtype、buffer 生命周期与预取行为因实现和版本而异；本章只引用来源页面上核对过的陈述，其余按一般概念或本站模型表述。', 'Concrete dtypes, buffer lifetimes and prefetching in FSDP / ZeRO vary by implementation and version; this chapter cites only statements checked on the source pages and phrases the rest as general concepts or as this site\'s model.'),
    l('`e.step` 的玩具模型没有 attention 与 normalization，用来展示 buffer 的生命周期，而不是 transformer 的结构。', 'The toy model of `e.step` has no attention and no normalisation; it shows buffer lifetimes, not the structure of a transformer.'),
  ],
  extensions: [
    {
      title: l('推理：另一种显存构成', 'Inference: a different memory composition'),
      body: l(
        '推理没有 gradients、optimizer state 和为 backward 保留的 activations，常驻项基本是一份 weights；但自回归生成会保存 KV cache，它随并发请求数、已生成长度和层数增长。所以“这个模型能在某个 device 上推理”对“能不能在上面训练”几乎没有信息量，反之亦然。',
        'Inference has no gradients, no optimizer state and no activations kept for backward; its resident item is essentially one copy of the weights. Autoregressive generation, however, keeps a KV cache that grows with concurrent requests, generated length and layers. So "this model can serve on a device" says almost nothing about "it can train there", and vice versa.',
      ),
    },
    {
      title: l('SFT / 参数高效微调', 'SFT / parameter-efficient fine-tuning'),
      body: l(
        '全参数微调的显存构成与预训练相同。只训练一小部分参数（adapter 一类的方法）时，gradients 与 optimizer state 只为可训练参数存在，常驻状态接近一份冻结的 weights；但 activations 仍要为 backward 保留到最早的可训练参数所在的层，这一项不会自动消失。',
        'Full fine-tuning has the same memory composition as pretraining. When only a small subset of parameters is trained (adapter-style methods), gradients and optimizer state exist only for the trainable parameters, so resident state approaches one frozen copy of the weights; activations, however, must still be kept for backward down to the earliest layer with trainable parameters, and that term does not vanish by itself.',
      ),
    },
    {
      title: l('MoE：参数多，不等于每个 token 用到的多', 'MoE: many parameters, not all used per token'),
      body: l(
        '与 dense decoder-only 主线不同，MoE 模型的参数里很大一部分是 experts，每个 token 只经过其中少数几个。常驻模型状态仍按全部参数计（每个 expert 都有 gradient 与 optimizer state），而每个 expert 收到的 token 数不均匀，使 activations 与分片后的负载都不再均匀——本章的均匀估算在这里只能当作下限式的参考。',
        'Unlike the dense decoder-only main line, a large share of an MoE model\'s parameters are experts, and each token passes through only a few. Persistent model state still counts every parameter (each expert has a gradient and optimizer state), while the uneven number of tokens per expert makes both activations and post-sharding load uneven — the uniform estimate of this chapter is then only a rough floor.',
      ),
    },
  ],
};
