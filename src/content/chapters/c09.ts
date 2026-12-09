import { l } from '@/app/i18n';
import type { Chapter } from '../types';

export const chapter: Chapter = {
  id: 'c09',
  n: 9,
  path: 'distributed',
  title: l('模型分片与并行组合', 'Model sharding and combining parallelism'),
  question: l('一个放不进单卡的模型可以沿哪些维度拆开？每种拆法切什么、复制什么、通信什么、省哪类内存、付什么代价？', 'Along which dimensions can a model that does not fit on one device be taken apart? For each: what is split, what is replicated, what is communicated, which memory is relieved, and at what cost?'),

  scenario: [
    l(
      'Atlas-7B 的一份训练配置写着 DP = 8、TP = 4、PP = 2，一共 64 个 GPU；micro-batch 为每个 DP replica 2 条 sequence，gradient accumulation 8 步，sequence length 2048。周报里有人写“global batch = 64 × 2 × 8 = 1024 sequences”，据此推算出的每步 token 数是实际值的 8 倍，learning-rate 的讨论随之全部跑偏。',
      'A training configuration for Atlas-7B says DP = 8, TP = 4, PP = 2, 64 GPUs in all; the micro-batch is 2 sequences per DP replica, gradient accumulation is 8, sequence length 2048. A weekly report states "global batch = 64 × 2 × 8 = 1024 sequences"; the tokens per step derived from it are 8 times the real value, and the whole learning-rate discussion goes astray.',
    ),
    l(
      '另一处：有人为了省显存打开了 fully sharded 模式，同事问“那和 TP = 8 有什么区别？不都是每卡只放八分之一的权重吗？”还有人把 Megatron 语境下的 Sequence Parallelism 当成了处理超长上下文的方法。这三个混淆的根源相同：只记住了“切成几份”，没有记住**切的是什么、谁和谁通信、通信的是什么**。',
      'Elsewhere someone turns on fully sharded mode to save memory and a colleague asks: "How is that different from TP = 8? Both keep an eighth of the weights per device, don\'t they?" Someone else takes Sequence Parallelism in the Megatron sense for a way to handle very long contexts. The three confusions share a root: remembering into how many pieces something is cut, but not **what is cut, who talks to whom, and what they exchange**.',
    ),
  ],

  predict: {
    prompt: l(
      'DP = 8、TP = 4、PP = 2，每个 DP replica 的 micro-batch = 2 sequences，gradient accumulation = 8，sequence length = 2048。每个 optimizer step 的 global batch 是多少 sequences？',
      'DP = 8, TP = 4, PP = 2, a micro-batch of 2 sequences per DP replica, gradient accumulation 8, sequence length 2048. How many sequences is the global batch of one optimizer step?',
    ),
    options: [
      {
        label: l('1024 = 64 × 2 × 8', '1024 = 64 × 2 × 8'),
        correct: false,
        feedback: l('这把 world_size 当成了独立样本的份数。TP 组的 4 个 rank 和 PP 组的 2 个 rank 是在合作计算**同一批**样本，不是各算各的。', 'This treats world_size as the number of independent sample streams. The 4 ranks of a TP group and the 2 ranks of a PP group cooperate on **the same** samples; they do not each process their own.'),
      },
      {
        label: l('128 = 2 × 8 × 8', '128 = 2 × 8 × 8'),
        correct: true,
        feedback: l('对。global batch = micro-batch × accumulation × DP = 2 × 8 × 8 = 128 sequences；token slots = 128 × 2048 = 262 144。world_size = 8 × 4 × 2 = 64 只说明用了多少设备。把 TP 改成 8，global batch 仍是 128。', 'Right. Global batch = micro-batch × accumulation × DP = 2 × 8 × 8 = 128 sequences; token slots = 128 × 2048 = 262,144. world_size = 8 × 4 × 2 = 64 only says how many devices are used. Change TP to 8 and the global batch is still 128.'),
      },
      {
        label: l('16 = 2 × 8', '16 = 2 × 8'),
        correct: false,
        feedback: l('这是**一个** DP replica 在一个 optimizer step 里处理的 sequence 数，还没有乘以 DP = 8。', 'That is what **one** DP replica processes in an optimizer step; it has not yet been multiplied by DP = 8.'),
      },
      {
        label: l('256 = 2 × 8 × 8 × 2', '256 = 2 × 8 × 8 × 2'),
        correct: false,
        feedback: l('多乘了 PP。Pipeline 的两个 stage 处理的是同一条 sequence 的前半段层和后半段层，不是两条 sequence。', 'PP was multiplied in. The two pipeline stages process the earlier and later layers of the same sequence, not two sequences.'),
      },
    ],
  },

  panels: [
    {
      id: 'e.strategies',
      task: l(
        '依次点 DP、ZeRO / FSDP、TP：比较“平时 / 计算时 / 计算后”三根条。哪一种在计算时比平时多？把 D 调到 8 再看。然后比较 SP 与 CP 的“切什么”和“通信什么”两行。',
        'Click DP, ZeRO / FSDP and TP in turn and compare the three bars "at rest / while computing / afterwards". Which one holds more while computing than at rest? Set D to 8 and look again. Then compare the rows "what is split" and "what is communicated" of SP and CP.',
      ),
    },
    {
      id: 'e.groups',
      task: l(
        '默认是 world_size 64 = 8 × 4 × 2、每 node 8 个 GPU。① 选 rank 5，依次看它的 TP、PP、DP 组：各有几个成员、跨几个 node？② 把 TP 从 4 改到 8，确认 global batch 仍是 128。③ 把“最内层的轴”换成 DP：TP 组现在走什么链路？④ 回到 TP 最内层，把 G 改成 2：TP 组还能留在 node 内吗？',
        'The default is world_size 64 = 8 × 4 × 2 with 8 GPUs per node. (1) Select rank 5 and look at its TP, PP and DP groups: how many members each, across how many nodes? (2) Change TP from 4 to 8 and confirm the global batch is still 128. (3) Make DP the innermost axis: which links do TP groups use now? (4) Back to TP innermost, set G to 2: can TP groups still stay inside a node?',
      ),
    },
    {
      id: 'e.memory',
      task: l(
        '把分片模式从 ddp 依次切到 zero1、zero2、zero3，观察每卡常驻的模型状态如何变化、计算前需要 gather 什么。再把组大小改成 1：四种模式应当回到同一个总量。',
        'Switch the sharding mode from ddp through zero1, zero2 and zero3 and watch how the resident model state per device changes and what must be gathered before computing. Then set the group size to 1: all four modes should return to the same total.',
      ),
    },
    {
      id: 'f.pipeline',
      task: l(
        '用 GPipe、4 个 stage、8 个 micro-batch：在时间线上找出 fill、steady、drain 三段，记下 bubble 占比并与 (p−1)/(m+p−1) 对照。把 micro-batch 调到 16 和 32，bubble 怎么变？再切到 1F1B，比较 bubble 和在途 activations 的峰值。',
        'With GPipe, 4 stages and 8 micro-batches: find the fill, steady and drain parts on the timeline, note the bubble fraction and compare it with (p−1)/(m+p−1). Raise the micro-batches to 16 and 32: what happens to the bubble? Then switch to 1F1B and compare the bubble and the peak of in-flight activations.',
      ),
    },
  ],

  plain: [
    l(
      '上一章的 Data Parallel 解决的是“算得不够快”：多几份模型，同时处理更多样本。它不解决“放不下”——每张卡仍然要装下完整的参数、梯度和 optimizer state，还有一个 micro-batch 的 activations。模型或序列再大一点，就必须把**模型本身**拆开。',
      'Data parallelism from the previous chapter addresses "not fast enough": more copies of the model process more samples at once. It does not address "does not fit" — every device still holds full parameters, gradients and optimizer state plus the activations of a micro-batch. For a larger model or sequence the **model itself** has to be taken apart.',
    ),
    l(
      '拆法不止一种，因为“模型在一张卡上占的东西”有好几个维度：可以把**模型状态**分给 DP 组的各个成员保管，用的时候再取回（ZeRO / FSDP）；可以把**一层内部的矩阵**切开，让几张卡合作算完这一层（Tensor Parallel，TP）；可以把**层按深度**分段，每张卡负责一段（Pipeline Parallel，PP）；可以把**长序列**按位置切段（Context Parallel，CP）。每种拆法省下的内存不同，为此付出的通信也不同。',
      'There is more than one way, because what a model occupies on a device has several dimensions: the **model state** can be distributed among the members of a DP group and fetched back when needed (ZeRO / FSDP); **the matrices inside a layer** can be cut so that several devices compute the layer together (tensor parallelism, TP); **the layers** can be divided by depth with each device responsible for a segment (pipeline parallelism, PP); a **long sequence** can be cut by position (context parallelism, CP). Each saves a different kind of memory and pays with a different kind of communication.',
    ),
    l(
      '区分它们最可靠的办法，是对每一种都问同样五个问题：**切什么、复制什么、通信什么、释放哪类内存、引入什么代价**。例如 ZeRO / FSDP 和 TP 平时都只存 1/D 的权重，但前者在计算前把完整参数取回来、每个 rank 独立算完整的 forward；后者从不取回完整权重，组内 rank 交换的是层内的中间结果。',
      'The most reliable way to tell them apart is to ask the same five questions of each: **what is split, what is replicated, what is communicated, which memory is relieved, what cost is added**. For example ZeRO / FSDP and TP both keep 1/D of the weights at rest, but the former fetches full parameters before computing and each rank runs a full forward on its own, whereas the latter never fetches full weights and the ranks of a group exchange intermediate results inside the layer.',
    ),
    l(
      '这些拆法可以组合。本站的核心模型是 dense、CP = 1 的设备网格：world_size = DP × TP × PP。每个 rank 有三个坐标，同时属于三个 **process group**：和它只在 TP 坐标上不同的 rank 组成它的 TP 组，PP、DP 同理。三种组通信的内容、频率和对链路的敏感程度都不同，所以“哪个组落在 node 内、哪个组跨 node”是一个要认真做的决定。',
      'The strategies combine. This site\'s core model is the dense device grid with CP = 1: world_size = DP × TP × PP. Every rank has three coordinates and belongs to three **process groups** at once: the ranks that differ from it only in the TP coordinate form its TP group, and likewise for PP and DP. The three kinds of group differ in what they exchange, how often, and how sensitive they are to the link, so which group stays inside a node and which crosses nodes is a decision to be made with care.',
    ),
    l(
      '最后要记住一条口径：**只有 DP 增加独立样本的数量**。TP、PP 的 rank 是在合作处理同一批样本，所以 global batch 只乘 DP，不乘 world_size。',
      'One convention to keep in mind: **only DP adds independent samples**. TP and PP ranks cooperate on the same samples, so the global batch is multiplied by DP, never by world_size.',
    ),
  ],

  deep: [
    {
      title: l('五个问题，七种策略', 'Five questions, seven strategies'),
      blocks: [
        { t: 'p', s: l('下表与实验 `e.strategies` 使用同一份数据。前五行是 dense decoder-only 主线会遇到的；SP 只在有 TP 时有意义；EP 属于 MoE 拓展。', 'The table uses the same data as the experiment `e.strategies`. The first five rows occur on the dense decoder-only main line; SP only makes sense together with TP; EP belongs to the MoE extension.') },
        {
          t: 'table',
          head: [l('策略', 'Strategy'), l('切什么', 'Split'), l('复制什么', 'Replicated'), l('通信什么', 'Communicated'), l('释放的内存', 'Memory relieved'), l('代价', 'Cost')],
          rows: [
            [l('**DP**', '**DP**'), l('batch：不同 replica 处理不同样本', 'the batch: replicas process different samples'), l('完整模型与全部状态', 'the full model and all its state'), l('每个 optimizer step 的梯度', 'gradients once per optimizer step'), l('无（模型状态不减）', 'none (model state not reduced)'), l('通信量 ∝ 模型大小；global batch 变大', 'traffic ∝ model size; larger global batch')],
            [l('**ZeRO / FSDP**', '**ZeRO / FSDP**'), l('模型状态：optimizer state → 梯度 → 参数，沿 DP 组分片', 'model state: optimizer state → gradients → parameters, sharded across the DP group'), l('计算本身：每个 replica 仍跑完整 forward / backward', 'the computation: each replica still runs a full forward / backward'), l('计算前 all-gather 参数，计算后 reduce-scatter 梯度', 'all-gather parameters before, reduce-scatter gradients after'), l('持久的模型状态', 'persistent model state'), l('每步多出 gather 通信；gather 时有临时峰值；activations 不减', 'extra gather traffic per step; a transient peak while gathered; activations not reduced')],
            [l('**TP**', '**TP**'), l('层内的张量 / 算子', 'tensors and operators inside a layer'), l('样本：TP 组共同计算同一批', 'the samples: the TP group computes the same batch together'), l('层内 activations / 部分结果，每层每次 forward、backward', 'activations and partial results inside layers, per layer in each forward and backward'), l('被分片层的权重、梯度、optimizer state 与部分 activations', 'weights, gradients, optimizer state of sharded layers and part of the activations'), l('通信在关键路径上、频繁、难以重叠', 'communication on the critical path, frequent, hard to overlap')],
            [l('**PP**', '**PP**'), l('层，按深度分成 stage', 'layers, by depth into stages'), l('无', 'nothing'), l('stage 边界的 activations 与梯度（点对点）', 'activations and gradients at stage boundaries (point-to-point)'), l('每卡只放一部分层', 'each device holds only some layers'), l('需要调度；fill / drain 时 stage 空闲（bubble）；在途 activations 要保留', 'needs a schedule; stages idle in fill / drain (the bubble); in-flight activations must be kept')],
            [l('**CP**', '**CP**'), l('序列的上下文维度（整个模型范围）', 'the context dimension of the sequence (across the whole model)'), l('参数', 'parameters'), l('attention 所需的跨段信息', 'cross-segment information needed by attention'), l('随序列长度增长的 activations', 'activations that grow with sequence length'), l('每个 attention 层都要交换', 'an exchange in every attention layer')],
            [l('**SP**（Megatron 语境）', '**SP** (Megatron sense)'), l('TP 未覆盖处（LayerNorm、Dropout）的 activations，沿序列维度', 'activations where TP does not apply (LayerNorm, Dropout), along the sequence dimension'), l('同 TP；复用 TP 组', 'as TP; reuses the TP group'), l('进出 TP 区域时的 gather / scatter', 'gather / scatter when entering and leaving TP regions'), l('LayerNorm / Dropout 处的 activation 内存', 'activation memory at LayerNorm / Dropout'), l('只能与 TP 一起用', 'only usable with TP')],
            [l('**EP**（MoE 拓展）', '**EP** (MoE extension)'), l('MoE 层的 experts', 'the experts of MoE layers'), l('非 expert 层', 'the non-expert layers'), l('token dispatch：把 token 送到其 expert 所在 rank 再送回', 'token dispatch: tokens go to the rank of their expert and back'), l('expert 参数与状态', 'expert parameters and state'), l('流量取决于路由，可能不均衡', 'traffic depends on routing and can be unbalanced')],
          ],
        },
        { t: 'note', s: l('各行的事实依据：Megatron 的并行策略指南（DP、TP、PP、CP、EP、SP 各自拆什么；SP 建议与 TP 一起启用）、FSDP 教程与 DeepSpeed 的 ZeRO 教程（分片什么、何时 gather / scatter）、Ultra-Scale Playbook（TP 分片权重、梯度、optimizer state 与激活；SP 与 TP 紧耦合；CP 与 SP 是不同方法）。“代价”一列中的定性判断是一般概念，不是对任何硬件的测量。', "Factual basis of the rows: Megatron's parallelism guide (what DP, TP, PP, CP, EP and SP each split; SP recommended together with TP), the FSDP tutorial and DeepSpeed's ZeRO tutorial (what is sharded and when it is gathered / scattered), and the Ultra-Scale Playbook (TP shards weights, gradients, optimizer state and activations; SP is tightly coupled to TP; CP and SP are different methods). The qualitative judgements in the cost column are general concepts, not measurements of any hardware.") },
      ],
    },
    {
      title: l('ZeRO / FSDP 与 TP：同样是 1/D，做法完全不同', 'ZeRO / FSDP versus TP: the same 1/D, entirely different mechanics'),
      blocks: [
        { t: 'p', s: l('ZeRO 分三个阶段逐步把模型状态分片到 DP 组的成员上。按 DeepSpeed 教程的说法：Stage 1 分片 optimizer states；Stage 2 另外分片用于更新权重的梯度；Stage 3 另外分片模型参数，并在 forward / backward 期间自动收集和分片。FSDP 教程描述的是同一类机制：forward / backward 之前把分片参数 all-gather 成完整参数，计算后重新分片；本地完整梯度经 reduce-scatter 变成分片梯度。', "ZeRO shards model state across the members of the DP group in three stages. In the words of DeepSpeed's tutorial: stage 1 partitions the optimizer states; stage 2 also partitions the gradients used for the update; stage 3 also partitions the model parameters and collects and partitions them automatically during forward and backward. The FSDP tutorial describes the same kind of mechanism: sharded parameters are all-gathered into full ones before forward / backward and re-sharded afterwards; full local gradients are reduce-scattered into sharded gradients.") },
        {
          t: 'tex',
          tex: 'M_{\\text{state}}^{(1)} = 2\\Psi + 2\\Psi + \\frac{k\\Psi}{N_d},\\qquad M_{\\text{state}}^{(2)} = 2\\Psi + \\frac{2\\Psi + k\\Psi}{N_d},\\qquad M_{\\text{state}}^{(3)} = \\frac{2\\Psi + 2\\Psi + k\\Psi}{N_d}',
          where: [
            l('$M_{\\text{state}}^{(s)}$：ZeRO stage s 下每个设备的持久模型状态（bytes）', '$M_{\\text{state}}^{(s)}$: persistent model state per device under ZeRO stage s (bytes)'),
            l('$\\Psi$：参数个数；$2\\Psi$ 是半精度参数或梯度的字节数', '$\\Psi$: number of parameters; $2\\Psi$ is the bytes of half-precision parameters or gradients'),
            l('$k\\Psi$：FP32 参数副本与 optimizer state 的字节数，混合精度 Adam 时 $k = 12$', '$k\\Psi$: bytes of the FP32 parameter copy and optimizer state, $k = 12$ for mixed-precision Adam'),
            l('$N_d$：DP 组的大小', '$N_d$: size of the DP group'),
          ],
        },
        { t: 'p', s: l('（公式形式取自 Ultra-Scale Playbook。）注意两点：$N_d = 1$ 时三个式子都回到 $16\\Psi$；这些只是**持久状态**，stage 3 在计算某个单元时还要临时持有它 gather 回来的完整参数，activations 也完全没有减少。显存的完整拆解见第 7 章与实验 `e.memory`。', '(The form of the formulas is taken from the Ultra-Scale Playbook.) Note two things: for $N_d = 1$ all three reduce to $16\\Psi$; and these are **persistent state** only — stage 3 temporarily also holds the full parameters it gathered for the unit being computed, and activations are not reduced at all. The full memory breakdown is in chapter 7 and the `e.memory` experiment.') },
        {
          t: 'table',
          head: [l('', ''), l('ZeRO-3 / FSDP', 'ZeRO-3 / FSDP'), l('TP', 'TP')],
          rows: [
            [l('平时每卡存', 'stored per device at rest'), l('被分片状态的 1/D', '1/D of the sharded state'), l('被分片层的 1/TP', '1/TP of the sharded layers')],
            [l('计算一个单元时', 'while computing a unit'), l('取回该单元的**完整**参数，独立算完整的 forward / backward', 'fetches the **full** parameters of the unit and computes a full forward / backward independently'), l('只用自己那一片权重算出部分结果，再与组内合并', 'computes a partial result with its own slice of the weights, then combines within the group')],
            [l('通信的是', 'what is communicated'), l('参数（all-gather）和梯度（reduce-scatter）', 'parameters (all-gather) and gradients (reduce-scatter)'), l('activations 与其梯度', 'activations and their gradients')],
            [l('组内各 rank 的样本', 'samples of the ranks in the group'), l('**不同**（它是 DP 组）', '**different** (it is the DP group)'), l('**相同**', '**the same**')],
            [l('activation 内存', 'activation memory'), l('不变', 'unchanged'), l('部分减少', 'partly reduced')],
            [l('是 world_size 的因子吗', 'a factor of world_size?'), l('否：它改变 DP 组内谁存什么', 'no: it changes who stores what inside the DP group'), l('是', 'yes')],
          ],
        },
        { t: 'note', s: l('FSDP 教程还记录了一个与 dtype 有关的细节：MixedPrecisionPolicy 可以让参数以 bfloat16 参与计算、以 float32 做梯度归约。这再次说明 collective 的 dtype 是契约的一部分（见上一章）。', 'The FSDP tutorial records a dtype-related detail as well: a MixedPrecisionPolicy can cast parameters to bfloat16 for computation and reduce gradients in float32. Another reminder that the dtype of a collective is part of its contract (see the previous chapter).') },
      ],
    },
    {
      title: l('TP、SP 与 CP：三个都和“切张量”有关，切的却不是同一个东西', 'TP, SP and CP: all three cut tensors, but not the same thing'),
      blocks: [
        { t: 'p', s: l('**TP** 切的是层内的权重。以一个线性层 $y = xW$ 为例，把 $W$ 按列分成 TP 份：每个 rank 用自己的那几列算出 $y$ 的对应列，输入 $x$ 需要在每个 rank 上都有。两个相邻的线性层可以一个按列切、一个按行切，使中间结果不必合并，只在最后做一次组内归约。', '**TP** cuts the weights inside a layer. Take a linear layer $y = xW$ and split $W$ by columns into TP parts: each rank computes the matching columns of $y$ from its own columns of $W$, and the input $x$ must be present on every rank. Two consecutive linear layers can be cut one by columns and one by rows so that the intermediate result need not be merged, leaving a single reduction within the group at the end.') },
        {
          t: 'code',
          lang: 'text',
          kind: 'pseudocode',
          code: `# two linear layers under TP, group of T ranks; x is available on every rank
# rank t holds W1[:, cols_t]  (column split)  and  W2[rows_t, :]  (row split)
h_t = x @ W1[:, cols_t]        # partial hidden state: only rank t's columns
z_t = act(h_t) @ W2[rows_t, :] # partial contribution to the output, full output shape
z   = ALL_REDUCE(z_t, op=SUM)  # one collective in the TP group per such block
# nothing here ever materialises the full W1 or W2 on one device`,
          caption: l('TP 的结构示意：权重永不取回；通信的是 activations。具体哪些层怎么切取决于框架。', 'The structure of TP: weights are never fetched back; what is communicated is activations. Which layers are cut and how depends on the framework.'),
        },
        { t: 'p', s: l('TP 没有覆盖到的部分——例如 LayerNorm 和 Dropout——仍然在每个 rank 上持有完整的 activations。**Sequence Parallelism（SP，Megatron 语境）**处理的正是这一段：在这些区域把 activations 沿 sequence 维度分给 TP 组的成员，本站的模型假设进入 TP 区域时再 gather 成完整序列、离开时重新按序列分片（这一步的细节不来自所引用的指南页面）。它复用 TP 组，只在有 TP 时才有意义；Megatron 的指南建议只要用 TP 就启用它。', 'The parts TP does not cover — LayerNorm and Dropout, for example — still hold full activations on every rank. **Sequence Parallelism (SP, in the Megatron sense)** handles exactly that: in those regions the activations are split along the sequence dimension among the members of the TP group, and this site\'s model assumes they are gathered into the full sequence on entering a TP region and split again on leaving it (that detail is not taken from the cited guide page). It reuses the TP group and only makes sense with TP; Megatron\'s guide recommends enabling it whenever TP is used.') },
        { t: 'p', s: l('**Context Parallel（CP）**是另一回事：它在整个模型范围内把输入沿序列维度切段，每个 rank 处理一段；attention 需要看到其他段，所以每个 attention 层都要交换必要的信息。它面向的是“序列太长，activations 放不下”。', '**Context parallelism (CP)** is something else: it cuts the input along the sequence dimension across the whole model, each rank handling one segment; attention needs to see the other segments, so every attention layer exchanges the necessary information. It targets sequences so long that their activations do not fit.') },
        {
          t: 'table',
          head: [l('', ''), l('SP（Megatron）', 'SP (Megatron)'), l('CP', 'CP')],
          rows: [
            [l('作用范围', 'scope'), l('只在 TP 未覆盖的区域', 'only the regions TP does not cover'), l('整个模型', 'the whole model')],
            [l('使用哪个组', 'group used'), l('TP 组（不新增 rank）', 'the TP group (no new ranks)'), l('自己的轴，需要扩展设备网格', 'its own axis; needs an extended device grid')],
            [l('attention 是否受影响', 'is attention affected?'), l('否：进入 TP 区域前已 gather 成完整序列', 'no: the sequence is gathered before entering the TP region'), l('是：attention 需要跨段信息交换', 'yes: attention needs cross-segment exchange')],
            [l('解决的问题', 'problem addressed'), l('TP 之后剩下的那部分 activation 内存', 'the activation memory left over after TP'), l('长上下文本身', 'long context itself')],
          ],
        },
      ],
    },
    {
      title: l('设备网格、rank 坐标与 batch 口径', 'The device grid, rank coordinates and batch accounting'),
      blocks: [
        {
          t: 'tex',
          tex: '\\begin{aligned} \\text{world\\_size} &= DP \\times TP \\times PP \\\\ B_{\\text{global}} &= b_{\\mu} \\times A \\times DP \\\\ T_{\\text{slots}} &= B_{\\text{global}} \\times S \\end{aligned}',
          where: [
            l('$DP, TP, PP$：三个轴上的并行度（dense、CP = 1）', '$DP, TP, PP$: degrees of parallelism along the three axes (dense, CP = 1)'),
            l('$b_{\\mu}$：每个 DP replica 的 micro-batch（sequences）', '$b_{\\mu}$: micro-batch per DP replica (sequences)'),
            l('$A$：gradient accumulation 步数', '$A$: gradient accumulation steps'),
            l('$B_{\\text{global}}$：每个 optimizer step 的 global batch（sequences）', '$B_{\\text{global}}$: global batch per optimizer step (sequences)'),
            l('$S$：sequence length（token slots / sequence）；$T_{\\text{slots}}$：每个 optimizer step 处理的 token slots', '$S$: sequence length (token slots per sequence); $T_{\\text{slots}}$: token slots processed per optimizer step'),
          ],
        },
        { t: 'h', s: l('深入例子：world_size 64 = 8 × 4 × 2', 'Worked example: world_size 64 = 8 × 4 × 2') },
        { t: 'p', s: l('取 DP = 8、TP = 4、PP = 2，$b_\\mu = 2$、$A = 8$、$S = 2048$。world_size = 64；$B_{\\text{global}} = 2 \\times 8 \\times 8 = 128$ sequences；$T_{\\text{slots}} = 128 \\times 2048 = 262\\,144$。有效 loss token 还要按 labels / mask 逐位求和，不一定等于 slots（见第 3 章）。这组数只用来解释 group 与 batch，不是调优后的推荐配置。', 'Take DP = 8, TP = 4, PP = 2, $b_\\mu = 2$, $A = 8$, $S = 2048$. world_size = 64; $B_{\\text{global}} = 2 \\times 8 \\times 8 = 128$ sequences; $T_{\\text{slots}} = 128 \\times 2048 = 262{,}144$. Valid loss tokens must still be summed position by position from labels and masks and need not equal the slots (see chapter 3). These numbers only illustrate groups and batches; they are not a tuned recommendation.') },
        { t: 'p', s: l('要谈“谁和谁通信”，需要一个 rank → 坐标的映射。本站默认约定是 **TP 最内层、DP 最外层**：', 'To talk about who communicates with whom, a rank → coordinate mapping is needed. This site\'s default convention is **TP innermost, DP outermost**:') },
        {
          t: 'tex',
          tex: '\\text{rank} = tp + TP\\cdot\\big(pp + PP\\cdot dp\\big)',
          where: [l('$dp \\in [0, DP)$，$pp \\in [0, PP)$，$tp \\in [0, TP)$：rank 在三个轴上的坐标', '$dp \\in [0, DP)$, $pp \\in [0, PP)$, $tp \\in [0, TP)$: the coordinates of the rank on the three axes')],
        },
        {
          t: 'list',
          items: [
            l('rank 5 → 5 = 1 + 4·(1 + 2·0)，坐标 (dp 0, pp 1, tp 1)。', 'rank 5 → 5 = 1 + 4·(1 + 2·0), coordinates (dp 0, pp 1, tp 1).'),
            l('它的 **TP 组**（只变 tp）：{4, 5, 6, 7}。', 'Its **TP group** (only tp varies): {4, 5, 6, 7}.'),
            l('它的 **PP 组**（只变 pp）：{1, 5}。', 'Its **PP group** (only pp varies): {1, 5}.'),
            l('它的 **DP 组**（只变 dp）：{5, 13, 21, 29, 37, 45, 53, 61}。', 'Its **DP group** (only dp varies): {5, 13, 21, 29, 37, 45, 53, 61}.'),
            l('全局共有 16 个 TP 组、32 个 PP 组、8 个 DP 组；每一类组都把 64 个 rank 不重不漏地划分一遍，三个组两两只在 rank 5 相交。', 'Globally there are 16 TP groups, 32 PP groups and 8 DP groups; each type partitions the 64 ranks exactly once, and the three groups of rank 5 intersect pairwise only in rank 5.'),
          ],
        },
        { t: 'note', s: l('这个编号顺序是本站的约定。不同框架的网格顺序不同，同一个 rank 号在两个代码库里可能对应完全不同的坐标；排查问题时要先确认所用框架的映射。', 'This ordering is a convention of this site. Frameworks order their grids differently, and the same rank number can mean entirely different coordinates in two code bases; when debugging, first confirm the mapping of the framework in use.') },
        { t: 'h', s: l('哪些东西不是 world_size 的因子', 'What is not a factor of world_size') },
        {
          t: 'list',
          items: [
            l('**ZeRO stage**：改变 DP 组内的存储方式，不增加 rank。', '**ZeRO stage**: changes storage inside the DP group; adds no ranks.'),
            l('**SP**：TP 组内的做法，不是新的轴。', '**SP**: a technique inside the TP group, not a new axis.'),
            l('**CP**：是一个真正的轴，但本站核心模型固定 CP = 1；要引入它，必须先明确扩展后的设备网格。', '**CP**: a genuine axis, but fixed at CP = 1 in this site\'s core model; to introduce it, the extended device grid must first be defined explicitly.'),
            l('**EP**：Megatron 的指南按它自己的约定写作 Total GPUs = TP × PP × CP × EP × DP，但该页没有说明 EP 与 DP 的关系，且其自身的一个示例行与这个乘积并不相符。本站因此不把 EP 当作可以无条件相乘的因子。', '**EP**: Megatron\'s guide writes Total GPUs = TP × PP × CP × EP × DP as its own convention, but the page does not explain how EP relates to DP, and one of its own example rows does not satisfy the product. This site therefore does not treat EP as a factor that can always be multiplied in.'),
          ],
        },
      ],
    },
    {
      title: l('拓扑：三种组分别走哪类链路', 'Topology: which kind of link each group uses'),
      blocks: [
        { t: 'p', s: l('把集群抽象成二维：每个 **node** 有 G 个 GPU 和一套 node 内互联；node 之间通过 node 间网络相连。rank 按编号顺序填进 node（rank r 在 node ⌊r / G⌋）。这只是一个教学抽象——真实集群的 node 内互联方式、node 间带宽和布线各不相同，不能假设任何两个集群相同。', 'Abstract the cluster into two dimensions: every **node** has G GPUs and an intra-node interconnect; nodes are linked by an inter-node network. Ranks fill nodes in rank order (rank r sits on node ⌊r / G⌋). This is a teaching abstraction only — real clusters differ in intra-node interconnect, inter-node bandwidth and wiring, and no two should be assumed alike.') },
        {
          t: 'table',
          head: [l('组', 'Group'), l('通信内容', 'What is exchanged'), l('频率', 'How often'), l('方式', 'Pattern')],
          rows: [
            [l('TP', 'TP'), l('层内 activations / 部分结果及其梯度', 'in-layer activations / partial results and their gradients'), l('每个被分片的层，每次 forward 与 backward', 'every sharded layer, every forward and backward'), l('组内 collective', 'collective within the group')],
            [l('PP', 'PP'), l('stage 边界的 activations 与梯度', 'activations and gradients at stage boundaries'), l('每个 micro-batch 经过边界时', 'whenever a micro-batch crosses a boundary'), l('相邻 stage 点对点', 'point-to-point between neighbours')],
            [l('DP', 'DP'), l('梯度；分片模式下还有参数', 'gradients; with sharding also parameters'), l('每个 optimizer step（分片模式下还有计算前后的 gather / scatter）', 'once per optimizer step (with sharding also the gather / scatter around computation)'), l('组内 collective', 'collective within the group')],
          ],
        },
        { t: 'p', s: l('在 64 = 8 × 4 × 2、G = 8、TP 最内层的例子里：每个 node 恰好装下一个 DP replica（2 个 stage × 4 个 TP rank）。于是 16 个 TP 组全部只走 node 内互联，32 个 PP 组也全部在 node 内，8 个 DP 组各自跨 8 个 node。频率最高、最难与计算重叠的 TP 通信留在了 node 内，每步一次的 DP 通信走 node 间网络。', 'In the example 64 = 8 × 4 × 2 with G = 8 and TP innermost, each node holds exactly one DP replica (2 stages × 4 TP ranks). All 16 TP groups then use intra-node links only, all 32 PP groups stay inside a node too, and each of the 8 DP groups spans 8 nodes. The most frequent traffic that is hardest to overlap with compute, TP, stays inside the node; DP traffic, once per step, uses the inter-node network.') },
        {
          t: 'list',
          items: [
            l('把最内层换成 **DP**（rank = dp + DP·(pp + PP·tp)）：每个 node 装的是 8 个 DP replica 的同一个 (pp, tp) 位置。DP 组全在 node 内，而 16 个 TP 组全部跨 node。配置数字没变，通信走的链路完全换了。', 'Make **DP** innermost (rank = dp + DP·(pp + PP·tp)): each node now holds the same (pp, tp) position of 8 DP replicas. DP groups are entirely intra-node while all 16 TP groups cross nodes. The configuration numbers are unchanged; the links carrying the traffic are completely different.'),
            l('保持 TP 最内层但 **G = 2**：一个 TP 组（4 个 rank）要占 2 个 node，变成“node 内 + 跨 node”的混合。TP ≤ G 且 G 是 TP 的倍数时，TP 组才能整个留在 node 内。', 'Keep TP innermost but set **G = 2**: a TP group (4 ranks) occupies 2 nodes and becomes a mix of intra- and inter-node. TP groups stay entirely inside a node only when TP ≤ G and G is a multiple of TP.'),
            l('实验只标出链路**类别**，不预测速度：对 TP、DP 的 collective 不假设具体算法，PP 则逐跳分类。', 'The experiment marks only the **class** of link and predicts no speed: no algorithm is assumed for the TP and DP collectives, while PP is classified hop by hop.'),
          ],
        },
        { t: 'note', s: l('这也是为什么训练平台需要拓扑感知的 placement（第 5 章）：作业请求的不只是“64 个 GPU”，而是“8 组、每组 8 个在同一个 node 内的 GPU”。满足不了这种约束的 placement 即使能启动，TP 通信也会落到更慢、更共享的链路上。', 'This is also why a training platform needs topology-aware placement (chapter 5): the job is not asking for "64 GPUs" but for "8 sets of 8 GPUs each within one node". A placement that cannot meet the constraint may still start, but TP traffic then lands on slower, more shared links.') },
      ],
    },
    {
      title: l('Pipeline 的 fill / steady / drain 与 bubble', 'Pipeline fill / steady / drain and the bubble'),
      blocks: [
        { t: 'p', s: l('PP 把层分成 p 个 stage。一个 micro-batch 必须先经过 stage 0 才能进入 stage 1，所以在最开始，靠后的 stage 没有活干；最后，靠前的 stage 先做完。把一个 optimizer step 的 batch 切成 m 个 micro-batch 依次送入，就能让各 stage 在中间一段时间同时忙碌。', 'PP divides the layers into p stages. A micro-batch must pass stage 0 before it can enter stage 1, so at the start the later stages have nothing to do, and at the end the earlier stages finish first. Cutting the batch of one optimizer step into m micro-batches and feeding them in turn lets the stages be busy at the same time in the middle.') },
        {
          t: 'list',
          items: [
            l('**fill（填充）**：前 p − 1 个时间槽，micro-batch 还没到达靠后的 stage。', '**fill**: the first p − 1 slots, before micro-batches have reached the later stages.'),
            l('**steady（稳态）**：所有 stage 都在工作。', '**steady**: all stages are working.'),
            l('**drain（排空）**：最后 p − 1 个时间槽，靠前（forward）或靠后（backward）的 stage 已经没有活。', '**drain**: the last p − 1 slots, when the earlier (forward) or later (backward) stages have run out of work.'),
          ],
        },
        { t: 'p', s: l('fill 和 drain 中的空闲就是 **bubble**。对**平衡的** GPipe 式调度（所有 forward 做完再做所有 backward；每个 stage 的 forward 时间都是 f、backward 都是 b；忽略 stage 间传输）：', 'The idle time in fill and drain is the **bubble**. For a **balanced** GPipe-style schedule (all forwards, then all backwards; every stage has forward time f and backward time b; inter-stage transfer ignored):') },
        {
          t: 'tex',
          tex: 'T = (m + p - 1)(f + b),\\qquad \\frac{\\text{bubble}}{T} = \\frac{p-1}{m+p-1},\\qquad \\frac{\\text{bubble}}{\\text{ideal}} = \\frac{p-1}{m}',
          where: [
            l('$p$：pipeline stage 数；$m$：每个 optimizer step 的 micro-batch 数', '$p$: number of pipeline stages; $m$: micro-batches per optimizer step'),
            l('$f, b$：一个 stage 处理一个 micro-batch 的 forward / backward 时间（同一时间单位）', '$f, b$: forward / backward time of one stage on one micro-batch (same time unit)'),
            l('$T$：一个 optimizer step 的总时间；ideal $= m(f+b)$ 是没有空闲时每个 stage 的工作时间', '$T$: total time of one optimizer step; ideal $= m(f+b)$ is the working time of each stage with no idling'),
            l('两种比值都有人用：GPipe 论文给出的是占总时间的比例 $O\\big((K-1)/(M+K-1)\\big)$；Ultra-Scale Playbook 给出的是相对理想时间的比例 $(p-1)/m$', 'Both ratios are in use: the GPipe paper gives the share of total time, $O\\big((K-1)/(M+K-1)\\big)$; the Ultra-Scale Playbook gives the ratio to ideal time, $(p-1)/m$'),
          ],
        },
        { t: 'p', s: l('例：p = 4、m = 8、f = 1、b = 2（时间单位）。T = 11 × 3 = 33，ideal = 24，bubble = 9：占总时间 3/11 ≈ 27.3%，相对理想时间 3/8 = 37.5%。把 m 提高到 32：3/35 ≈ 8.6%。GPipe 论文指出 M ≥ 4K 时这部分开销可以忽略。代价在另一边：GPipe 式调度要等所有 forward 做完才开始 backward，所以 m 个 micro-batch 的 activations 要同时保留。', 'Example: p = 4, m = 8, f = 1, b = 2 (time units). T = 11 × 3 = 33, ideal = 24, bubble = 9: 3/11 ≈ 27.3% of total time, or 3/8 = 37.5% relative to ideal. Raise m to 32: 3/35 ≈ 8.6%. The GPipe paper notes that the overhead is negligible when M ≥ 4K. The price is on the other side: a GPipe-style schedule starts backward only after all forwards, so the activations of all m micro-batches are held at once.') },
        { t: 'note', s: l('**1F1B** 是另一种调度：一个 micro-batch 的 forward 到达最后一个 stage 后尽早开始它的 backward，forward 与 backward 交替进行。按 Ultra-Scale Playbook 的说法，它的 bubble 大小与上面相同；区别在于同时在途的 micro-batch 更少，需要保留的 activations 也更少。上面的 T 的推导是针对平衡 GPipe 的，不能原样套到 1F1B、interleaved 或各 stage 不均衡的情况上——实验 `f.pipeline` 里的数值是从模拟出的时间线上**量**出来的，只有在平衡 GPipe 条件下才与公式对照。', '**1F1B** is a different schedule: once a micro-batch\'s forward reaches the last stage its backward starts as early as possible, and forwards and backwards alternate. According to the Ultra-Scale Playbook its bubble has the same size as above; the difference is fewer micro-batches in flight and therefore fewer activations to keep. The derivation of T above is for balanced GPipe and must not be pasted onto 1F1B, interleaved stages or unbalanced stages — the numbers in the `f.pipeline` experiment are **measured** on the simulated timeline and are compared with the formula only under balanced GPipe conditions.') },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('先加 DP', 'Add DP first'),
      when: l('模型状态和一个 micro-batch 的 activations 放得进单卡；目标是更高的吞吐', 'Model state and one micro-batch of activations fit on a device; the goal is throughput'),
      cost: l('不省模型状态内存；global batch 随 DP 变大，需要重新考虑 learning rate 等超参', 'No model-state memory saved; the global batch grows with DP, so learning rate and other hyperparameters need revisiting'),
    },
    {
      option: l('ZeRO / FSDP（在 DP 组内分片状态）', 'ZeRO / FSDP (shard state inside the DP group)'),
      when: l('瓶颈是持久的模型状态（参数、梯度、optimizer state），而 activations 还放得下', 'The bottleneck is persistent model state (parameters, gradients, optimizer state) while activations still fit'),
      cost: l('每步多出参数 gather 的通信与临时内存峰值；不减少 activations', 'Parameter-gather traffic and a transient memory peak every step; activations not reduced'),
    },
    {
      option: l('TP（最好配合 SP）', 'TP (ideally with SP)'),
      when: l('单层的权重或 activations 就已经太大；TP 组能放在 node 内', 'A single layer\'s weights or activations are already too large; the TP group can be kept inside a node'),
      cost: l('每层都有关键路径上的通信；TP 组一旦跨 node，代价明显上升', 'Critical-path communication in every layer; the cost rises sharply once a TP group crosses nodes'),
    },
    {
      option: l('PP', 'PP'),
      when: l('模型很深，按层分段后每段放得进一卡（或一个 TP 组）；可以把 batch 切成足够多的 micro-batch', 'A deep model whose depth segments fit on a device (or a TP group); the batch can be cut into enough micro-batches'),
      cost: l('bubble（p − 1 个槽的空闲）与调度复杂度；在途 micro-batch 的 activations；stage 不均衡时最慢的 stage 决定节奏', 'The bubble (p − 1 idle slots) and scheduling complexity; activations of in-flight micro-batches; with unbalanced stages the slowest one sets the pace'),
    },
    {
      option: l('CP', 'CP'),
      when: l('瓶颈是超长序列带来的 activations', 'The bottleneck is activations caused by very long sequences'),
      cost: l('每个 attention 层的跨段信息交换；需要明确扩展后的设备网格', 'Cross-segment exchange in every attention layer; an extended device grid must be defined'),
    },
  ],

  bridge: [
    {
      concept: l('ZeRO / FSDP ≈ 分片存储 + 用时取回', 'ZeRO / FSDP ≈ sharded storage, fetched on use'),
      link: l('状态平时按分片分散保存，需要完整视图时再从各分片读回——和分布式存储里“数据分片存放、查询时汇聚”的结构相同。', 'State is kept scattered in shards and read back from all of them when a full view is needed — the same structure as sharded storage that is gathered at query time.'),
      boundary: l('存储系统里的分片是为了容量和容错，通常带副本。这里的分片**没有副本**：任何一个 rank 丢了，状态就不完整；而且“取回”每个训练步都发生，是热路径上的通信，不是偶尔的读取。', 'Shards in a storage system exist for capacity and fault tolerance and usually have replicas. These shards have **no replica**: lose any rank and the state is incomplete; and the fetch happens in every training step, which makes it hot-path communication rather than an occasional read.'),
    },
    {
      concept: l('PP ≈ 流水线式的多阶段处理', 'PP ≈ staged pipeline processing'),
      link: l('micro-batch 像记录一样依次流过各 stage，stage 之间只传边界数据；最慢的 stage 决定整体节奏——和流处理中的 backpressure 类似。', 'Micro-batches flow through the stages like records, only boundary data passes between stages, and the slowest stage sets the pace — much like backpressure in stream processing.'),
      boundary: l('数据流水线是单向的。训练的 pipeline 是**双向**的：forward 走完还要沿原路 backward，每个 stage 必须保留它在 forward 时的 activations 直到对应的 backward 到来；并且每个 optimizer step 都要重新 fill 和 drain，bubble 无法靠“一直流”消除。', 'A data pipeline is one-way. A training pipeline is **two-way**: after forward the gradient travels back along the same path, each stage must keep its forward activations until the matching backward arrives, and every optimizer step fills and drains again, so the bubble cannot be removed by streaming forever.'),
    },
    {
      concept: l('拓扑感知 ≈ data locality', 'Topology awareness ≈ data locality'),
      link: l('Spark / HDFS 尽量把 task 调度到数据所在的节点或机架，以避免跨机架传输；这里是把通信最频繁的组（TP）放进同一个 node。', 'Spark and HDFS try to schedule tasks on the node or rack that holds the data to avoid cross-rack transfer; here the group that communicates most often (TP) is placed inside one node.'),
      boundary: l('data locality 是偏好：放不到本地，task 换个节点读远端数据也能跑。并行训练的 group 结构是硬性的：所有 rank 必须同时在位（gang），而且 locality 决定的是每一层、每一步都发生的通信的速度，不是一次性读取的速度。', 'Data locality is a preference: a task that cannot run locally still works by reading remotely. The group structure of parallel training is rigid: all ranks must be present at once (a gang), and locality determines the speed of communication that happens in every layer of every step, not of a one-off read.'),
    },
  ],

  transfer: {
    q: l(
      '一个 Spark 作业有 64 个 executor。有人说“所以每批能处理 64 份数据”。在什么情况下这句话是对的？把同样的问题搬到 world_size = 64 的训练作业上，答案为什么可能是 8？',
      'A Spark job has 64 executors. Someone says "so each batch processes 64 shares of data". When is that true? Carry the same question over to a training job with world_size = 64: why might the answer be 8?',
    ),
    a: l(
      '在 Spark 里这大致成立，因为每个 executor 上的 task 处理的是**不同的分区**：并行度就是独立数据份数。训练作业的 64 个 rank 不一定各自处理不同的数据：只有 DP 轴对应“不同的样本”。在 DP = 8、TP = 4、PP = 2 时，每 8 个 rank（4 个 TP × 2 个 PP）合起来才构成**一份**完整的模型副本，它们共同处理同一批样本，所以独立的数据份数是 8。判断口径的方法是问：“如果去掉这个 rank，是少了一份数据，还是少了模型的一部分？”前者是 DP，后者是 TP / PP。',
      'In Spark it is roughly true, because the tasks on the executors process **different partitions**: parallelism equals the number of independent data shares. The 64 ranks of a training job do not necessarily each process different data: only the DP axis corresponds to different samples. With DP = 8, TP = 4, PP = 2, every 8 ranks (4 TP × 2 PP) together make up **one** complete model replica and jointly process the same samples, so the number of independent data shares is 8. The test for the convention is to ask: "If this rank were removed, would a share of the data be missing, or a part of the model?" The former is DP, the latter TP / PP.',
    ),
  },

  interview: [
    {
      q: 'Compare data parallelism, ZeRO/FSDP, tensor parallelism and pipeline parallelism. For each, what is split, what is communicated, and what memory does it save?',
      explainZh: '考察是否能用统一的维度（切什么 / 复制什么 / 通信什么 / 省什么 / 代价）区分几种策略，尤其是 ZeRO / FSDP 与 TP 的区别，而不是只背名词。',
      answerEn:
        'I would answer along the same five questions for each. Data parallelism splits the batch: every replica holds the full model and state, and they exchange gradients once per optimizer step; it saves no model-state memory but adds throughput and enlarges the global batch. ZeRO or FSDP keeps the data-parallel computation but shards the model state across the DP group — optimizer state, then gradients, then parameters; with full sharding each rank all-gathers the parameters of a unit before computing it and reduce-scatters gradients afterwards, so persistent state drops roughly by the group size at the cost of extra parameter traffic and a transient peak, and activation memory is unchanged. Tensor parallelism splits tensors inside a layer; ranks in a TP group work on the same samples and exchange activations in every layer, in forward and backward; it reduces weights, their state and part of the activations but puts communication on the critical path, so I would keep TP groups inside a node. Pipeline parallelism splits layers by depth into stages that pass boundary activations and gradients; each device holds only some layers, but it needs a schedule and has a fill/drain bubble of p − 1 slots, which shrinks relative to the work as the number of micro-batches grows. Which to use depends on what does not fit: model state, a single layer, depth, or sequence length — and on the topology available.',
      followUps: ['ZeRO-3 and TP both store 1/D of the weights per device. What is the essential difference?', 'How is Megatron-style sequence parallelism different from context parallelism?', 'Which of these change the global batch size?'],
      mistakes: [
        l('把 ZeRO / FSDP 说成“另一种 TP”，或认为它减少 activation 内存。', 'Calling ZeRO / FSDP "another kind of TP", or claiming it reduces activation memory.'),
        l('把 Megatron 语境下的 SP 与 CP 混为一谈。', 'Conflating Megatron-style SP with CP.'),
        l('只讲省多少内存，不讲多出来的通信落在什么路径上。', 'Stating memory savings without saying on which path the added communication sits.'),
      ],
    },
    {
      q: 'A job runs with DP=8, TP=4, PP=2. What is the world size, what is the global batch if each DP replica uses micro-batch 2 with 8 accumulation steps, and how would you place the ranks on 8-GPU nodes?',
      explainZh: '考察 batch 口径（只按 DP 计）、rank group 的概念，以及是否把通信频率与链路类别联系起来做 placement 决定；同时看是否声明了假设。',
      answerEn:
        'In a dense grid without context parallelism the world size is DP × TP × PP = 64. The global batch counts DP replicas only: 2 × 8 × 8 = 128 sequences per optimizer step; with sequence length 2048 that is 262,144 token slots, and the number of valid loss tokens depends on labels and masks. TP and PP ranks cooperate on the same samples, so they do not multiply the batch. For placement I would look at what each group exchanges: TP groups communicate activations in every layer of every forward and backward, PP groups pass boundary tensors per micro-batch, and DP groups exchange gradients once per optimizer step. So I would order ranks with TP innermost so that each TP group of 4 sits inside one node; with 8 GPUs per node a node then holds one full replica — both pipeline stages, each a TP group of 4 — and only DP traffic crosses nodes. I would state the assumptions: rank-to-coordinate ordering differs between frameworks, so I would verify the mapping rather than assume it, and the actual benefit depends on the cluster\'s intra- and inter-node links, which I would measure rather than guess. This example configuration illustrates the accounting; it is not a tuned recommendation.',
      followUps: ['What changes if nodes have only 2 GPUs?', 'Does enabling ZeRO-1 or sequence parallelism change the world size?', 'Why does the scheduler need to know about this structure?'],
      mistakes: [
        l('global batch 乘以 world_size（得到 1024）。', 'Multiplying the global batch by world_size (getting 1024).'),
        l('把 ZeRO stage、SP 或 EP 当成 world_size 的额外因子直接相乘。', 'Multiplying ZeRO stages, SP or EP into world_size as extra factors.'),
        l('假设所有框架的 rank 编号顺序相同，或假设所有集群的 node 内互联相同。', 'Assuming every framework orders ranks the same way, or every cluster has the same intra-node interconnect.'),
      ],
    },
    {
      q: 'What is the pipeline bubble, and how does it depend on the number of stages and micro-batches?',
      explainZh: '考察对 fill / steady / drain 的机制理解、公式的适用条件（平衡的 GPipe 式调度），以及是否知道减小 bubble 的代价在内存一侧。',
      answerEn:
        'With p pipeline stages a micro-batch must pass stage 0 before stage 1 can start, so later stages idle while the pipeline fills and earlier ones idle while it drains; that idle time is the bubble. For a balanced GPipe-style schedule — all forwards then all backwards, equal per-stage times, transfer ignored — one optimizer step takes (m + p − 1)(f + b) against an ideal m(f + b), so the bubble is (p − 1)/(m + p − 1) of the total time, or (p − 1)/m relative to the ideal time; I would say which of the two ratios I am quoting. More micro-batches shrink it, but in that schedule the activations of all in-flight micro-batches are held until their backward passes, so memory grows. A 1F1B schedule interleaves forwards and backwards to hold fewer activations; its bubble is the same size, and I would not apply the GPipe timing derivation unchanged to other schedules or to unbalanced stages, where the slowest stage sets the pace and the timeline should be simulated or measured.',
      followUps: ['With p = 4 and m = 8, what are the two bubble ratios?', 'Why can the bubble not be amortised across optimizer steps?', 'What happens to the timeline if one stage is 50% slower?'],
      mistakes: [
        l('不说明比值的分母（总时间还是理想时间）。', 'Not saying which denominator the ratio uses (total or ideal time).'),
        l('把 GPipe 的公式直接套到 1F1B、interleaved 或不均衡 stage 上。', 'Pasting the GPipe formula onto 1F1B, interleaved or unbalanced stages.'),
        l('认为增加 micro-batch 数没有代价。', 'Believing that more micro-batches come for free.'),
      ],
    },
  ],

  sources: ['megatron', 'playbook', 'fsdp2', 'deepspeed-zero', 'gpipe'],
  assumptions: [
    l('核心模型是 dense、CP = 1 的设备网格：world_size = DP × TP × PP。CP 需要先明确扩展后的网格；EP、SP、ZeRO stage 不是可以不加区分地乘到 world_size 上的独立因子。', 'The core model is the dense device grid with CP = 1: world_size = DP × TP × PP. CP needs an explicitly extended grid first; EP, SP and ZeRO stages are not independent factors that can simply be multiplied into world_size.'),
    l('rank → (dp, pp, tp) 的编号顺序与“按 rank 顺序填 node”的 placement 都是本站的教学约定；真实框架与调度器各有自己的映射。', 'The rank → (dp, pp, tp) ordering and the fill-nodes-in-rank-order placement are teaching conventions of this site; real frameworks and schedulers have their own mappings.'),
    l('拓扑是虚构的二维抽象（node、node 内互联、node 间网络），只区分链路类别，不给出任何带宽或速度；不同集群的互联方式不同。', 'The topology is a fictional two-dimensional abstraction (nodes, intra-node interconnect, inter-node network) that distinguishes link classes only and gives no bandwidth or speed; clusters differ in how they are interconnected.'),
    l('示例 world_size 64 = 8 × 4 × 2 只用来解释 group 与 batch，不代表经过性能调优的推荐配置。', 'The example world_size 64 = 8 × 4 × 2 only explains groups and batches; it is not a performance-tuned recommendation.'),
    l('策略表陈述的是来源文档记录的内容与一般概念。TP 的列 / 行切分伪代码是结构示意，不是任何框架的实现；pipeline 的时间公式只适用于平衡的 GPipe 式调度。', 'The strategy table states what the cited documents record plus general concepts. The column / row split pseudocode for TP illustrates structure and is no framework\'s implementation; the pipeline timing formula applies to balanced GPipe-style schedules only.'),
  ],

  extensions: [
    {
      title: l('MoE 与 Expert Parallel（EP）', 'MoE and expert parallelism (EP)'),
      body: l(
        '本站主线是 dense decoder-only 模型：每个 token 经过每一层的全部参数。Mixture-of-Experts（MoE）模型的某些层包含多个 expert，每个 token 只被路由到其中少数几个。Megatron 的指南把 EP 描述为在 MoE 模型中把 experts 分布到不同 GPU；随之而来的通信是 **token dispatch**：把 token 的表示送到其 expert 所在的 rank，算完再送回。与 dense 主线的三点不同：① 通信量取决于路由结果，可能不均衡；② 每个 expert 实际看到的 token 数不固定；③ 设备网格的约定不同——该指南写作 Total GPUs = TP × PP × CP × EP × DP，但没有说明 EP 与 DP 的关系，其自身一个示例行也与该乘积不符，所以不要把 EP 当成可以直接相乘的因子。本站不实现 MoE 模拟器。',
        'This site\'s main line is the dense decoder-only model, where every token passes through all parameters of every layer. In a Mixture-of-Experts (MoE) model some layers contain several experts and each token is routed to only a few of them. Megatron\'s guide describes EP as distributing the experts of an MoE model across GPUs; the communication that comes with it is **token dispatch**: token representations are sent to the rank holding their expert and returned afterwards. Three differences from the dense main line: (1) traffic depends on routing and can be unbalanced; (2) the number of tokens each expert actually sees is not fixed; (3) the device-grid convention differs — the guide writes Total GPUs = TP × PP × CP × EP × DP but does not explain how EP relates to DP, and one of its own example rows does not satisfy the product, so EP should not be treated as a factor to multiply in directly. This site does not implement an MoE simulator.',
      ),
    },
    {
      title: l('推理中的并行', 'Parallelism in inference'),
      body: l(
        '推理只有 forward、没有梯度和 optimizer state，所以 DP 的梯度同步和 ZeRO 式的状态分片都不存在；多个副本就是互不通信的独立服务实例。把一个大模型拆到多卡上做推理时，仍然会用到“层内拆分”和“按层分段”的思想，但没有 backward，也就没有 pipeline 训练中保留 activations 等待 backward 的问题。',
        'Inference has only a forward pass, no gradients and no optimizer state, so neither DP gradient synchronisation nor ZeRO-style state sharding exists; replicas are independent service instances that do not talk to each other. Serving one large model across several devices still uses the ideas of splitting inside layers and splitting by depth, but without backward there is no need to keep activations waiting for a backward pass as in pipeline training.',
      ),
    },
  ],
};
