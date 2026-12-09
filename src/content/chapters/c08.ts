import { l } from '@/app/i18n';
import type { Chapter } from '../types';

export const chapter: Chapter = {
  id: 'c08',
  n: 8,
  path: 'distributed',
  title: l('Data Parallel 与通信', 'Data parallel and communication'),
  question: l('多个模型副本各算各的梯度，怎样才算“同步”了？同步出来的数到底是什么？', 'Several model replicas each compute their own gradient. What does it mean for them to be "in sync", and what exactly is the number they agree on?'),

  scenario: [
    l(
      'Atlas-7B 的一次训练用 4 个 DP replica。看板上的 training loss 是“各 rank 平均 loss 的平均值”，显示 2.475。评估同学用同一批数据离线按 token 重算，得到 2.150。两边都没有 bug：这一步 rank 3 拿到的 batch 里大部分是 padding，只有 400 个有效 token，而另外三个 rank 各有约 4000 个。',
      "A training run of Atlas-7B uses 4 DP replicas. The dashboard's training loss is the average of the per-rank mean loss and reads 2.475. An evaluation engineer recomputes the same batch offline per token and gets 2.150. Neither side has a bug: in this step rank 3 received a batch that is mostly padding, with only 400 valid tokens, while the other three ranks have about 4000 each.",
    ),
    l(
      '同一周，另一个作业在第 18 000 步挂掉。最早的报错出现在 rank 0 的日志里：一次 collective 等待 30 秒后超时。值班的人据此去查 rank 0 所在 node 的网络，查了两个小时一无所获。真正的起因在 rank 2：它的数据读取卡了 45 秒，根本还没走到这次通信。',
      "In the same week another job dies at step 18,000. The earliest error is in rank 0's log: a collective timed out after waiting 30 seconds. The on-call engineer therefore inspects the network of rank 0's node for two hours and finds nothing. The real origin is rank 2: its data loading stalled for 45 seconds and it had not even reached that communication yet.",
    ),
    l(
      '这两件事是同一个问题的两面：collective 是一个“所有参与者一起完成”的操作。它在数值上精确地定义了每个 rank 贡献什么、得到什么；在时间上，它让所有 rank 的进度绑在一起。',
      'These are two faces of one fact: a collective is an operation that all participants complete together. Numerically it defines exactly what each rank contributes and receives; in time it ties the progress of all ranks together.',
    ),
  ],

  predict: {
    prompt: l(
      '4 个 rank 的平均 loss 分别是 2.1、2.0、2.2、3.6，有效 token 数分别是 4000、3900、4100、400。全局按 token 计算的平均 loss 是多少？',
      'Four ranks report mean losses of 2.1, 2.0, 2.2 and 3.6 over 4000, 3900, 4100 and 400 valid tokens. What is the global per-token mean loss?',
    ),
    options: [
      {
        label: l('2.475：四个平均值再取平均', '2.475: the average of the four means'),
        correct: false,
        feedback: l(
          '这是 (2.1 + 2.0 + 2.2 + 3.6) / 4。它让 rank 3 的 400 个 token 和 rank 2 的 4100 个 token 各占四分之一的权重，也就是 rank 3 的每个 token 被放大了 10.25 倍。',
          "That is (2.1 + 2.0 + 2.2 + 3.6) / 4. It gives rank 3's 400 tokens and rank 2's 4100 tokens a quarter of the weight each, so every token on rank 3 counts 10.25 times as much.",
        ),
      },
      {
        label: l('2.150：loss 之和除以 token 之和', '2.150: sum of losses over sum of tokens'),
        correct: true,
        feedback: l(
          '对。Σloss = 8400 + 7800 + 9020 + 1440 = 26 660，Σtoken = 12 400，26 660 / 12 400 = 2.150。实现方式是用一次 SUM AllReduce 汇总 `[loss_sum, token_count]` 两个数再相除。在实验的“梯度与 loss 口径”视图里可以改 token 数验证。',
          'Right. Σloss = 8400 + 7800 + 9020 + 1440 = 26,660, Σtokens = 12,400, and 26,660 / 12,400 = 2.150. In practice: one SUM AllReduce over the two numbers `[loss_sum, token_count]`, then a division. You can change the token counts in the "Gradient and loss scale" view of the experiment to check.',
        ),
      },
      {
        label: l('3.6：以最差的 rank 为准', '3.6: the worst rank decides'),
        correct: false,
        feedback: l('那是 MAX 归约。训练目标是所有有效 token 的平均，不是最差 rank 的值。', 'That would be a MAX reduction. The training objective is the mean over all valid tokens, not the worst rank.'),
      },
      {
        label: l('无法计算：需要每个 token 的 loss', 'Cannot be computed without per-token losses'),
        correct: false,
        feedback: l('每个 rank 的平均值乘以它的 token 数就还原出 loss 之和，所以这两组数足够了。', "Each rank's mean times its token count recovers its loss sum, so the two sets of numbers are enough."),
      },
    ],
  },

  panels: [
    {
      id: 'e.collectives',
      task: l(
        '① 在“数值语义”视图依次切换 AllReduce、AllGather、ReduceScatter，先自己手算 rank 1 的输出再对照；改一个输入格子，看恒等式检查是否仍然成立。② 切到“Ring 步骤”，单步执行 6 步：第 3 步结束时每个 rank 手里哪一块是 ✓？③ 在“梯度与 loss 口径”里把同步方式改成“只 SUM”，记下倍数；再把 rank 3 的有效 token 从 400 调到 4000，看差值如何消失。④ 在“rank 2 迟到”里把迟到时长设为 20 s 和 45 s：哪一个 rank 最先报错？⑤ 在“Bucket 与 overlap”里关掉 overlap，再把 bucket 上限调到 600 MB：暴露的通信时间怎么变？',
        '(1) In "Numeric semantics" switch between AllReduce, AllGather and ReduceScatter; work out rank 1\'s output by hand first, then compare. Edit one input cell and see whether the identity check still holds. (2) Switch to "Ring steps" and step through all 6 steps: after step 3, which chunk is ✓ on each rank? (3) In "Gradient and loss scale" set the sync to "SUM only" and note the factor; then raise rank 3\'s valid tokens from 400 to 4000 and watch the gap vanish. (4) In "Rank 2 is late" try delays of 20 s and 45 s: which rank reports first? (5) In "Buckets and overlap" turn overlap off, then raise the bucket cap to 600 MB: what happens to exposed communication?',
      ),
    },
  ],

  plain: [
    l(
      '**Data Parallel（DP）**的想法很朴素：把同一个模型复制 D 份，每份（一个 DP replica）拿不同的样本算 forward 和 backward。算完后，各副本手里的梯度不一样——因为数据不一样。如果各自直接更新，D 个副本的参数马上就不再相同。所以在 optimizer step 之前要多做一件事：让每个副本都拿到“所有副本梯度的平均”，再各自做一模一样的更新。更新前参数相同、梯度相同、更新规则相同，更新后参数自然还相同。',
      'The idea of **data parallelism (DP)** is plain: copy the same model D times and let each copy (a DP replica) run forward and backward on different samples. Afterwards the replicas hold different gradients, because their data differ. If each simply updated, the D copies would stop being identical at once. So one more thing happens before the optimizer step: every replica obtains the average of all replicas\' gradients, and then each performs exactly the same update. Same parameters before, same gradient, same update rule: same parameters after.',
    ),
    l(
      '“让每个副本都拿到所有副本的平均”就是一次 **collective communication**。它不是一方发、一方收，而是一组进程（process group）共同执行的一个操作，有三个最常用的形式：**AllReduce**（每人交 N 个数，每人拿回同样的 N 个归约结果）、**AllGather**（每人交 N 个数，每人拿回全部 k·N 个，按 rank 序排好）、**ReduceScatter**（每人交 k·N 个数，归约后切成 k 块，rank i 只拿第 i 块）。',
      '"Every replica obtains the average of all replicas" is one **collective communication**. It is not one side sending and another receiving; it is a single operation executed jointly by a process group. Three forms are used most: **AllReduce** (everyone contributes N values and receives the same N reduced values), **AllGather** (everyone contributes N values and receives all k·N, ordered by rank) and **ReduceScatter** (everyone contributes k·N values; the reduction is cut into k blocks and rank i receives only block i).',
    ),
    l(
      '这三个操作之间有一个值得记住的关系：先 ReduceScatter 再 AllGather，得到的正是 AllReduce 的结果。它不只是一个恒等式——它解释了为什么“分片”的训练方式（ZeRO / FSDP）用的是 ReduceScatter 和 AllGather：梯度归约后每个 rank 只留自己那一块，参数要用时再 gather 回来。',
      'The three are linked by a relation worth remembering: a ReduceScatter followed by an AllGather yields exactly the AllReduce result. It is more than an identity — it explains why sharded training (ZeRO / FSDP) uses ReduceScatter and AllGather: after the gradient is reduced each rank keeps only its own block, and parameters are gathered back when needed.',
    ),
    l(
      '“同步”听起来像一个开关，其实包含三个各自可能出错的口径。第一，**归约操作**是 SUM 还是别的；第二，SUM 之后**除不除以 D**；第三，每个 rank 本地的 **loss 是对样本求 mean 还是 sum**，以及这个 mean 的分母是什么（样本数？有效 token 数？）。三者一起决定最终梯度的尺度。尺度错了，训练通常不会崩，只是 learning rate 实际上变成了另一个值——这是最难发现的一类错误。',
      '"Sync" sounds like a switch but hides three conventions, each of which can go wrong. First, the **reduce operation**: SUM or something else. Second, whether the SUM is then **divided by D**. Third, whether each rank\'s local **loss is a mean or a sum** over samples, and what the denominator of that mean is (samples? valid tokens?). Together they set the scale of the final gradient. A wrong scale rarely crashes training; the learning rate simply becomes a different value in effect — the hardest kind of mistake to notice.',
    ),
    l(
      'Collective 还有一个时间上的后果：它要求组里**所有**参与者都到场，并且发出**一致**的调用（同样的操作、同样的元素个数、同样的 dtype、同样的先后顺序）。只要有一个 rank 没到、或者调用对不上，其他 rank 就只能等。于是日志里最先喊“超时”的，往往是最早到场、等得最久的那个健康 rank。',
      'A collective also has a consequence in time: it needs **all** participants of the group to show up and to issue **matching** calls (same operation, same element count, same dtype, same order). If a single rank is missing or its call does not match, the others can only wait. So the first rank to shout "timeout" in the logs is often the healthy one that arrived earliest and waited longest.',
    ),
  ],

  deep: [
    {
      title: l('DDP 的一个 step：副本、本地梯度、同步后更新', 'One DDP step: replicas, local gradients, update after sync'),
      blocks: [
        { t: 'p', s: l('设有 D 个 DP replica，参数向量 $\\theta$ 在 step 开始时在所有副本上相同。副本 r 拿到本地 batch $B_r$，计算本地 loss $L_r$ 与本地梯度 $g_r = \\nabla_\\theta L_r$。', 'Let there be D DP replicas whose parameter vector $\\theta$ is identical at the start of the step. Replica r receives its local batch $B_r$ and computes a local loss $L_r$ and a local gradient $g_r = \\nabla_\\theta L_r$.') },
        {
          t: 'tex',
          tex: '\\bar g \\;=\\; \\frac{1}{D}\\sum_{r=0}^{D-1} g_r, \\qquad \\theta \\leftarrow \\mathrm{update}(\\theta,\\; \\bar g)',
          where: [
            l('$D$：DP replica 的个数（无量纲）', '$D$: number of DP replicas (dimensionless)'),
            l('$g_r$：副本 r 的本地梯度，形状与 $\\theta$ 相同', '$g_r$: local gradient of replica r, same shape as $\\theta$'),
            l('$\\bar g$：每个副本在同步后持有的梯度；$\\sum$ 由 SUM AllReduce 完成，$1/D$ 是之后的归一化', '$\\bar g$: the gradient every replica holds after synchronisation; the $\\sum$ is the SUM AllReduce, the $1/D$ a normalisation applied afterwards'),
            l('$\\mathrm{update}$：optimizer 的更新规则；它在每个副本上独立执行，因输入相同而结果相同', '$\\mathrm{update}$: the optimizer rule; executed independently on each replica, with identical results because the inputs are identical'),
          ],
        },
        {
          t: 'list',
          items: [
            l('**复制了什么**：完整的参数、梯度缓冲区和 optimizer state，每个副本一份。DP 不为单卡省任何模型状态内存。', '**What is replicated**: full parameters, gradient buffers and optimizer state, one copy per replica. DP saves no model-state memory per device.'),
            l('**切了什么**：数据。每个副本看到不同的样本；global batch 是各副本本地 batch 的并集。', '**What is split**: the data. Each replica sees different samples; the global batch is the union of the local batches.'),
            l('**通信了什么**：每个 optimizer step 一次梯度（或等价的量）。forward 和 backward 本身不需要副本之间通信。', '**What is communicated**: gradients (or an equivalent quantity) once per optimizer step. Forward and backward themselves need no communication between replicas.'),
          ],
        },
        { t: 'p', s: l('PyTorch 的 DDP 设计说明记录了它的做法：在构造时注册 autograd hook，由它在 backward 过程中触发梯度同步；参数梯度被分进 bucket，一个 bucket 里的梯度都就绪后，对它启动一次异步的 allreduce，计算所有进程梯度的**均值**。注意该说明自述描述的是 v1.4 时的设计，具体实现细节可能随版本变化。', "PyTorch's DDP design note records its approach: autograd hooks registered at construction time trigger gradient synchronisation during backward; parameter gradients are grouped into buckets, and once the gradients of a bucket are ready an asynchronous allreduce is started on it that computes the **mean** of the gradients across processes. Note that the note says it describes the design as of v1.4; implementation details may differ between versions.") },
        {
          t: 'code',
          lang: 'text',
          kind: 'pseudocode',
          code: `# every replica r runs the same loop; theta is identical on all replicas at the top
for step in steps:
    batch_r = next(local_loader_r)          # different samples on every replica
    loss_r  = mean_over_valid_tokens(model(batch_r))
    g_r     = backward(loss_r)              # local gradient, full size
    g_sum   = ALL_REDUCE(g_r, op=SUM)       # same g_sum on every replica
    g_bar   = g_sum / D                     # normalisation: a separate decision
    theta   = optimizer_update(theta, g_bar)  # same inputs -> same theta everywhere`,
          caption: l('一个 DP step 的骨架。真实实现会把 ALL_REDUCE 拆成多个 bucket 并与 backward 重叠（见后文）。', 'Skeleton of one DP step. Real implementations split ALL_REDUCE into buckets and overlap it with backward (see below).'),
        },
      ],
    },
    {
      title: l('三个 collective 的输入输出，以及它们之间的恒等式', 'Inputs and outputs of the three collectives, and the identity between them'),
      blocks: [
        { t: 'p', s: l('以下语义来自 NCCL 的 collectives 文档。k 是参与的 rank 数，N 是每个 rank 的“单位”元素数。', "The semantics below follow NCCL's collectives page. k is the number of participating ranks and N the unit element count per rank.") },
        {
          t: 'table',
          head: [l('操作', 'Operation'), l('每个 rank 输入', 'Each rank provides'), l('每个 rank 输出', 'Each rank receives'), l('典型用途', 'Typical use')],
          rows: [
            [l('AllReduce', 'AllReduce'), l('N 个值', 'N values'), l('相同的 N 个归约值（sum / min / max 等）', 'the same N reduced values (sum, min, max, …)'), l('DP 梯度同步；汇总 loss 与 token 计数', 'DP gradient sync; totals of loss and token counts')],
            [l('AllGather', 'AllGather'), l('N 个值', 'N values'), l('k·N 个值，按 rank 序拼接', 'k·N values, concatenated in rank order'), l('把分片的参数取回成完整参数', 'fetching sharded parameters back into full ones')],
            [l('ReduceScatter', 'ReduceScatter'), l('k·N 个值', 'k·N values'), l('归约结果的第 i 块（N 个值）给 rank i', 'block i of the reduction (N values) for rank i'), l('把完整的本地梯度归约成分片梯度', 'reducing full local gradients into sharded gradients')],
          ],
        },
        { t: 'h', s: l('深入例子：四个 rank，每个 4 个整数', 'Worked example: four ranks with four integers each') },
        { t: 'p', s: l('实验的默认数组（seed 7）是：', "The experiment's default arrays (seed 7) are:") },
        {
          t: 'table',
          head: [l('rank', 'rank'), l('x[0]', 'x[0]'), l('x[1]', 'x[1]'), l('x[2]', 'x[2]'), l('x[3]', 'x[3]')],
          rows: [
            [l('0', '0'), l('−9', '−9'), l('−8', '−8'), l('9', '9'), l('4', '4')],
            [l('1', '1'), l('0', '0'), l('−2', '−2'), l('−1', '−1'), l('−5', '−5')],
            [l('2', '2'), l('1', '1'), l('4', '4'), l('−5', '−5'), l('−7', '−7')],
            [l('3', '3'), l('5', '5'), l('0', '0'), l('−6', '−6'), l('−3', '−3')],
            [l('**SUM**', '**SUM**'), l('**−3**', '**−3**'), l('**−6**', '**−6**'), l('**−3**', '**−3**'), l('**−11**', '**−11**')],
          ],
        },
        {
          t: 'list',
          items: [
            l('**AllReduce(sum)**：四个 rank 都得到 `[−3, −6, −3, −11]`。若再除以 4 得到均值 `[−0.75, −1.5, −0.75, −2.75]`——这一步除法不属于 collective。', '**AllReduce(sum)**: all four ranks receive `[−3, −6, −3, −11]`. Dividing by 4 gives the mean `[−0.75, −1.5, −0.75, −2.75]` — that division is not part of the collective.'),
            l('**ReduceScatter(sum)**：这里 k = 4、N = 1。rank 0 得到 `[−3]`，rank 1 得到 `[−6]`，rank 2 得到 `[−3]`，rank 3 得到 `[−11]`。每个 rank 只留下结果的四分之一。', '**ReduceScatter(sum)**: here k = 4 and N = 1. Rank 0 receives `[−3]`, rank 1 `[−6]`, rank 2 `[−3]`, rank 3 `[−11]`. Each rank keeps a quarter of the result.'),
            l('**AllGather** 作用在上一步的输出上：每个 rank 得到 `[−3, −6, −3, −11]`——与 AllReduce 完全相同。', '**AllGather** applied to those outputs: every rank receives `[−3, −6, −3, −11]` — identical to the AllReduce.'),
            l('**AllGather** 直接作用在原始输入上则不做任何归约：每个 rank 得到 16 个数 `[−9, −8, 9, 4, 0, −2, −1, −5, 1, 4, −5, −7, 5, 0, −6, −3]`。', '**AllGather** applied to the raw inputs reduces nothing: every rank receives the 16 values `[−9, −8, 9, 4, 0, −2, −1, −5, 1, 4, −5, −7, 5, 0, −6, −3]`.'),
          ],
        },
        {
          t: 'tex',
          tex: '\\mathrm{AllGather}\\big(\\mathrm{ReduceScatter}_{\\oplus}(x)\\big) \\;=\\; \\mathrm{AllReduce}_{\\oplus}(x)',
          where: [
            l('$x$：各 rank 的输入，每个 rank 的元素数可被 k 整除', '$x$: the inputs of the ranks, each with an element count divisible by k'),
            l('$\\oplus$：同一个归约操作（例如 sum）', '$\\oplus$: the same reduce operation on both sides (for example sum)'),
          ],
        },
        { t: 'note', s: l('整数求和与顺序无关，所以上面是逐位相等。浮点加法不满足结合律：不同的归约顺序可能让结果在最后几位上不同。这是“同配置可复现”不等于“任何条件下 bitwise 相同”的来源之一。', 'Integer sums do not depend on order, so the equality above is exact. Floating-point addition is not associative: a different reduction order can change the last bits. This is one reason why "reproducible for a configuration" is not the same as "bitwise identical under any conditions".') },
      ],
    },
    {
      title: l('通信过程：以 ring 为例，以及一个不能滥用的时间公式', 'The communication itself: a ring as the example, and a time formula not to be over-used'),
      blocks: [
        { t: 'p', s: l('数值语义没有规定“数据怎么走”。为了让通信步骤看得见，实验实现了一种教科书算法：**ring AllReduce**。D 个 rank 排成环 r → r+1，数组切成 D 块。', 'The numeric semantics do not say how the data travel. To make communication steps visible, the experiment implements one textbook algorithm: the **ring AllReduce**. D ranks form a ring r → r+1 and the array is cut into D chunks.') },
        {
          t: 'list',
          items: [
            l('**阶段一（reduce-scatter，D−1 步）**：第 s 步（从 0 计）rank r 把自己手里的第 (r − s − 1) mod D 块发给 rank r+1，后者把它累加到自己的同一块上。每一块沿环走一圈、沿途收集所有 rank 的贡献；结束时 rank r 持有归约完成的第 r 块。', '**Phase one (reduce-scatter, D−1 steps)**: in step s (from 0) rank r sends its copy of chunk (r − s − 1) mod D to rank r+1, which accumulates it into its own copy. Each chunk travels round the ring collecting every rank\'s contribution; at the end rank r holds the finished chunk r.'),
            l('**阶段二（all-gather，D−1 步）**：第 s 步 rank r 把已完成的第 (r − s) mod D 块转发给 rank r+1，后者直接覆盖。结束时每个 rank 都有全部 D 块。', '**Phase two (all-gather, D−1 steps)**: in step s rank r forwards the finished chunk (r − s) mod D to rank r+1, which overwrites its copy. At the end every rank has all D chunks.'),
          ],
        },
        { t: 'p', s: l('用上面的例子跟踪第 0 块（即 x[0]）：第 1 步 rank 1 把 0 发给 rank 2，rank 2 得到 1 + 0 = 1；第 2 步 rank 2 把 1 发给 rank 3，得到 5 + 1 = 6；第 3 步 rank 3 把 6 发给 rank 0，得到 −9 + 6 = **−3**。这正是 ReduceScatter 分给 rank 0 的值。再经过 3 步转发，四个 rank 都有 −3。实验里的每一帧都是这样在数组上真实执行出来的，最后与直接归约的结果逐元素比较。', 'Follow chunk 0 (that is, x[0]) in the example: in step 1 rank 1 sends 0 to rank 2, which now holds 1 + 0 = 1; in step 2 rank 2 sends 1 to rank 3, giving 5 + 1 = 6; in step 3 rank 3 sends 6 to rank 0, giving −9 + 6 = **−3**. That is exactly the value ReduceScatter assigns to rank 0. Three forwarding steps later all four ranks hold −3. Every frame in the experiment is executed on the arrays in this way, and the end state is compared element by element with the direct reduction.') },
        {
          t: 'tex',
          tex: 't_{\\text{ring}} \\;\\approx\\; 2(D-1)\\,\\alpha \\;+\\; \\frac{2(D-1)}{D}\\cdot\\frac{S}{\\beta}',
          where: [
            l('$D$：参与的 rank 数', '$D$: number of participating ranks'),
            l('$\\alpha$：每一轮通信的固定延迟（秒）', '$\\alpha$: fixed latency of one communication round (seconds)'),
            l('$S$：每个 rank 的完整消息大小（bytes），例如一个 bucket 的梯度', '$S$: full message size per rank (bytes), for example the gradients of one bucket'),
            l('$\\beta$：假设的每一跳有效速率（bytes/s）', '$\\beta$: assumed effective rate of one hop (bytes/s)'),
            l('$2(D-1)$：两个阶段各 D−1 步；每步每个 rank 发送 $S/D$', '$2(D-1)$: D−1 steps in each of the two phases; each rank sends $S/D$ per step'),
          ],
        },
        { t: 'p', s: l('代入实验默认值 D = 8、α = 50 µs、S = 400 MB、β = 10 GB/s：延迟项 14 × 50 µs = 0.7 ms，传输项 (14/8) × 0.04 s = 70 ms，合计约 70.7 ms。可以读出两点：传输项随 D 增长趋近 2S/β，几乎不再变大；延迟项随 D 线性增长，所以小消息、大 D 时延迟占主导。', 'With the experiment\'s defaults D = 8, α = 50 µs, S = 400 MB, β = 10 GB/s: the latency term is 14 × 50 µs = 0.7 ms and the transfer term (14/8) × 0.04 s = 70 ms, about 70.7 ms in total. Two things can be read off: the transfer term approaches 2S/β as D grows and hardly increases further; the latency term grows linearly in D, so for small messages and large D latency dominates.') },
        { t: 'note', s: l('这个公式只在“均衡、无争用、不与计算重叠”的简化条件下描述 ring 这一种算法。NCCL 的 collectives 文档没有说明它使用 ring 还是 tree；算法选择是库的内部决策，并可通过环境配置改变。链路拥塞和 overlap 也会改变实际时间。不要把它当作任何真实 collective 的性能预测，更不能说“NCCL 就是 ring”。', "The formula describes one algorithm, the ring, under the simplification of balanced ranks, no contention and no overlap with compute. NCCL's collectives page does not say whether it uses a ring or a tree; the choice is internal to the library and can be changed by environment settings. Congestion and overlap also change real timings. Do not treat it as a performance prediction of any real collective, and never claim that NCCL is a ring.") },
      ],
    },
    {
      title: l('求和、平均与 loss reduction：梯度尺度由三者共同决定', 'Sum, mean and loss reduction: three choices set the gradient scale together'),
      blocks: [
        { t: 'p', s: l('以“所有 rank 的所有样本上的平均 loss 的梯度”为参照 $g^\\star$。设每个 rank 有 b 个样本，共 D 个 rank。', 'Take as reference $g^\\star$ the gradient of the mean loss over all samples of all ranks. Let each rank have b samples and let there be D ranks.') },
        {
          t: 'table',
          head: [l('本地 loss reduction', 'Local loss reduction'), l('同步后', 'After sync'), l('实际使用的梯度', 'Gradient actually applied')],
          rows: [
            [l('mean（除以 b）', 'mean (÷ b)'), l('SUM 再 ÷ D', 'SUM then ÷ D'), l('$1 \\times g^\\star$', '$1 \\times g^\\star$')],
            [l('mean（除以 b）', 'mean (÷ b)'), l('只 SUM', 'SUM only'), l('$D \\times g^\\star$', '$D \\times g^\\star$')],
            [l('sum', 'sum'), l('SUM 再 ÷ D', 'SUM then ÷ D'), l('$b \\times g^\\star$', '$b \\times g^\\star$')],
            [l('sum', 'sum'), l('只 SUM', 'SUM only'), l('$D\\,b \\times g^\\star$', '$D\\,b \\times g^\\star$')],
          ],
        },
        { t: 'p', s: l('没有哪一行“天然正确”：只要 learning rate 是按同一口径调的，任何一行都能训练。问题出在**口径在不知情时改变**：例如把 D 从 4 改到 8 而同步方式是“只 SUM”，梯度就悄悄大了一倍。所以描述一个训练配置时，“归约操作、之后的归一化、loss 的 reduction”要一起说。', 'No row is correct by nature: any of them trains, provided the learning rate was tuned under the same convention. Trouble starts when **the convention changes unnoticed**: change D from 4 to 8 with a SUM-only sync and the gradient silently doubles. So when describing a training configuration, state the reduce operation, the later normalisation and the loss reduction together.') },
        { t: 'h', s: l('不等的有效 token 数', 'Uneven numbers of valid tokens') },
        { t: 'p', s: l('语言模型的 loss 通常对**有效 token**（labels 没被 mask 的位置）求平均。各 rank 的有效 token 数 $n_r$ 可以相差很大：padding 多少、文档长短、是否屏蔽了边界 target 都会影响它。此时“每个 rank 先求 mean、再对 rank 求平均”得到的是：', 'A language-model loss is usually averaged over **valid tokens** (positions whose labels are not masked). The number of valid tokens $n_r$ can differ a lot between ranks: padding, document lengths and masked boundary targets all affect it. Then "mean per rank, then average over ranks" gives:') },
        {
          t: 'tex',
          tex: '\\frac{1}{D}\\sum_r \\frac{\\ell_r}{n_r} \\qquad\\text{vs.}\\qquad \\frac{\\sum_r \\ell_r}{\\sum_r n_r}',
          where: [
            l('$\\ell_r$：rank r 上所有有效 token 的 loss 之和', '$\\ell_r$: sum of the loss over all valid tokens on rank r'),
            l('$n_r$：rank r 的有效 token 数', '$n_r$: number of valid tokens on rank r'),
            l('左式：简单平均；rank r 的每个 token 的权重是 $1/(D\\,n_r)$', 'left: the plain average; each token on rank r has weight $1/(D\\,n_r)$'),
            l('右式：全局按 token 加权；每个 token 的权重都是 $1/\\sum_r n_r$', 'right: the global token-weighted mean; every token has weight $1/\\sum_r n_r$'),
          ],
        },
        { t: 'p', s: l('两式只有在所有 $n_r$ 相等时才相同。用开头的数字：左式 2.475，右式 26 660 / 12 400 = 2.150。更重要的是梯度也按同样的权重被扭曲：rank 3 的 400 个 token 每个都被放大了 4100 / 400 = 10.25 倍（相对 rank 2 的 token）。', 'The two agree only when all $n_r$ are equal. With the opening numbers the left side is 2.475 and the right 26,660 / 12,400 = 2.150. More importantly the gradient is distorted with the same weights: each of rank 3\'s 400 tokens counts 4100 / 400 = 10.25 times as much as a token on rank 2.') },
        {
          t: 'list',
          items: [
            l('**修正方式一**：本地 loss 用 sum（不除以 $n_r$），用一次 SUM AllReduce 得到 $\\sum_r n_r$，再统一除以它。', '**Fix one**: use a local sum (no division by $n_r$), obtain $\\sum_r n_r$ with one SUM AllReduce, and divide by it everywhere.'),
            l('**修正方式二**：保持“mean 再平均”的同步方式，但给 rank r 的 loss 乘以 $w_r = D\\,n_r / \\sum_r n_r$。例子里 $w = (1.290,\\ 1.258,\\ 1.323,\\ 0.129)$，加权后的平均正好是 2.150。', '**Fix two**: keep the mean-then-average sync but scale rank r\'s loss by $w_r = D\\,n_r / \\sum_r n_r$. In the example $w = (1.290,\\ 1.258,\\ 1.323,\\ 0.129)$ and the weighted average is exactly 2.150.'),
            l('两种方式都要多同步一个标量（token 计数）。是否值得，取决于 $n_r$ 的差异有多大；本站模型不判断哪种目标对模型质量更好，只指出两个数不是同一个量。', 'Both need one extra scalar to be synchronised (the token count). Whether that is worth it depends on how much the $n_r$ differ; this site\'s model does not judge which objective gives a better model, it only shows that the two numbers are not the same quantity.'),
          ],
        },
      ],
    },
    {
      title: l('Gradient bucketing、通信顺序、与 backward 重叠、accumulation', 'Gradient bucketing, communication order, overlap with backward, accumulation'),
      blocks: [
        { t: 'p', s: l('一个模型有很多参数张量。对每个张量单独 allreduce，固定延迟 α 会被付很多次；等全部梯度算完再做一次大的 allreduce，通信又完全排在 backward 之后。**Bucketing** 是折中：把参数分成若干 bucket，一个 bucket 的梯度都就绪就立刻开始它的 allreduce，此时 backward 还在算更靠前的层——通信和计算**重叠**了。', 'A model has many parameter tensors. An allreduce per tensor pays the fixed latency α many times; one big allreduce after all gradients are done puts all communication after backward. **Bucketing** is the compromise: parameters are grouped into buckets, and as soon as all gradients of a bucket are ready its allreduce starts while backward is still computing earlier layers — communication and computation **overlap**.') },
        { t: 'p', s: l('实验中的教学模型：6 个参数张量（embed 120 MB，block0–3 各 90 MB，head 60 MB），按注册顺序的**逆序**装桶（backward 先算出靠近输出的层的梯度），上限 180 MB，得到 4 个 bucket：', "The experiment's teaching model: 6 parameter tensors (embed 120 MB, block0–3 at 90 MB each, head 60 MB), filled into buckets in **reverse** registration order (backward produces the gradients of layers near the output first) with a 180 MB cap, giving 4 buckets:") },
        {
          t: 'table',
          head: [l('bucket', 'bucket'), l('参数', 'parameters'), l('大小', 'size'), l('梯度就绪', 'gradients ready'), l('allreduce', 'allreduce')],
          rows: [
            [l('b0', 'b0'), l('head, block3', 'head, block3'), l('150 MB', '150 MB'), l('75 ms', '75 ms'), l('75–151 ms', '75–151 ms')],
            [l('b1', 'b1'), l('block2, block1', 'block2, block1'), l('180 MB', '180 MB'), l('165 ms', '165 ms'), l('165–256 ms', '165–256 ms')],
            [l('b2', 'b2'), l('block0', 'block0'), l('90 MB', '90 MB'), l('210 ms', '210 ms'), l('256–302 ms', '256–302 ms')],
            [l('b3', 'b3'), l('embed', 'embed'), l('120 MB', '120 MB'), l('270 ms', '270 ms'), l('302–363 ms', '302–363 ms')],
          ],
        },
        { t: 'p', s: l('（假设：backward 每 MB 梯度 0.5 ms；每次 allreduce 为 1 ms + 大小 / 2 GB/s；通信单通道串行，且不拖慢 backward。）backward 在 270 ms 结束，通信总共 274 ms，其中 181 ms 被 backward 遮住，**暴露**出来的只有 93 ms：step 在 363 ms 结束，而不是 270 + 274 = 544 ms。关掉 overlap，暴露的通信就是全部 274 ms。', '(Assumptions: backward takes 0.5 ms per MB of gradient; an allreduce takes 1 ms + size / 2 GB/s; one serial channel; communication does not slow backward down.) Backward ends at 270 ms; communication totals 274 ms, of which 181 ms is hidden behind backward and only 93 ms is **exposed**: the step ends at 363 ms rather than 270 + 274 = 544 ms. With overlap off, all 274 ms are exposed.') },
        {
          t: 'list',
          items: [
            l('**总有一段无法重叠**：最后一个 bucket 要等 backward 结束才就绪。把 bucket 上限调得很大（只有 1 个 bucket），重叠就完全消失。', '**Some part can never overlap**: the last bucket is ready only when backward ends. Make the cap very large (a single bucket) and overlap disappears entirely.'),
            l('**顺序是契约的一部分**：所有 rank 必须以相同的顺序对相同的 bucket 发起 allreduce。DDP 设计说明指出，各进程 allreduce 顺序不一致会导致错误结果或 backward 挂起。', '**Order is part of the contract**: all ranks must issue allreduces on the same buckets in the same order. The DDP design note states that a mismatched allreduce order across processes can give wrong results or hang backward.'),
            l('**重叠不是免费的**：真实系统里通信与计算会争用内存带宽等资源；本模型假设互不影响，因此给出的是重叠收益的上界。', '**Overlap is not free**: in real systems communication and computation compete for resources such as memory bandwidth; this model assumes no interference and therefore gives an upper bound on the benefit.'),
          ],
        },
        { t: 'h', s: l('Gradient accumulation 与 no_sync 的思路', 'Gradient accumulation and the no_sync idea') },
        { t: 'p', s: l('Gradient accumulation 把一个 optimizer step 拆成 A 个 micro-batch：每个 micro-batch 做 forward / backward 并把梯度**累加**在缓冲区里，第 A 个之后才更新。如果每个 micro-batch 都同步一次，就付了 A 次通信；但 SUM 是线性的——“先各自累加 A 次，再同步一次”与“同步 A 次再相加”得到同一个梯度：', 'Gradient accumulation splits one optimizer step into A micro-batches: each runs forward / backward and **adds** its gradient to a buffer, and the update happens only after the A-th. Synchronising every micro-batch pays for A communications; but SUM is linear — accumulating A times locally and synchronising once gives the same gradient as synchronising A times and adding:') },
        {
          t: 'tex',
          tex: '\\sum_{r}\\Big(\\sum_{m=1}^{A} g_{r,m}\\Big) \\;=\\; \\sum_{m=1}^{A}\\Big(\\sum_{r} g_{r,m}\\Big)',
          where: [l('$g_{r,m}$：rank r 在第 m 个 micro-batch 上的本地梯度', '$g_{r,m}$: local gradient of rank r on micro-batch m'), l('$A$：gradient accumulation 步数', '$A$: gradient accumulation steps')],
        },
        { t: 'p', s: l('所以可以在前 A−1 个 micro-batch 上**跳过同步**（no_sync 风格的上下文就是这个思路），只在最后一个上同步。实验里 A = 4 时：每次同步都做，step 约 1992 ms；只同步最后一次，约 1713 ms；两种方式累积出的整数梯度逐元素相同。适用条件是：中间的 micro-batch 之间不需要参数一致（没有中途的 optimizer step），并且归一化按 D × A 的总量来做。', 'So synchronisation can be **skipped** on the first A−1 micro-batches (this is the idea behind a no_sync-style context) and done only on the last. In the experiment with A = 4: syncing every time gives a step of about 1992 ms, syncing only the last about 1713 ms, and the accumulated integer gradients are identical element by element. The conditions: no parameter agreement is needed between the intermediate micro-batches (no optimizer step in between), and normalisation accounts for the total D × A.') },
      ],
    },
    {
      title: l('Collective 的契约，以及为什么一个 rank 的问题表现为别人的超时', "The contract of a collective, and why one rank's problem shows up as someone else's timeout"),
      blocks: [
        { t: 'p', s: l('一次 collective 要成立，组内所有参与者必须就以下几点达成一致。它们不是在运行时“协商”出来的，而是靠每个 rank 运行同一份代码、走到同一个位置来保证的。', 'For a collective to be valid, all participants of the group must agree on the following. Nothing is negotiated at run time; agreement comes from every rank running the same code and reaching the same point.') },
        {
          t: 'table',
          head: [l('契约项', 'Contract item'), l('含义', 'Meaning'), l('不一致时的典型表现', 'Typical symptom when violated')],
          rows: [
            [l('参与者', 'participants'), l('process group 的全部成员都发起调用', 'every member of the process group issues the call'), l('其余成员一直等待，直到超时', 'the others wait until a timeout')],
            [l('操作与归约类型', 'operation and reduce op'), l('同是 AllReduce(sum) 等', 'all issue AllReduce(sum), etc.'), l('挂起或结果错误', 'a hang or wrong results')],
            [l('shape / 元素数', 'shape / element count'), l('每个 rank 传入的元素数符合该操作的约定', 'each rank passes the element count the operation expects'), l('挂起、报错或越界', 'a hang, an error or out-of-bounds data')],
            [l('dtype', 'dtype'), l('元素大小与解释方式一致', 'same element size and interpretation'), l('字节被按另一种类型解释：数值错误', 'bytes interpreted as another type: wrong numbers')],
            [l('顺序', 'order'), l('第 n 次调用在所有 rank 上指的是同一个张量 / bucket', 'the n-th call refers to the same tensor / bucket on all ranks'), l('若大小恰好相同：静默地把不同张量加在一起', 'if sizes happen to match: different tensors are silently added together')],
          ],
        },
        { t: 'p', s: l('最后一行最危险：顺序错位但 shape 碰巧相同时，什么都不会报错。实验的引擎把这些不一致作为显式的错误对象返回；真实的库未必能检测出来。', 'The last row is the most dangerous: when the order is off but shapes happen to match, nothing reports an error. The experiment\'s engine returns such mismatches as explicit error objects; a real library may not detect them.') },
        { t: 'h', s: l('迟到的 rank', 'A late rank') },
        { t: 'p', s: l('教学模型：collective 要等所有参与者进入才能推进；一个 rank 进入后等待超过阈值就报 timeout 并使作业中止。设 rank 0、1、3 分别在 1.0 s、1.2 s、1.1 s 进入，阈值 30 s。', 'Teaching model: a collective cannot progress until all participants have entered; a rank that has waited longer than the limit after entering reports a timeout and the job aborts. Let ranks 0, 1 and 3 enter at 1.0 s, 1.2 s and 1.1 s, with a 30 s limit.') },
        {
          t: 'list',
          items: [
            l('**rank 2 晚 20 s**（21.1 s 进入）：没有超时。collective 正常完成，数值正确；只是另外三个 rank 各空等约 20 s。日志里没有任何错误，只有一个很慢的 step——这类“隐形等待”要靠各 rank 的阶段计时才能看出来。', '**Rank 2 is 20 s late** (enters at 21.1 s): no timeout. The collective completes with correct values; the other three ranks merely idle for about 20 s each. No log shows an error, only a very slow step — such hidden waits are visible only in per-rank phase timings.'),
            l('**rank 2 晚 45 s**（46.1 s 进入）：rank 0 在 31.0 s 最先报 timeout，随后 rank 3（31.1 s）和 rank 1（31.2 s）。rank 2 到达时 group 已经中止。', '**Rank 2 is 45 s late** (enters at 46.1 s): rank 0 reports a timeout first at 31.0 s, then rank 3 (31.1 s) and rank 1 (31.2 s). When rank 2 arrives the group has already been aborted.'),
            l('**rank 2 已经失败**：三个幸存者同样超时；rank 2 在这次 collective 上不会留下任何日志——它的线索在更早的地方。', '**Rank 2 has failed**: the three survivors time out in the same way; rank 2 logs nothing about this collective — its clue lies earlier.'),
          ],
        },
        { t: 'note', s: l('结论：**最先报 timeout 的 rank 是等得最久的，不是出问题的**。一个 collective 超时只说明“某个参与者没有按时完成它的那一份”，它既不能证明网络有故障，也不能指出是谁。排查时要对齐各 rank 的时间线，找“谁最后进入、它之前卡在哪个阶段”（数据读取、checkpoint 写入、被抢占、OOM……）。', 'Conclusion: **the first rank to report a timeout is the one that waited longest, not the one that went wrong**. A collective timeout says only that some participant did not complete its part in time; it neither proves a network fault nor names the culprit. To investigate, align the timelines of all ranks and find who entered last and which phase it was stuck in before (data loading, checkpoint writing, preemption, OOM, …).') },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('每个 optimizer step 同步完整梯度（DDP 风格）', 'Synchronise full gradients every optimizer step (DDP style)'),
      when: l('模型状态放得进单卡；希望实现简单、每个副本独立可检查', 'Model state fits on one device; simplicity matters and each replica should be inspectable on its own'),
      cost: l('每卡一份完整的参数、梯度、optimizer state；每步通信量与模型大小成正比', 'A full copy of parameters, gradients and optimizer state per device; traffic per step proportional to model size'),
    },
    {
      option: l('小 bucket vs 大 bucket', 'Small buckets vs large buckets'),
      when: l('小 bucket：更早开始通信、重叠更多；大 bucket：固定延迟付得更少', 'Small: communication starts earlier and overlaps more; large: the fixed latency is paid fewer times'),
      cost: l('小 bucket 多付 α；大 bucket 的最后一段通信全部暴露。最优点取决于 α、带宽与各层 backward 的时间分布', 'Small buckets pay α more often; with large buckets the last stretch of communication is fully exposed. The optimum depends on α, bandwidth and how backward time is spread over layers'),
    },
    {
      option: l('Gradient accumulation + 跳过中间同步', 'Gradient accumulation with intermediate syncs skipped'),
      when: l('想要更大的有效 batch 但单卡放不下；micro-batch 之间不需要参数一致', 'A larger effective batch is wanted but does not fit on a device; no parameter agreement is needed between micro-batches'),
      cost: l('每个 optimizer step 的计算时间变成 A 倍；归一化必须按 D × A 的总量重新核对', 'Compute time per optimizer step grows A-fold; normalisation must be re-checked against the total D × A'),
    },
    {
      option: l('rank 平均 loss 的简单平均 vs 全局按 token 加权', 'Plain average of rank means vs global token-weighted mean'),
      when: l('各 rank 有效 token 数几乎相同时两者一致，简单平均少同步一个标量', 'When valid-token counts are nearly equal the two coincide and the plain average syncs one scalar fewer'),
      cost: l('token 数差异大时，简单平均放大了 token 少的 rank；全局加权需要额外汇总 token 计数', 'With very different counts the plain average over-weights ranks with few tokens; the global form needs the token counts to be totalled as well'),
    },
    {
      option: l('长超时 vs 短超时', 'Long timeout vs short timeout'),
      when: l('长：容忍偶发的慢 rank（例如一次慢的数据读取）；短：尽快释放被挂住的资源', 'Long: tolerates an occasional slow rank (a slow read, say); short: frees hung resources quickly'),
      cost: l('长超时让真正失败的作业白占资源更久；短超时把“慢”变成“挂”，而且报错位置仍不是起因', 'A long timeout lets a truly failed job hold resources longer; a short one turns "slow" into "dead", and the error location still is not the origin'),
    },
  ],

  bridge: [
    {
      concept: l('AllReduce ≈ 分布式聚合（combine + reduce）', 'AllReduce ≈ distributed aggregation (combine + reduce)'),
      link: l('每个 rank 先在本地算出部分结果，再跨节点归约成全局值——和 Spark 里先 map-side combine 再 reduce 的结构相同；SUM 可结合、可交换，所以可以分块、换顺序。', 'Each rank first computes a partial result locally, then the partials are reduced across nodes into a global value — the same structure as a map-side combine followed by a reduce in Spark; SUM is associative and commutative, so it can be chunked and reordered.'),
      boundary: l('Spark 的聚合结果只回到一个地方（driver 或下游 stage），并且 task 可以独立重试。AllReduce 的结果要回到**每一个**参与者，而且是同步的、每秒发生多次、没有 task 级重试：一个参与者失败，整个 step 失败。', 'A Spark aggregate returns to one place (the driver or a downstream stage) and tasks retry independently. An AllReduce result returns to **every** participant, synchronously, several times a second, with no task-level retry: if one participant fails, the whole step fails.'),
    },
    {
      concept: l('慢 rank ≈ straggler task', 'A slow rank ≈ a straggler task'),
      link: l('一个 stage 要等最慢的 task；一个 collective 要等最晚进入的 rank。两边的诊断方法也类似：看每个参与者的阶段耗时，而不是看总耗时。', 'A stage waits for its slowest task; a collective waits for the rank that enters last. The diagnosis is similar too: look at per-participant phase timings, not at the total.'),
      boundary: l('批处理可以用 speculative execution 再跑一份慢 task。训练的 rank 带着不可替代的状态（它那份数据位置、模型或分片），不能简单地“另起一个”；慢 rank 只能被等待，或者让整个作业从 checkpoint 重来。', 'Batch engines can speculatively run a second copy of a slow task. A training rank carries irreplaceable state (its data position, its model copy or shard) and cannot simply be duplicated; a slow rank can only be waited for, or the whole job restarts from a checkpoint.'),
    },
    {
      concept: l('按 token 加权 ≈ “平均值的平均值”陷阱', 'Token weighting ≈ the average-of-averages trap'),
      link: l('SQL 里对各分区的 AVG 再取 AVG 得不到全表 AVG，必须汇总 SUM 和 COUNT 再相除。不等 token 的 loss 是完全相同的问题，修正方式也相同：同步 `[loss_sum, token_count]`。', 'In SQL the AVG of per-partition AVGs is not the table AVG; SUM and COUNT must be totalled and divided. Loss over uneven token counts is exactly the same problem with the same fix: synchronise `[loss_sum, token_count]`.'),
      boundary: l('报表里这只是一个数字错了。训练里同样的权重也作用在**梯度**上：它改变的是模型实际在优化的目标，而且不会有任何校验报警。', 'In a report this is one wrong number. In training the same weights also act on the **gradient**: they change the objective the model is actually optimising, and no validation will raise an alarm.'),
    },
  ],

  transfer: {
    q: l(
      '一个 Spark 作业在 reduce 阶段因 FetchFailed 失败，报错的 executor 是 E7。你会直接认定 E7 所在机器的网络有问题吗？把这个推理搬到“rank 0 报 collective timeout”上，结论有什么相同和不同？',
      'A Spark job fails in the reduce stage with a FetchFailed error reported by executor E7. Would you conclude that the network of E7\'s machine is at fault? Carry the reasoning over to "rank 0 reports a collective timeout": what is the same and what differs?',
    ),
    a: l(
      '相同：报错的是**消费者**，起因常在**生产者**——FetchFailed 往往是提供 shuffle 数据的那个 executor 丢了或太慢；collective timeout 是等待者报的，起因是没到场的 rank。两边都要去看“对方”在那个时刻的状态，而不是报错者本身。不同：Spark 可以只重算丢失的 map 输出再重试这个 stage；collective 没有这种局部恢复，所有 rank 的状态已经绑在同一个 step 上，通常只能整体从最近的 checkpoint 恢复。因此训练侧更依赖事前的可观测性：每个 rank 的阶段计时和“进入 collective 的时刻”要记录下来，否则事后只剩一条指向错误位置的超时日志。',
      'The same: the error is reported by the **consumer** while the origin is often the **producer** — a FetchFailed usually means the executor serving the shuffle data was lost or too slow; a collective timeout is reported by a waiter while the origin is the rank that did not show up. In both cases look at the state of the other side at that moment, not at the reporter. Different: Spark can recompute just the lost map outputs and retry the stage; a collective has no such partial recovery, since the state of all ranks is tied to the same step, and the job usually restarts as a whole from the latest checkpoint. Training therefore depends more on observability recorded in advance: per-rank phase timings and the time each rank entered the collective, or else all that remains afterwards is one timeout line pointing at the wrong place.',
    ),
  },

  interview: [
    {
      q: 'In data-parallel training, how do the replicas stay identical, and what determines the scale of the gradient they apply?',
      explainZh: '考察是否理解 DP 的不变量（更新前参数相同 + 同步后梯度相同 → 更新后参数相同），以及能否把“归约操作、归一化、loss reduction”分开说清，而不是笼统地说“梯度取平均”。',
      answerEn:
        'Each replica holds a full copy of the parameters and computes a local gradient on its own samples. Before the optimizer step the gradients are combined with a collective — typically a SUM AllReduce, bucket by bucket — so every replica holds the same reduced gradient, and since parameters, gradient and update rule are the same, the parameters stay identical. The scale depends on three separate choices: the reduce operation, whether the sum is divided by the number of replicas, and whether the local loss is a mean or a sum (and over what: samples or valid tokens). With a local mean over b samples and sum-then-divide-by-D, the result equals the gradient of the global mean loss when all replicas have the same count; with a plain sum it is D times larger, which acts like a different learning rate. If valid-token counts differ across replicas, averaging per-replica means is not the token-weighted global mean; I would sync the loss sum and the token count and divide. I would state these conventions explicitly whenever the world size or batch layout changes.',
      followUps: ['What changes if you add gradient accumulation with A micro-batches?', 'How would you detect a wrong gradient scale if training does not diverge?', 'Why can floating-point results differ between two runs with a different number of replicas?'],
      mistakes: [
        l('只说“DDP 会平均梯度”，不区分 SUM、除以 D 和 loss 的 reduction。', 'Saying only "DDP averages gradients" without separating SUM, division by D and the loss reduction.'),
        l('认为各 rank 的平均 loss 再平均就是全局 loss，不考虑有效 token 数不同。', 'Assuming the average of per-rank mean losses is the global loss regardless of differing valid-token counts.'),
        l('认为 DP 能减少单卡模型状态内存。', 'Believing DP reduces model-state memory per device.'),
      ],
    },
    {
      q: 'Explain AllReduce, AllGather and ReduceScatter. How are they related, and is AllReduce always implemented as a ring?',
      explainZh: '考察对 collective 输入 / 输出语义的精确掌握（每个 rank 交多少、拿回多少、顺序如何），恒等式，以及是否会把“一种教学算法”误说成某个库的固定实现。',
      answerEn:
        'With k ranks: AllReduce takes N values from each rank and gives every rank the same N reduced values (sum, min, max and so on). AllGather takes N values from each and gives every rank all k·N values ordered by rank. ReduceScatter takes k·N values from each, reduces element-wise, and gives rank i only block i of N values. ReduceScatter followed by AllGather equals AllReduce for the same operation; that decomposition is why sharded training reduce-scatters gradients and all-gathers parameters. A ring is one way to implement it: 2(D−1) rounds, each rank sending S/D per round, so roughly 2(D−1)α + 2(D−1)/D · S/β under balanced, uncontended conditions — bandwidth-efficient but with latency linear in D. I would not say a real library always uses a ring: algorithm choice depends on hardware, message size and configuration, and the NCCL collectives documentation specifies the semantics, not the algorithm. For floating-point sums the reduction order can also change the last bits.',
      followUps: ['What must all ranks agree on for a collective to be valid?', 'When does the latency term dominate the ring estimate?', 'Why does the last gradient bucket limit how much communication can overlap with backward?'],
      mistakes: [
        l('说“NCCL 的 AllReduce 就是 ring”。', 'Stating that NCCL\'s AllReduce is a ring.'),
        l('把 AllGather 说成有归约，或把 ReduceScatter 的输出说成每个 rank 都拿到完整结果。', 'Describing AllGather as reducing, or ReduceScatter as giving every rank the full result.'),
        l('把 ring 时间公式当作真实集群的性能预测。', 'Using the ring formula as a performance prediction for a real cluster.'),
      ],
    },
    {
      q: 'A distributed training job fails with a collective timeout reported first by rank 0. How do you find the root cause?',
      explainZh: '考察系统诊断思路：能否意识到 collective 是“所有人一起完成”的操作，报错者通常是等待者；能否提出可验证的证据而不是直接归因网络。',
      answerEn:
        'A collective only progresses when every participant has entered it with a matching call, so the rank that reports the timeout first is usually the one that entered earliest and waited longest, not the one at fault. I would not start from rank 0\'s network. First I would line up per-rank timelines around that step: which rank entered the collective last, or never did? Then look at what that rank was doing before: stuck in data loading or decode, writing a checkpoint, hit by an out-of-memory error or preemption, or already dead (in which case it logs nothing about this collective and its clue is earlier). I would also check for a contract mismatch — a rank taking a different code path so its call differs in order, shape or dtype — which can hang in the same way. Only if all ranks entered on time and the exchange itself stalled would I suspect the link, and I would want link-level evidence for that. The general rule: a timeout proves a participant did not complete its part; it does not prove where or why.',
      followUps: ['What would you log in advance to make this diagnosis fast?', 'How does a late-but-within-timeout rank show up, given that nothing errors?', 'Why can the job not simply retry the collective without the missing rank?'],
      mistakes: [
        l('看到 timeout 就认定是网络故障，或认定报错的 rank 是坏的。', 'Reading a timeout as a network fault, or assuming the reporting rank is the broken one.'),
        l('忽略“已失败的 rank 不会在这次 collective 上留下日志”。', 'Forgetting that a failed rank leaves no log about this collective.'),
        l('没有区分“慢但完成”（隐形等待）与“超时中止”。', 'Not separating slow-but-completed (a hidden wait) from timeout-and-abort.'),
      ],
    },
  ],

  sources: ['ddp', 'nccl', 'fsdp2'],
  assumptions: [
    l('所有数值例子使用 4 个 rank、每个 4 个整数的教学数组；ring、bucket 调度、迟到 / 超时模型和时间估算都是本站的教学模型，不是任何通信库或框架的实现。', 'All numeric examples use teaching arrays of four ranks with four integers each; the ring, the bucket schedule, the late-rank / timeout model and the time estimate are this site\'s teaching models, not the implementation of any communication library or framework.'),
    l('AllReduce / AllGather / ReduceScatter 的输入输出语义依据 NCCL collectives 文档；该文档没有说明所用算法，本章因此不对真实库的算法作任何断言。', 'The input / output semantics of AllReduce, AllGather and ReduceScatter follow the NCCL collectives page; the page does not state the algorithm used, so this chapter makes no claim about the algorithm of any real library.'),
    l('关于 DDP 的陈述限于其设计说明记录的三点（autograd hook 触发同步；bucket 就绪后异步 allreduce 求均值，大小由 bucket_cap_mb 配置；allreduce 顺序不一致会出错或挂起），该说明自述描述的是 v1.4 时的状态。“按注册逆序装桶”“单通道串行”是本章模型的假设。', 'Statements about DDP are limited to the three points its design note records (autograd hooks trigger sync; an asynchronous allreduce computing the mean once a bucket is ready, sized by bucket_cap_mb; mismatched allreduce order gives errors or hangs); the note says it describes the state as of v1.4. Filling buckets in reverse registration order and a single serial channel are assumptions of this chapter\'s model.'),
    l('时间数值（ms、s）全部来自可编辑的虚构参数，不是任何硬件的 benchmark。', 'All timings (ms, s) come from editable fictional parameters and are not benchmarks of any hardware.'),
    l('本章不判断哪种 loss 归一化对模型质量更好，只说明不同口径给出不同的量。', 'The chapter does not judge which loss normalisation gives a better model; it only shows that different conventions yield different quantities.'),
  ],

  extensions: [
    {
      title: l('Fully sharded（ZeRO-3 / FSDP）中的 collective', 'Collectives in fully sharded training (ZeRO-3 / FSDP)'),
      body: l(
        '本章的恒等式在分片训练里被拆开使用：FSDP 教程描述为 forward / backward 之前把分片参数 all-gather 成完整参数、之后重新分片，本地完整梯度经 reduce-scatter 变成分片梯度。与 DDP 相比，每个 rank 平时只存 1/D 的状态，代价是每步多出参数的 gather 通信。下一章比较它与 TP 的区别。',
        'The identity of this chapter is used in two halves by sharded training: the FSDP tutorial describes all-gathering sharded parameters into full ones before forward / backward and re-sharding afterwards, and reduce-scattering full local gradients into sharded gradients. Compared with DDP each rank stores only 1/D of the state at rest, at the price of parameter-gather traffic every step. The next chapter contrasts it with TP.',
      ),
    },
    {
      title: l('推理服务为什么不需要这些', 'Why inference serving needs none of this'),
      body: l(
        '在线推理的多个副本之间没有需要保持一致的可变状态：每个请求只做 forward，副本互不通信。DP 训练的全部复杂性来自“每一步都要让 D 份可变的参数保持相同”。',
        'Replicas of an online inference service share no mutable state that must stay consistent: each request is a forward pass and replicas do not talk to each other. All the complexity of DP training comes from keeping D mutable copies of the parameters identical at every step.',
      ),
    },
  ],
};
