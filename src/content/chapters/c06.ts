import { l } from '@/app/i18n';
import type { Chapter } from '../types';

/**
 * Chapter 06. Numbers in the worked examples are read from engine/checkpoint.ts with DEFAULT_CKPT
 * (24 steps, 2 DP replicas, 2 samples per replica per step, checkpoint every 4 steps, 2 s per step,
 * 6 s per write, 1 s snapshot copy, failure at t = 41 s); tests/checkpoint.test.ts pins them.
 */
export const chapter: Chapter = {
  id: 'c06',
  n: 6,
  path: 'platform',
  title: l('Checkpoint、恢复与复现', 'Checkpoint, resume and reproducibility'),
  question: l('节点故障之后，训练到底回到了哪一步、接着读哪一条样本？“能加载模型”和“能恢复训练”之间差了哪些状态？', 'After a node failure, which step does training actually return to, and which sample does it read next? What state separates "can load the model" from "can resume training"?'),

  scenario: [
    l(
      '一个小训练：24 个 optimizer step，2 个 DP replica，每个 replica 每步 2 条样本，共 96 条样本、计划每条恰好消费一次。每 4 个 step 异步写一次 checkpoint：先花 1 秒把快照拷到主机内存，再用 6 秒在后台上传。t = 41 秒时一个节点故障。',
      'A small run: 24 optimizer steps, 2 DP replicas, 2 samples per replica per step — 96 samples, each planned to be consumed exactly once. A checkpoint is written asynchronously every 4 steps: 1 second to copy a snapshot into host memory, then 6 seconds of background upload. At t = 41 s a node fails.',
    ),
    l(
      '故障时 step 18 刚算完，checkpoint 目录里有四个：`ckpt-0004`、`ckpt-0008`、`ckpt-0012` 和 `ckpt-0016`。前三个有 COMMIT 标记；最新的 `ckpt-0016` 从 t = 36 开始上传，本应在 t = 42 提交，故障时写到了六分之五：两个参数分片完整，元数据文件只有一半，没有 COMMIT 标记。',
      'At the failure step 18 has just finished and the checkpoint folder holds four directories: `ckpt-0004`, `ckpt-0008`, `ckpt-0012` and `ckpt-0016`. The first three carry a COMMIT marker; the newest, `ckpt-0016`, started uploading at t = 36 and should have committed at t = 42, so it is five-sixths written: both parameter shards complete, the metadata file half written, no COMMIT marker.',
    ),
    l(
      '作业自动重启。global step 继续往上数，loss 曲线与故障前平滑衔接，没有任何报错。几天后的数据审计却发现：96 条样本里有 48 条被消费了两次，另有 48 条一次也没有被消费。',
      'The job restarts automatically. The global step keeps counting, the loss curve joins the pre-failure curve smoothly, and nothing reports an error. A data audit days later nevertheless finds that 48 of the 96 samples were consumed twice and another 48 never.',
    ),
  ],

  predict: {
    prompt: l(
      '已知：恢复时加载的是通过校验的 `ckpt-0012`，global step 从 12 继续，下一步的学习率也与计划一致。最可能是哪一类状态没有被恢复？',
      'Given: the resume loaded the verified `ckpt-0012`, the global step continues from 12 and the next step\'s learning rate matches the plan. Which kind of state was most likely not restored?',
    ),
    options: [
      {
        label: l('模型参数：加载了未完成的 `ckpt-0016` 的一部分。', 'Model parameters: part of the unfinished `ckpt-0016` was loaded.'),
        correct: false,
        feedback: l('题目已经说明加载的是通过校验的 `ckpt-0012`。未完成的 checkpoint 是需要单独排除的另一个原因；它造成的是状态不一致，而不是成对出现的重复与漏读。', 'The question states that the verified `ckpt-0012` was loaded. An unfinished checkpoint is a separate cause to rule out on its own; it produces inconsistent state, not matched duplicates and skips.'),
      },
      {
        label: l('Optimizer 与 scheduler 状态：只加载了权重。', 'Optimizer and scheduler state: only weights were loaded.'),
        correct: false,
        feedback: l('只加载权重时 global step 会回到 0，学习率会重新 warm-up（本模型中是峰值的 0.17 而不是计划的 0.65），而且最终模型会包含 12 + 24 = 36 次更新。题目中 step 与 LR 都是对的。', 'With weights only the global step returns to 0 and the learning rate warms up again (0.17 of peak instead of the planned 0.65 in this model), and the final model would contain 12 + 24 = 36 updates. Here step and LR are both correct.'),
      },
      {
        label: l('每个 replica 的 sampler / loader 位置：模型回到 step 12，数据回到位置 0。', 'Each replica\'s sampler / loader position: the model returned to step 12, the data to position 0.'),
        correct: true,
        feedback: l('对。剩下的 12 个 step 重新读取了计划的前 12 步样本（每 replica 24 条，共 48 条，重复），而计划的后 12 步样本（48 条）永远没有被读到。重复数 = 漏读数 = dp × micro-batch × min(c, T − c) = 2 × 2 × 12。', 'Right. The remaining 12 steps re-read the samples of the plan\'s first 12 steps (24 per replica, 48 in all — duplicates), and the samples of the plan\'s last 12 steps (48) were never read. Duplicates = skips = dp × micro-batch × min(c, T − c) = 2 × 2 × 12.'),
      },
      {
        label: l('没有状态丢失：这是 shuffle 的正常随机性。', 'No state was lost: this is the normal randomness of shuffling.'),
        correct: false,
        feedback: l('无放回的 epoch 计划里每条样本恰好出现一次，shuffle 只改变顺序。成对出现的 48 重复 + 48 漏读是一整段位置被平移的特征。', 'In a without-replacement epoch plan every sample appears exactly once; shuffling changes only the order. A matched 48 duplicates + 48 skips is the signature of a whole range of positions being shifted.'),
      },
    ],
  },

  panels: [
    {
      id: 'd.checkpoint',
      task: l(
        '保持默认配置（异步，故障在 t = 41）。先看 checkpoint 目录表：哪个被拒绝、为什么、加载的是哪个。然后依次切换四种恢复方式，每次只记三个数：恢复点、被消费两次的样本、从未被消费的样本。最后选“按目录名取最新”并关闭完整性校验：样本轨迹是否显示异常？危险标记说了什么？再关闭故障注入，比较同步与异步的“写 checkpoint 造成的停顿”；然后在异步模式下把间隔调到 1 个 step、写入耗时调到 10 秒：时间线上出现了什么新的等待？把 staging 容量从 2 调到 4 再看。',
        'Keep the defaults (async, failure at t = 41). First read the checkpoint directory table: which one is rejected, why, and which one is loaded. Then switch through the four resume variants, noting three numbers each time: recovery point, samples consumed twice, samples never consumed. Finally choose "latest by directory name" and turn the integrity check off: does the sample trail show anything wrong? What does the hazard flag say? Then turn failure injection off and compare the "pause caused by checkpointing" of sync and async; in async mode set the interval to 1 step and the write time to 10 s: what new waiting appears on the timeline? Raise the staging capacity from 2 to 4 and look again.',
      ),
    },
    {
      id: 'd.lifecycle',
      task: l('回到生命周期面板，确认 Resume 分支只在存在已提交 checkpoint 时才是合法转移。', 'Return to the lifecycle panel and confirm that the Resume branch is a legal transition only when a committed checkpoint exists.'),
    },
  ],

  plain: [
    l(
      '“checkpoint”这个词在两个完全不同的地方出现，先把它们分开。**Activation checkpointing**（也叫 recomputation）是一种显存技术：前向时不保存某些中间激活，反向需要时再算一遍，用额外计算换激活显存。它不写任何文件，进程一死就什么都没有。**Training checkpoint** 是把训练状态持久化到存储上，目的是故障后能继续。这一章讲的是后者。',
      'The word "checkpoint" appears in two entirely different places, so separate them first. **Activation checkpointing** (also called recomputation) is a memory technique: some intermediate activations are not stored in the forward pass and are computed again when the backward pass needs them, trading extra compute for activation memory. It writes no file, and nothing survives the process. A **training checkpoint** persists training state to storage so that a run can continue after a failure. This chapter is about the latter.',
    ),
    l(
      '“加载模型权重”和“恢复训练”需要的状态不一样。推理或微调只需要参数。恢复同一次预训练还需要：optimizer 的状态（例如动量与二阶矩）、scheduler 与 global step（决定学习率走到哪了）、RNG、适用时的混合精度 scaler 状态，以及**数据侧的进度**——每个 DP replica 读到了哪里。少了任何一项，训练都能“跑起来”，只是不再是原来那次训练。',
      '"Loading model weights" and "resuming training" need different state. Inference or fine-tuning needs only parameters. Resuming the same pretraining run also needs: optimizer state (momentum and second moments, for example), the scheduler and global step (where the learning rate has got to), RNG, the mixed-precision scaler state where used, and **progress on the data side** — how far each DP replica has read. With any of these missing the training still "runs"; it is just no longer the same training.',
    ),
    l(
      '这些状态还必须来自**同一个逻辑快照**：同一个 step 边界上的参数、optimizer 和数据位置。模型在 step 12 而数据在位置 0，或者一半分片来自 step 16、另一半来自 step 12，都不是任何时刻真实存在过的训练状态。',
      'These pieces must also come from **one logical snapshot**: parameters, optimizer and data position at the same step boundary. A model at step 12 with data at position 0, or half the shards from step 16 and half from step 12, is not a training state that ever existed.',
    ),
    l(
      '写 checkpoint 要花时间，而故障不会挑时候。所以“最新的目录”不等于“最近可用的版本”：只有所有分片写完、checksum 匹配、并且最后发布了 COMMIT 标记的 checkpoint 才能作为恢复点。恢复点到故障时刻之间已经算完的 step 会被回滚并重算——这是 checkpoint 间隔的真实代价。',
      'Writing a checkpoint takes time, and failures do not pick their moment. So "the newest directory" is not "the newest usable version": only a checkpoint whose shards are all written, whose checksums match and whose COMMIT marker was published last can serve as a recovery point. Steps finished between the recovery point and the failure are rolled back and computed again — the real cost of the checkpoint interval.',
    ),
    l(
      '最后，“可复现”不是一个保证，而是四个强度不同的保证：配置可追踪、统计可复现、精确恢复同一数据位置、bitwise deterministic。说清楚你需要哪一个、现有机制给的是哪一个，比笼统地说“我们的训练是可复现的”有用得多。',
      'Finally, "reproducible" is not one guarantee but four of different strength: config traceable, statistically reproducible, exact data position, bitwise deterministic. Saying which one you need and which one the mechanism gives is far more useful than a general "our training is reproducible".',
    ),
  ],

  deep: [
    {
      title: l('Checkpoint 清单：恢复训练需要什么', 'The checkpoint checklist: what a resume needs'),
      blocks: [
        {
          t: 'table',
          head: [l('状态项', 'State item'), l('为什么需要', 'Why it is needed'), l('遗漏时的表现', 'What its absence looks like')],
          rows: [
            [l('模型参数', 'Model parameters'), l('模型本身', 'the model itself'), l('从初始化重来', 'training starts from initialisation')],
            [l('Optimizer states', 'Optimizer states'), l('自适应 optimizer 的每个参数都带有历史统计量', 'an adaptive optimizer keeps history statistics per parameter'), l('更新方向与步幅在恢复后突变；通常不报错', 'update direction and size jump after the resume; usually no error')],
            [l('Scheduler / global step', 'Scheduler / global step'), l('决定学习率、何时评测、何时结束', 'sets learning rate, evaluation times and the end'), l('LR 重新 warm-up；总更新次数超出计划', 'LR warms up again; total updates exceed the plan')],
            [l('RNG', 'RNG'), l('dropout、采样等随机过程的连续性', 'continuity of dropout, sampling and other random processes'), l('随机序列重复或与原 run 不同', 'random sequences repeat or differ from the original run')],
            [l('Precision / scaler 状态（适用时）', 'Precision / scaler state (where used)'), l('混合精度训练中动态调整的 loss scale', 'the dynamically adjusted loss scale of mixed-precision training'), l('恢复后若干步数值行为不同', 'numerical behaviour differs for some steps after the resume')],
            [l('Dataset release id', 'Dataset release id'), l('确认恢复时读的是同一份不可变数据', 'confirms the resume reads the same immutable data'), l('位置编号指向了另一份数据', 'position numbers point into different data')],
            [l('Sampler / mixture / loader 位置（每个 replica）', 'Sampler / mixture / loader position (per replica)'), l('接着读哪一条样本', 'which sample comes next'), l('样本重复与漏读，loss 曲线看不出', 'duplicated and skipped samples, invisible in the loss curve')],
            [l('Tokenizer / code / environment / parallelism 配置', 'Tokenizer / code / environment / parallelism config'), l('解释参数与数据的含义；决定分片方式', 'gives parameters and data their meaning; decides sharding'), l('checkpoint 能加载但语义不匹配', 'the checkpoint loads but its meaning does not match')],
            [l('每个分片的 checksum', 'Per-shard checksums'), l('确认每个文件完整无损', 'confirms every file is complete and intact'), l('截断或损坏的分片被当作有效', 'a truncated or corrupt shard is accepted as valid')],
            [l('COMMIT 标记', 'COMMIT marker'), l('确认“这一整组文件”是一个完成的版本', 'confirms that "this whole set of files" is one finished version'), l('写到一半的目录被当作最新版本', 'a half-written directory is taken for the newest version')],
          ],
        },
        {
          t: 'p',
          s: l(
            '清单的最后两项不是训练状态，而是**完整性信息**。它们的作用是把“一组文件”变成“一个原子的版本”：分片可以并行、分多个文件写（PyTorch 的 Distributed Checkpoint 教程说明它支持多个 rank 并行保存与加载，每个 checkpoint 产生多个文件、每个 rank 至少一个），但只有最后一步发布标记之后，读者才应该看见这个版本。',
            'The last two items are not training state but **integrity information**. Their job is to turn "a set of files" into "one atomic version": shards can be written in parallel as several files (PyTorch\'s Distributed Checkpoint tutorial says it saves and loads from multiple ranks in parallel and produces several files per checkpoint, at least one per rank), but a reader should see the version only after the final step publishes the marker.',
          ),
        },
        {
          t: 'code',
          lang: 'text',
          kind: 'pseudocode',
          code: `write_checkpoint(step):
  snap = consistent_snapshot_at_step_boundary(step)   # params, optimizer, step, RNG, scaler, per-replica loader position
  for each shard file f of snap:
      write f to a staging path; record checksum(f)
  write metadata (step, release id, loader positions, config refs, checksums)
  publish COMMIT marker                               # last, and only if every write succeeded

latest_usable():
  for dir in checkpoint dirs, newest first:
      if COMMIT marker present and every file present and every checksum matches:
          return dir
  return none                                         # → Retry from initial state`,
          caption: l('写入协议与恢复时的选择规则（本站模型的表述，不是任何框架的 API）。', 'Write protocol and selection rule at resume (this site\'s model, not any framework\'s API).'),
        },
        {
          t: 'note',
          s: l(
            '这种“先写内容、最后发布标记”的做法，与数据工程里用完成标记避免读到半成品是同一个想法。例如 Datatrove 的 README 说明，完成的 task 以 completions 目录中的空 marker 文件记录，重跑时跳过已完成的 task。区别在下面几节：数据任务的输出彼此独立，而 checkpoint 的各个部分必须属于同一时刻。',
            'This "write the content first, publish a marker last" practice is the same idea data engineering uses to avoid reading half-finished output. The Datatrove README, for example, says a finished task is recorded by an empty marker file in a completions folder and that a relaunch skips completed tasks. The difference comes in the next sections: outputs of data tasks are independent, while the parts of a checkpoint must belong to the same instant.',
          ),
        },
      ],
    },
    {
      title: l('同步与异步写入：停顿、快照与积压', 'Synchronous and asynchronous writes: pauses, snapshots and backlog'),
      blocks: [
        {
          t: 'p',
          s: l(
            '**同步**写入最简单：到了 step 边界，训练停下，等全部文件写完并提交，再继续。停顿等于一次完整的写入时间。**异步**写入把慢的部分（上传）移到后台，但有三件事不会消失：',
            '**Synchronous** writing is the simplest: at a step boundary training stops, waits until every file is written and committed, then continues. The pause equals one full write. **Asynchronous** writing moves the slow part (the upload) to the background, but three things do not go away:',
          ),
        },
        {
          t: 'list',
          items: [
            l('**一致的逻辑快照**。后台线程不能直接读取仍在被训练修改的参数：下一个 step 会原地更新它们，写出来的文件会是多个 step 的混合。必须先在 step 边界把状态固定下来（例如拷贝到主机内存），这段时间训练仍要暂停。只保存一个仍在变化的引用，不算完成了 checkpoint。', '**A consistent logical snapshot.** A background thread cannot read parameters that training is still mutating: the next step updates them in place and the file would mix several steps. The state must first be pinned at a step boundary (copied to host memory, say), and training still pauses for that. Saving a reference that keeps changing is not a finished checkpoint.'),
            l('**主机内存与 staging**。快照在上传完成前一直占用 CPU 内存或本地 staging 空间。', '**Host memory and staging.** Until its upload completes a snapshot occupies CPU memory or local staging space.'),
            l('**带宽与积压**。如果两次 checkpoint 之间的时间短于一次上传，未提交的快照会越积越多；staging 满了以后训练只能等，异步退化为部分同步。', '**Bandwidth and backlog.** If the time between two checkpoints is shorter than one upload, uncommitted snapshots pile up; once staging is full training has to wait, and async degrades to partly synchronous.'),
          ],
        },
        {
          t: 'tex',
          tex: String.raw`P_{\text{sync}} = N_c \cdot t_w, \qquad P_{\text{async}} = N_c \cdot t_{\text{copy}} + P_{\text{backpressure}}, \qquad \text{backlog grows} \iff K \cdot t_{\text{step}} + t_{\text{copy}} < t_w`,
          where: [
            l('$P$：整个 run 中因写 checkpoint 造成的训练停顿（秒）', '$P$: total training pause caused by checkpointing over the run (s)'),
            l('$N_c$：checkpoint 次数；$K$：checkpoint 间隔（step）', '$N_c$: number of checkpoints; $K$: checkpoint interval (steps)'),
            l('$t_{\\text{step}}$：一个 step 的计算时间（秒）；$t_w$：写入并上传一个 checkpoint 的时间（秒）', '$t_{\\text{step}}$: compute time of one step (s); $t_w$: time to write and upload one checkpoint (s)'),
            l('$t_{\\text{copy}}$：把一致快照拷到主机内存的时间（秒）', '$t_{\\text{copy}}$: time to copy a consistent snapshot into host memory (s)'),
            l('$P_{\\text{backpressure}}$：staging 已满时训练等待上传的时间（秒），积压不增长时为 0', '$P_{\\text{backpressure}}$: time training waits for uploads when staging is full (s); 0 when the backlog does not grow'),
          ],
        },
        {
          t: 'p',
          s: l(
            '代入默认配置（$N_c = 6$，$t_w = 6$ s，$t_{\\text{copy}} = 1$ s，$K = 4$，$t_{\\text{step}} = 2$ s），不注入故障：同步停顿 $6 \\times 6 = 36$ s，全程 $48 + 36 = 84$ s；异步停顿 $6 \\times 1 = 6$ s，全程 54 s。积压条件 $4 \\times 2 + 1 = 9 \\ge 6$ 不成立，所以最多只有 1 个快照在 staging 中（按 84 GB 的教学假设就是 84 GB 主机内存）。把间隔改成 1 个 step、写入改成 10 s：$1 \\times 2 + 1 = 3 < 10$，积压增长到 staging 上限后，时间线上会出现“staging 已满，训练等待”的片段。',
            'With the defaults ($N_c = 6$, $t_w = 6$ s, $t_{\\text{copy}} = 1$ s, $K = 4$, $t_{\\text{step}} = 2$ s) and no failure: the synchronous pause is $6 \\times 6 = 36$ s and the run takes $48 + 36 = 84$ s; the asynchronous pause is $6 \\times 1 = 6$ s and the run takes 54 s. The backlog condition fails, since $4 \\times 2 + 1 = 9 \\ge 6$, so at most one snapshot sits in staging (84 GB of host memory under the 84 GB teaching assumption). Change the interval to 1 step and the write to 10 s: $1 \\times 2 + 1 = 3 < 10$, the backlog grows to the staging limit, and "staging full, training waits" segments appear on the timeline.',
          ),
        },
        {
          t: 'p',
          s: l(
            '间隔怎么选？写得越勤，停顿越多；写得越稀，一次故障回滚得越多。当一次 checkpoint 的停顿 $\\delta$ 远小于平均故障间隔 $M$ 时，有一个经典的一阶近似（Young 的公式）：',
            'How to choose the interval? Writing more often costs more pause; writing less often costs more rollback per failure. When the pause $\\delta$ of one checkpoint is much smaller than the mean time between failures $M$, there is a classical first-order approximation (Young\'s formula):',
          ),
        },
        {
          t: 'tex',
          tex: String.raw`\text{overhead}(\tau) \approx \frac{\delta}{\tau} + \frac{\tau}{2M}, \qquad \tau^{*} \approx \sqrt{2\,\delta\,M}`,
          where: [
            l('$\\tau$：两次 checkpoint 之间的训练时间（秒）', '$\\tau$: training time between two checkpoints (s)'),
            l('$\\delta$：一次 checkpoint 让训练停顿的时间（秒）：同步时是 $t_w$，异步且无积压时是 $t_{\\text{copy}}$', '$\\delta$: training pause per checkpoint (s): $t_w$ for sync, $t_{\\text{copy}}$ for async without backlog'),
            l('$M$：平均故障间隔（秒）', '$M$: mean time between failures (s)'),
            l('overhead：停顿与预期回滚占训练时间的比例（无量纲）；近似忽略了重启时间与写入期间的故障', 'overhead: pause plus expected rollback as a fraction of training time (dimensionless); the approximation ignores restart time and failures during writes'),
          ],
        },
        {
          t: 'p',
          s: l(
            '用教学数字 $M = 600$ s：同步（$\\delta = 6$）得到 $\\tau^{*} \\approx \\sqrt{7200} \\approx 85$ s，约 42 个 step，开销约 $6/85 + 85/1200 \\approx 14\\%$；异步（$\\delta = 1$）得到 $\\tau^{*} \\approx 35$ s，约 17 个 step，开销约 $5.8\\%$。异步的好处不只是每次停得短，还在于它让更密的 checkpoint 变得划算，从而减少每次故障的回滚。这只是一个量级估计；本站的模拟器不用它，而是直接重放具体的时间线。',
            'With the teaching number $M = 600$ s: sync ($\\delta = 6$) gives $\\tau^{*} \\approx \\sqrt{7200} \\approx 85$ s, about 42 steps, with an overhead of about $6/85 + 85/1200 \\approx 14\\%$; async ($\\delta = 1$) gives $\\tau^{*} \\approx 35$ s, about 17 steps, with about $5.8\\%$. The benefit of async is not only the shorter pause but that it makes denser checkpoints worthwhile, which reduces the rollback per failure. This is an order-of-magnitude estimate; this site\'s simulator does not use it and replays the concrete timeline instead.',
          ),
        },
      ],
    },
    {
      title: l('写到一半时故障：一个完整的例子', 'A failure half-way through a write: one example in full'),
      blocks: [
        {
          t: 'p',
          s: l('把场景里的时间线逐秒展开（异步，$t_{\\text{step}} = 2$，$t_{\\text{copy}} = 1$，$t_w = 6$，$K = 4$）：', 'Unroll the scenario\'s timeline second by second (async, $t_{\\text{step}} = 2$, $t_{\\text{copy}} = 1$, $t_w = 6$, $K = 4$):'),
        },
        {
          t: 'table',
          head: [l('时间（s）', 'Time (s)'), l('训练', 'Training'), l('Checkpoint', 'Checkpoint'), l('已提交的最新版本', 'Newest committed version')],
          rows: [
            [l('0 – 8', '0 – 8'), l('step 1–4', 'steps 1–4'), l('—', '—'), l('无', 'none')],
            [l('8 – 9', '8 – 9'), l('暂停：拷贝快照', 'paused: snapshot copy'), l('step 4 的快照进入 staging', 'snapshot of step 4 enters staging'), l('无', 'none')],
            [l('9 – 17', '9 – 17'), l('step 5–8', 'steps 5–8'), l('`ckpt-0004` 上传 9–15，t = 15 提交', '`ckpt-0004` uploads 9–15, commits at t = 15'), l('step 4（自 t = 15）', 'step 4 (from t = 15)')],
            [l('17 – 26', '17 – 26'), l('拷贝 1 s，然后 step 9–12', 'copy 1 s, then steps 9–12'), l('`ckpt-0008` 上传 18–24，t = 24 提交', '`ckpt-0008` uploads 18–24, commits at t = 24'), l('step 8（自 t = 24）', 'step 8 (from t = 24)')],
            [l('26 – 35', '26 – 35'), l('拷贝 1 s，然后 step 13–16', 'copy 1 s, then steps 13–16'), l('`ckpt-0012` 上传 27–33，t = 33 提交', '`ckpt-0012` uploads 27–33, commits at t = 33'), l('step 12（自 t = 33）', 'step 12 (from t = 33)')],
            [l('35 – 41', '35 – 41'), l('拷贝 1 s，然后 step 17、18；step 19 进行中', 'copy 1 s, then steps 17 and 18; step 19 in progress'), l('`ckpt-0016` 上传 36–（应于 42 提交）', '`ckpt-0016` uploads from 36 (due to commit at 42)'), l('step 12', 'step 12')],
            [l('41', '41'), l('✕ 故障', '✕ failure'), l('`ckpt-0016`：两个分片 100%，meta 50%，无 COMMIT', '`ckpt-0016`: both shards 100%, meta 50%, no COMMIT'), l('step 12', 'step 12')],
          ],
        },
        {
          t: 'p',
          s: l(
            '恢复时从新到旧检查：`ckpt-0016` 没有 COMMIT 标记、meta 文件只写了一部分、checksum 不匹配——被拒绝。`ckpt-0012` 通过校验，成为**恢复点**。故障前已完成到 step 18，所以回滚 $18 - 12 = 6$ 个 step；step 12 在 t = 26 算完，所以丢失的墙钟时间是 $41 - 26 = 15$ s。注意两件事：第一，回滚量不只是“不到一个间隔”，它还包含最后那次没来得及提交的写入所覆盖的整个间隔。第二，`ckpt-0016` 的两个参数分片是完整的、checksum 也对，但它依然不可用：可用性是对**整组文件**的判断。',
            'The resume checks from newest to oldest: `ckpt-0016` has no COMMIT marker, a partly written meta file and a checksum mismatch — rejected. `ckpt-0012` verifies and becomes the **recovery point**. Step 18 had finished before the failure, so $18 - 12 = 6$ steps are rolled back; step 12 finished at t = 26, so the wall-clock time lost is $41 - 26 = 15$ s. Note two things. First, the rollback is not just "less than one interval": it also includes the whole interval covered by the last write that never committed. Second, both parameter shards of `ckpt-0016` are complete with matching checksums, and it is still unusable: usability is a judgement about **the whole set of files**.',
          ),
        },
        {
          t: 'p',
          s: l(
            '如果恢复逻辑只是“按目录名取最新”并且不做校验，它会加载 `ckpt-0016` 中已经写完的部分，其余沿用旧值。在本站的模型里，这表现为：参数分片来自 step 16，而 step 计数与数据位置来自 step 12。面板会把它标成 **mixed snapshot** 危险状态，并且不把它算作有效恢复点。最值得记住的是：此时样本轨迹是完全干净的（0 重复、0 漏读）——数据侧的审计发现不了模型侧的不一致。',
            'If the resume logic is just "newest by directory name" without verification, it loads the finished parts of `ckpt-0016` and keeps old values for the rest. In this site\'s model that appears as parameter shards from step 16 with step counter and data position from step 12. The panel flags it as a **mixed snapshot** hazard and does not count it as a valid recovery point. The thing to remember: the sample trail is perfectly clean in this case (0 duplicates, 0 skips) — a data-side audit cannot detect a model-side inconsistency.',
          ),
        },
      ],
    },
    {
      title: l('三种恢复：只有权重、缺 loader 状态、一致快照', 'Three resumes: weights only, no loader state, consistent snapshot'),
      blocks: [
        {
          t: 'p',
          s: l(
            '同一次故障、同一个恢复点（step $c = 12$），恢复的状态不同，结果就不同。下表的“重复 / 漏读”是相对计划（每条样本恰好一次）统计的，并且只计入最终模型的谱系：被回滚的 step 18 − 12 = 6 步的结果已被丢弃，不算。',
            'The same failure and the same recovery point (step $c = 12$) give different results depending on which state is restored. "Duplicates / skips" below are counted against the plan (each sample exactly once) over the surviving lineage only: the results of the 18 − 12 = 6 rolled-back steps were discarded and do not count.',
          ),
        },
        {
          t: 'table',
          head: [l('恢复方式', 'Resume variant'), l('trainer 的 step 计数', 'Trainer step counter'), l('数据位置（每 replica）', 'Data position (per replica)'), l('重复', 'Duplicates'), l('漏读', 'Skips'), l('最终模型的更新次数', 'Updates in the final model')],
          rows: [
            [l('只加载权重', 'Weights only'), l('0（LR 重新 warm-up：0.17 而非 0.65）', '0 (LR warms up again: 0.17 instead of 0.65)'), l('0', '0'), l('48', '48'), l('0', '0'), l('12 + 24 = 36', '12 + 24 = 36')],
            [l('训练状态，缺 loader 状态', 'Training state, no loader state'), l('12', '12'), l('0', '0'), l('48', '48'), l('48', '48'), l('24', '24')],
            [l('一致快照', 'Consistent snapshot'), l('12', '12'), l('24', '24'), l('0', '0'), l('0', '0'), l('24', '24')],
          ],
        },
        {
          t: 'tex',
          tex: String.raw`\text{dup}_{\text{no loader}} = \text{skip}_{\text{no loader}} = R \cdot b \cdot \min(c,\; T - c), \qquad \text{dup}_{\text{weights only}} = R \cdot b \cdot c`,
          where: [
            l('$R$：DP replica 数（这里是 2）', '$R$: number of DP replicas (2 here)'),
            l('$b$：每个 replica 每步的样本数（这里是 2）', '$b$: samples per replica per step (2 here)'),
            l('$c$：恢复点的 step（这里是 12）；$T$：计划的总 step 数（这里是 24）', '$c$: step of the recovery point (12 here); $T$: planned total steps (24 here)'),
            l('前提：无放回的单 epoch 计划，恢复前后 replica 数相同', 'assumes a single without-replacement epoch plan and the same replica count before and after'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**缺 loader 状态**：模型在 step 12，剩下 12 个 step 从位置 0 读起，重读了前 12 步的 $2 \\times 2 \\times 12 = 48$ 条；计划的后 12 步的 48 条永远读不到。**只加载权重**：trainer 以为自己在 step 0，于是完整地再跑 24 个 step——数据全部读了一遍，所以没有漏读，但前 12 步的 48 条被读了两次，模型一共被更新了 36 次，学习率还从头 warm-up 了一遍。这两种情况都没有任何报错。**一致快照**：从位置 24 接着读，被回滚的 6 个 step 用**完全相同的样本**在相同的 replica 上重放（引擎逐条比对，`replayIdentical = true`）。',
            '**No loader state**: the model is at step 12 and the remaining 12 steps read from position 0, re-reading the $2 \\times 2 \\times 12 = 48$ samples of the first 12 steps; the 48 samples of the plan\'s last 12 steps are never read. **Weights only**: the trainer believes it is at step 0 and runs a full 24 steps again — all data is read once more, so nothing is skipped, but the 48 samples of the first 12 steps are read twice, the model receives 36 updates in total, and the learning rate warms up from scratch. Neither case raises any error. **Consistent snapshot**: reading continues at position 24, and the 6 rolled-back steps are replayed with **exactly the same samples** on the same replicas (the engine compares them one by one, `replayIdentical = true`).',
          ),
        },
        {
          t: 'p',
          s: l(
            '“loader 状态”在分布式训练里是一个多层的东西：全局的 sampler / mixture 位置、每个 DP rank 的位置、每个 rank 内各 worker 进程的位置，以及已经预取但尚未被训练消费的 batch。框架能自动保存其中一层，不代表整体一致性就解决了。以 TorchData 的 StatefulDataLoader 为例，它的文档说明：提供 `state_dict` / `load_state_dict` 用于 epoch 中途的 checkpoint；默认状态是已产出的 batch 数，用来快进 sampler 或 dataset；它聚合并分发多进程 worker 的状态，但**不跨 rank**。跨 rank 的那一层——所有 rank 的位置属于同一个 step 边界，并与模型状态一起提交——仍然要由训练程序自己保证。该文档中也没有找到关于逐位精确恢复或已预取 batch 如何处理的表述，所以这里不对它作这类断言。',
            '"Loader state" in distributed training has several layers: the global sampler / mixture position, the position of each DP rank, the position of each worker process inside a rank, and batches already prefetched but not yet consumed by training. A framework saving one layer automatically does not settle overall consistency. Take TorchData\'s StatefulDataLoader: its documentation says it offers `state_dict` / `load_state_dict` for mid-epoch checkpointing; that the default state is the number of batches yielded, used to fast-forward the sampler or dataset; and that it aggregates and distributes state across multiprocess workers but **not across ranks**. The cross-rank layer — all ranks\' positions belonging to the same step boundary and committed together with the model state — still has to be ensured by the training program. No statement was found in that documentation about exact resume or about what happens to prefetched batches, so no such claim is made here.',
          ),
        },
        {
          t: 'code',
          lang: 'python',
          kind: 'illustrative',
          code: `# Illustrative only — shaped like the StatefulDataLoader state API; not executed here.
# One logical snapshot = model + optimizer + scheduler + RNG + loader state, taken at the same step boundary.
snapshot = {
    "step": global_step,
    "model": model.state_dict(),
    "optimizer": optimizer.state_dict(),
    "scheduler": scheduler.state_dict(),
    "loader": loader.state_dict(),          # this rank's loader only: it does not span ranks
    "dataset_release": release_id,
}
# Every rank must take its snapshot at the SAME step boundary, and the checkpoint is
# usable only after all ranks' files are written, verified and the COMMIT marker is published.

# On resume, on every rank:
loader.load_state_dict(snapshot["loader"])   # omitted → the model is at step c, the data at position 0`,
          caption: l('示意：loader 状态必须与模型状态属于同一个快照。跨 rank 的一致性由训练程序负责。', 'Illustration: loader state must belong to the same snapshot as model state. Consistency across ranks is the training program\'s job.'),
        },
      ],
    },
    {
      title: l('World size 改变，以及四种不同的“可复现”', 'A changed world size, and four different kinds of "reproducible"'),
      blocks: [
        {
          t: 'p',
          s: l(
            '恢复时换一个 world size（例如从 2 个 DP replica 变成 4 个）有两个层面。**模型状态**层面，有的 checkpoint 格式支持这一点：PyTorch 的 Distributed Checkpoint 教程说明它支持加载时在不同集群拓扑之间重新分片，可以用相同或不同的 world size 加载。**数据位置**层面是另一回事：“replica 0 读到了位置 24”这句话只在 2 个 replica 的分片方式下有意义；换成 4 个 replica，每个 replica 的样本序列都变了，旧位置无法直接沿用，global batch 也变了。',
            'Changing the world size at resume (from 2 DP replicas to 4, say) has two levels. At the level of **model state**, some checkpoint formats support it: PyTorch\'s Distributed Checkpoint tutorial says it supports load-time resharding across cluster topologies and loading with the same or a different world size. The level of **data position** is another matter: "replica 0 has read up to position 24" has meaning only under the 2-replica sharding; with 4 replicas each replica\'s sequence of samples changes, old positions cannot be carried over, and the global batch changes as well.',
          ),
        },
        {
          t: 'p',
          s: l(
            '本站的模型对 world-size 变化只支持一种明确的处理：**重启 epoch 计划**——新 epoch、新顺序、从位置 0 开始，并把它如实显示为“样本顺序不保留”。在默认例子里把恢复后的 replica 数改成 4，每步的 global batch 从 4 条变成 8 条，剩下的 12 个 step 恰好把新 epoch 的 96 条样本整个读了一遍：面板显示 48 条重复、0 条漏读（前 12 步已消费的 48 条又被读了一次），“精确数据位置”和“统计可复现”两项保证都变为否。换成 1 个或 3 个 replica，重复与漏读的数字又会不同。真实系统可以做得更好（例如把已消费集合映射到新的分片方式），但那需要专门的设计，不能默认它存在。',
            'This site\'s model supports exactly one explicit treatment of a world-size change: **restart the epoch plan** — a new epoch, a new order, from position 0 — and shows it honestly as "sample order not preserved". Set the replica count after the restart to 4 in the default example and the global batch per step goes from 4 samples to 8, and the 12 remaining steps happen to read all 96 samples of the new epoch: the panel shows 48 duplicates and 0 skips (the 48 samples consumed in the first 12 steps are read once more), with both "exact data position" and "statistically reproducible" turning to no. With 1 or 3 replicas the duplicate and skip counts differ again. A real system can do better (mapping the consumed set onto the new sharding, for example), but that takes dedicated design and cannot be assumed to exist.',
          ),
        },
        {
          t: 'table',
          head: [l('保证', 'Guarantee'), l('含义', 'Meaning'), l('需要什么', 'What it needs'), l('它不保证', 'What it does not give')],
          rows: [
            [l('配置可追踪', 'Config traceable'), l('知道这个模型由哪版代码、数据、tokenizer、并行配置产生', 'you know which code, data, tokenizer and parallelism configuration produced the model'), l('run manifest（第 05 章）', 'a run manifest (chapter 05)'), l('再跑一遍会得到什么', 'what a second run would produce')],
            [l('统计可复现', 'Statistically reproducible'), l('再跑一遍，样本分布与训练过程在统计意义上相同，指标在噪声范围内一致', 'a second run follows the same sampling distribution and procedure; metrics agree within noise'), l('相同的数据 release、采样计划与超参数；恢复不破坏采样合同', 'the same data release, sampling plan and hyper-parameters; resumes that do not break the sampling contract'), l('相同的样本顺序或相同的权重', 'the same sample order or the same weights')],
            [l('精确恢复同一数据位置', 'Exact data position'), l('恢复后接着读的正是快照之后的那条样本，每个 replica 都是', 'after a resume the next sample is exactly the one after the snapshot, on every replica'), l('loader 状态与模型状态在同一逻辑快照中；world size 不变', 'loader and model state in one logical snapshot; an unchanged world size'), l('数值结果逐位相同', 'bit-identical numerical results')],
            [l('Bitwise deterministic', 'Bitwise deterministic'), l('两次运行的权重逐位相同', 'two runs yield bit-identical weights'), l('除以上全部之外，还要控制浮点运算顺序、算子实现的选择、硬件与库版本', 'all of the above plus control over floating-point operation order, operator implementation choices, hardware and library versions'), l('——（最强的一档；代价通常是性能）', '— (the strongest level; the usual price is performance)')],
          ],
        },
        {
          t: 'p',
          s: l(
            '这四档是递进的，但每一档都需要额外的机制，不会因为上一档成立而自动成立。本站的模拟器对“一致快照”给出前三档，对“缺 loader 状态”和“只加载权重”只给出第一档，并且对任何恢复方式都**不声明** bitwise determinism：模拟器比较的是 sample id 和 step 编号，不是浮点数。',
            'The four levels build on each other, but each needs its own mechanism and none follows automatically from the one before. This site\'s simulator gives the first three for a "consistent snapshot", only the first for "no loader state" and "weights only", and **never claims** bitwise determinism for any variant: the simulator compares sample ids and step numbers, not floating-point values.',
          ),
        },
        {
          t: 'note',
          s: l(
            '不要把 checkpoint resume 说成数据库事务那样的端到端 exactly-once。被回滚的 6 个 step 确实被计算了两次，只是第一次的结果被丢弃了；“每条样本恰好一次”是对**最终模型的谱系**而言的，而且只在一致快照下成立。训练里还有三件容易被混在一起的事，需要分开说：有意的重采样（mixture 里对小领域 oversampling，是计划的一部分）、回滚重做（故障的代价，不改变谱系）、以及统计确定性（同分布，不同顺序）。只有“非预期的重复与漏读”才是缺陷。',
            'Do not describe a checkpoint resume as end-to-end exactly-once in the sense of a database transaction. The 6 rolled-back steps really were computed twice; the first results were merely discarded. "Each sample exactly once" is a statement about **the surviving lineage of the final model**, and it holds only for a consistent snapshot. Three further things in training are easily mixed up and need separate words: deliberate resampling (oversampling a small domain in the mixture — part of the plan), rollback and redo (the cost of a failure, which leaves the lineage unchanged), and statistical determinism (same distribution, different order). Only "unintended duplicates and skips" are a defect.',
          ),
        },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('同步 checkpoint', 'Synchronous checkpoints'),
      when: l('写入很快、或 checkpoint 很稀；希望实现简单、提交时刻明确。', 'Writes are fast or checkpoints are sparse; simplicity and a well-defined commit instant matter.'),
      cost: l('每次停顿一整次写入（默认例子中共 36 s，对比异步的 6 s）；间隔因此被迫拉长，单次故障回滚更多。', 'A pause of one full write each time (36 s in total in the default example, against 6 s for async); the interval is pushed up, so each failure rolls back more.'),
    },
    {
      option: l('异步 checkpoint', 'Asynchronous checkpoints'),
      when: l('写入 / 上传慢于可接受的停顿，且主机内存与 staging 充足。', 'Writing / uploading is slower than an acceptable pause, and host memory and staging are plentiful.'),
      cost: l('仍需暂停以取得一致快照；占用 CPU 内存、带宽与 staging；间隔短于上传时间时产生积压并退化为等待；提交滞后于快照，故障时丢失的可能不止一个间隔。', 'Still pauses to take a consistent snapshot; uses CPU memory, bandwidth and staging; backlog and waiting when the interval is shorter than the upload; commits lag snapshots, so a failure can cost more than one interval.'),
    },
    {
      option: l('更短的 checkpoint 间隔', 'A shorter checkpoint interval'),
      when: l('故障频繁，或单个 step 很贵。', 'Failures are frequent, or single steps are expensive.'),
      cost: l('停顿与存储写入量增加；异步下更容易积压。它不能修复“恢复了错误的状态”这类问题。', 'More pause and more storage writes; backlog becomes likelier with async. It does nothing for "the wrong state was restored".'),
    },
    {
      option: l('精确数据位置恢复', 'Exact data-position resume'),
      when: l('需要样本级审计（每条样本恰好一次）、或要比较恢复前后的 run。', 'Sample-level audits (each sample exactly once) are needed, or runs are compared across resumes.'),
      cost: l('loader 状态必须成为快照的一部分并跨 rank 对齐；限制了恢复时改变 world size 的自由。', 'Loader state must be part of the snapshot and aligned across ranks; it limits the freedom to change world size at resume.'),
    },
    {
      option: l('追求 bitwise determinism', 'Pursuing bitwise determinism'),
      when: l('调试数值问题、做回归对比的短期需要。', 'A short-term need when debugging numerics or doing regression comparisons.'),
      cost: l('通常要放弃一部分性能与并行自由度，并固定硬件与库版本；对大规模预训练的日常运行往往不值得。', 'It usually gives up some performance and parallel freedom and pins hardware and library versions; rarely worth it for day-to-day large-scale pretraining.'),
    },
  ],

  bridge: [
    {
      concept: l('Batch retry / backfill', 'Batch retry / backfill'),
      link: l('失败后重跑、只重算受影响的部分，这个思路与从 checkpoint 恢复一致：都是为了不从头再来。', 'Rerunning after a failure and recomputing only the affected part is the same idea as resuming from a checkpoint: avoid starting over.'),
      boundary: l('数据任务的分区彼此独立，重跑一个分区是幂等的。训练的每一步依赖前一步的全部状态：optimizer 与数据位置必须和模型保持一致，重跑不是幂等的，除非恢复的是一致快照。', 'Partitions of a data task are independent and rerunning one is idempotent. Every training step depends on all state of the previous one: optimizer and data position must stay consistent with the model, and a rerun is not idempotent unless a consistent snapshot is restored.'),
    },
    {
      concept: l('_SUCCESS 标记 / 原子提交', '_SUCCESS marker / atomic commit'),
      link: l('COMMIT 标记与“全部写完后才发布”的输出提交是同一个模式；读者只看带标记的版本。', 'The COMMIT marker is the same pattern as output commit "publish only after everything is written"; readers look only at marked versions.'),
      boundary: l('数据输出的各文件是同一份逻辑表的独立片段；checkpoint 的各部分还必须属于同一个 step 时刻。文件都完整、checksum 都对，但来自两个 step，仍然是错的。', 'Files of a data output are independent pieces of one logical table; the parts of a checkpoint must in addition belong to the same step instant. All files complete with correct checksums but from two steps is still wrong.'),
    },
    {
      concept: l('流处理的 checkpoint 与 offset', 'Stream-processing checkpoints and offsets'),
      link: l('“算子状态 + 输入 offset 一起快照”与“模型状态 + loader 位置一起快照”几乎是同一句话；只恢复状态不恢复 offset 的后果也类似。', '"Snapshot operator state together with input offsets" and "snapshot model state together with loader position" are almost the same sentence; restoring state without offsets has similar consequences.'),
      boundary: l('不要把这个类比延伸成 exactly-once 的承诺。训练没有可以原子提交的下游 sink，回滚的 step 确实被重算；能保证的是最终模型谱系中的样本消费符合计划，而不是每个副作用只发生一次，也不是逐位相同。', 'Do not stretch the analogy into an exactly-once promise. Training has no downstream sink to commit atomically, and rolled-back steps really are recomputed; what can be guaranteed is that sample consumption in the final model\'s lineage follows the plan — not that every side effect happens once, nor bit-identical results.'),
    },
    {
      concept: l('数据版本与 lineage', 'Data versions and lineage'),
      link: l('checkpoint 里记录 dataset release id，与下游表记录上游快照版本是同一种做法。', 'Recording the dataset release id in a checkpoint is the same practice as a downstream table recording its upstream snapshot version.'),
      boundary: l('光有 release id 不够定位“下一条样本”：还需要 tokenizer 版本、packing 与采样定义、并行分片方式和 seed，位置编号才有意义。', 'A release id alone does not locate "the next sample": tokenizer version, packing and sampling definitions, parallel sharding and seeds are needed before a position number means anything.'),
    },
  ],

  transfer: {
    q: l(
      '你接手一个训练作业，它每 1000 个 step 异步写一次 checkpoint。运维反馈两件事：主机内存偶尔被打满；最近一次故障后回滚了将近 2000 个 step 而不是预期的不到 1000 个。请用本章的模型解释这两个现象可能的共同原因，并说明你会看哪些数字来确认。',
      'You inherit a training job that writes an asynchronous checkpoint every 1000 steps. Operations report two things: host memory occasionally fills up, and the last failure rolled back nearly 2000 steps instead of the expected fewer than 1000. Use this chapter\'s model to explain a possible common cause and say which numbers you would look at to confirm it.',
    ),
    a: l(
      '共同原因很可能是上传时间接近或超过了两次 checkpoint 之间的训练时间（$K \\cdot t_{\\text{step}} + t_{\\text{copy}} < t_w$）。这时未提交的快照在主机内存 / staging 中排队，解释了内存被打满；而提交时刻滞后于快照时刻超过一个间隔，故障发生时最新的一个甚至两个快照都还没提交，恢复点就比“最近一次开始写的 checkpoint”早一到两个间隔，解释了近 2000 步的回滚。要确认：每个 checkpoint 的快照时刻、上传开始时刻、提交时刻（三者的差就是排队与上传时间）；同时在 staging 中的快照数峰值；故障时刻与最后一个已提交版本的 step。可选的动作各有代价：拉长间隔、提高上传带宽或并行度、限制 staging 并接受背压等待、或减小快照体积；单纯改成同步写入会消除积压，但把上传时间全部变成训练停顿。',
      'The common cause is probably an upload time close to or above the training time between two checkpoints ($K \\cdot t_{\\text{step}} + t_{\\text{copy}} < t_w$). Uncommitted snapshots then queue in host memory / staging, which explains the memory filling up; and commits lag snapshots by more than one interval, so at the failure the newest one or even two snapshots had not committed and the recovery point lay one to two intervals before "the last checkpoint that started writing" — hence nearly 2000 steps. To confirm: snapshot time, upload start time and commit time of each checkpoint (their differences are queueing and upload time); the peak number of snapshots in staging; the failure time against the step of the last committed version. Each possible action has a cost: a longer interval, more upload bandwidth or parallelism, a staging limit with back-pressure waiting, or smaller snapshots; simply switching to synchronous writes removes the backlog but turns the whole upload time into training pause.',
    ),
  },

  interview: [
    {
      q: 'What does a checkpoint need to contain for a meaningful resume?',
      explainZh: '考察你是否清楚“加载权重”与“恢复训练”的差别，是否会提到数据侧状态、完整性信息和“同一逻辑快照”，以及是否会把保证的强度说清楚而不是笼统地说“可复现”。',
      answerEn:
        'It depends on what "resume" has to mean, so I would state that first: continuing the same run so that the final model is what an uninterrupted run would have produced in distribution, with every planned sample consumed as planned. For that, weights are not enough. I need the optimizer state, because adaptive optimizers carry per-parameter history; the scheduler and global step, which decide learning rate and when the run ends; RNG state; the loss-scaler state if mixed precision is used; and the data-side progress — sampler or mixture position and the position of every data-parallel replica — together with the dataset release id and the tokenizer, code, environment and parallelism configuration that give those positions meaning. Two more things make it a checkpoint rather than a pile of files: per-shard checksums and a commit marker published last, so that a half-written directory is never taken for the latest version. And all of it has to be one logical snapshot at the same step boundary: a model at step c with data at position 0, or shards from two different steps, loads without error and is wrong. I would also be clear about the guarantee: with this I get an exact data position and a replay of the same samples after a rollback; I do not get bitwise determinism, and a changed world size generally means the data order is not preserved unless that case was designed for.',
      followUps: [
        'The loss curve is smooth across a restart. Does that show the resume was correct? What would you check instead?',
        'Which parts of this state are per rank, and who makes sure all ranks snapshot at the same step?',
        'What changes if you resume with a different number of data-parallel replicas?',
      ],
      mistakes: [
        l('只列出模型权重与 optimizer，忽略数据位置。', 'Listing only model weights and optimizer and ignoring the data position.'),
        l('把“最新的目录”当作“最近可用的 checkpoint”，不提 COMMIT 标记与校验。', 'Treating "the newest directory" as "the newest usable checkpoint" without mentioning a commit marker or verification.'),
        l('声称恢复后结果逐位相同，或把它说成 exactly-once。', 'Claiming bit-identical results after a resume, or calling it exactly-once.'),
        l('混淆 activation checkpointing 与 training checkpoint。', 'Confusing activation checkpointing with training checkpoints.'),
      ],
    },
    {
      q: 'How would you make data loading resumable across failures?',
      explainZh: '考察数据侧恢复的层次感：采样计划是否确定、位置状态有哪几层、它与模型 checkpoint 如何一起提交，以及如何验证。注意不要把某个框架的自动保存说成解决了跨 rank 一致性。',
      answerEn:
        'I would make the data order a deterministic function of recorded inputs and then checkpoint only a small position. Concretely: an immutable dataset release; a sampling plan derived from the release, the seed, the epoch and the sharding scheme, so that each data-parallel replica\'s sequence can be regenerated; and a position per replica — how many samples of its sequence it has consumed — plus any sampler or mixture state that is not a pure function of the position. That position has to be captured at the same step boundary as the model and optimizer state and committed in the same checkpoint; otherwise the model and the data disagree about where the run is. Inside a rank there are further layers: worker processes and prefetched batches. A stateful loader can aggregate worker state for me, but as far as its documentation goes that covers the workers of one loader, not the ranks of the job, so aligning ranks is my job. I would decide explicitly what happens to batches that were prefetched but not trained on: the position I store is "consumed by training", so they are simply re-produced. Verification is cheap and worth automating: at resume, log the stored position and the ids of the first batch and compare them with the plan; periodically reconcile consumption counts per sample id, expecting exactly one except for deliberate oversampling. Finally I would state the limits: changing the number of replicas changes every replica\'s sequence, so unless I build a mapping, the supported behaviour is to restart the epoch plan and accept that order is not preserved.',
      followUps: [
        'How do you distinguish deliberate oversampling from duplicates caused by a bad resume?',
        'Where exactly do prefetched batches go wrong if the stored position counts "produced" instead of "consumed"?',
        'How would you test this without a GPU cluster?',
      ],
      mistakes: [
        l('认为“设置同一个 seed”就等于可恢复。', 'Believing that "setting the same seed" equals resumable.'),
        l('把 loader 位置单独保存，与模型 checkpoint 不在同一个提交里。', 'Saving the loader position separately, outside the commit of the model checkpoint.'),
        l('把框架对 worker 状态的自动保存当作跨 rank 一致性的保证。', 'Taking a framework\'s automatic saving of worker state for a guarantee of cross-rank consistency.'),
      ],
    },
    {
      q: 'Synchronous or asynchronous checkpointing — how do you decide, and what can go wrong with async?',
      explainZh: '考察是否理解异步并非“免费”：仍需一致快照，占用主机内存 / 带宽 / staging，可能积压；以及能否用间隔、写入时间、故障间隔这几个量做定量判断。',
      answerEn:
        'I would decide from three measured quantities: how long one write takes, how long training runs between checkpoints, and how often failures occur. Synchronous is simplest — pause, write, commit, continue — and is fine when the write is short relative to the interval. Its cost is the full write time per checkpoint, which pushes the interval up and therefore increases rollback per failure. Asynchronous moves the upload to the background, but it is not free. First, it still needs a consistent logical snapshot: a background writer cannot read parameters that the next step is updating in place, so there is a pause to copy state, and saving references to live tensors is not a checkpoint. Second, that copy occupies host memory or local staging until the upload commits, and the upload competes for bandwidth with data loading. Third, if the interval is shorter than the upload time, snapshots queue up; staging fills and training has to wait anyway, and commits lag far behind snapshots, so a failure can roll back more than one interval. So for async I would bound staging, monitor snapshot-to-commit lag and backlog, and choose the interval so uploads keep up. For a first estimate of the interval I would use the square-root rule — roughly the square root of twice the per-checkpoint pause times the mean time between failures — and then check it against real timelines. In either mode the commit protocol is the same: a version exists only when all shards are written, verified and the marker is published.',
      followUps: [
        'How does the answer change if checkpoints are written by many ranks in parallel?',
        'What would you alert on?',
        'A failure hits while two snapshots are still uploading. Which checkpoint do you resume from?',
      ],
      mistakes: [
        l('认为异步写入不会让训练停顿。', 'Believing asynchronous writes cause no training pause.'),
        l('忽略主机内存与 staging 的占用，以及上传积压。', 'Ignoring host-memory and staging use, and upload backlog.'),
        l('以“开始写”的时刻而不是“提交”的时刻计算回滚量。', 'Computing rollback from the time a write started instead of the time it committed.'),
      ],
    },
  ],

  sources: ['dcp', 'stateful-dataloader', 'datatrove'],

  assumptions: [
    l('时间单位是教学秒；每步 2 s、快照拷贝 1 s、写入 6 s、快照 84 GB、平均故障间隔 600 s 都是教学假设，不是任何硬件的测量值。', 'Time is in teaching seconds; 2 s per step, 1 s per snapshot copy, 6 s per write, 84 GB per snapshot and a 600 s mean time between failures are teaching assumptions, not measurements of any hardware.'),
    l('checkpoint 被建模为每个 DP replica 一个参数 + optimizer 分片加一个元数据文件，按顺序写入，最后发布 COMMIT；异步模式使用单个上传器与有限的 staging。真实格式、并行写入方式与提交协议因框架和存储而异。', 'A checkpoint is modelled as one parameter + optimizer shard per DP replica plus a metadata file, written in order, with COMMIT published last; async mode uses a single uploader and bounded staging. Real formats, parallel writing and commit protocols differ by framework and storage.'),
    l('“重复 / 漏读”相对无放回的单 epoch 计划统计，且只计入最终模型的谱系。未校验加载时“缺失部分沿用上一版本”是本模型对一种混合状态的设定。', '"Duplicates / skips" are counted against a single without-replacement epoch plan over the surviving lineage only. In the unverified load, "missing parts keep the previous version" is this model\'s representation of one kind of mixed state.'),
    l('world-size 变化仅支持“重启 epoch 计划，顺序不保留”；模拟器从不声明 bitwise determinism，它比较的是 sample id 与 step 编号。', 'A world-size change is supported only as "restart the epoch plan; order not preserved"; the simulator never claims bitwise determinism and compares sample ids and step numbers only.'),
    l('对工具的具体陈述仅限 sources 中核对过的页面：DCP 教程（未提及异步保存）、StatefulDataLoader 文档（未找到关于精确恢复或预取 batch 的表述）、Datatrove README。Young 的间隔公式是一阶近似，要求单次停顿远小于故障间隔。', 'Specific statements about tools are limited to the pages checked in the sources: the DCP tutorial (which does not mention asynchronous saving), the StatefulDataLoader documentation (no statement found on exact resume or prefetched batches) and the Datatrove README. Young\'s interval formula is a first-order approximation that needs the per-checkpoint pause to be much smaller than the time between failures.'),
  ],

  extensions: [
    {
      title: l('SFT / 微调', 'SFT / fine-tuning'),
      body: l(
        '微调的起点恰恰是“只加载权重”：新的 optimizer、新的 LR schedule、新的数据。这在本章的模型里是一个缺陷，在微调里是设计意图。区别在于意图是否被记录：微调 run 的 manifest 应写明起点 checkpoint 属于哪个 run，而它自己的故障恢复仍然需要完整的一致快照。',
        'Fine-tuning starts from exactly "weights only": a new optimizer, a new LR schedule, new data. What is a defect in this chapter\'s model is the intent in fine-tuning. The difference is whether the intent is recorded: a fine-tuning run\'s manifest should name the run its starting checkpoint belongs to, and its own failure recovery still needs a full consistent snapshot.',
      ),
    },
    {
      title: l('推理部署', 'Inference deployment'),
      body: l(
        '推理只需要参数、tokenizer 与模型配置；optimizer 状态和数据位置都不需要。因此“发布给推理的模型产物”和“训练 checkpoint”通常是两种不同的 artifact，体积与完整性要求也不同。',
        'Inference needs only parameters, tokenizer and model configuration; neither optimizer state nor data position. The "model artifact released for inference" and the "training checkpoint" are therefore usually two different artifacts with different sizes and integrity requirements.',
      ),
    },
    {
      title: l('RL 训练', 'RL training'),
      body: l(
        '强化学习的“数据位置”不是一个静态数据集里的下标：样本由当前策略与环境交互产生。可恢复的状态因此还可能包括环境状态和经验缓冲区，“每条样本恰好一次”的计划也不再适用。本站的模型只覆盖固定语料的预训练。',
        'In reinforcement learning the "data position" is not an index into a static dataset: samples come from the current policy interacting with an environment. Resumable state may then also include environment state and an experience buffer, and a plan of "each sample exactly once" no longer applies. This site\'s model covers pretraining on a fixed corpus only.',
      ),
    },
    {
      title: l('MoE 与多模态', 'MoE and multimodal'),
      body: l(
        '清单的结构不变，条目变多：MoE 的路由相关统计量若参与训练也属于状态；多模态的数据位置要覆盖多个数据源各自的进度与它们之间的配对。越多的独立数据流，“同一逻辑快照”的要求越容易被悄悄违反。',
        'The structure of the checklist stays, with more entries: routing-related statistics of an MoE model are state if they take part in training; a multimodal data position must cover the progress of several sources and the pairing between them. The more independent data streams there are, the more easily "one logical snapshot" is silently violated.',
      ),
    },
  ],
};
