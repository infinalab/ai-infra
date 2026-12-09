import type { L } from '@/app/i18n';
import { l } from '@/app/i18n';

/**
 * Source register. `checkedAt` is set only for pages that were actually fetched and read on that date;
 * `supports` lists the statements found on the page, and `notFound` what was looked for and not found,
 * so that the site does not attribute more to a source than it says.
 * Stable concepts and version-bound API details are kept apart in `version`.
 */
export interface Source {
  id: string;
  title: string;
  url: string;
  kind: 'docs' | 'paper' | 'project';
  /** Version or date shown on the page when it was read. */
  version: string;
  checkedAt: string;
  supports: L[];
  notFound?: L[];
}

const D = '2026-12-08';

export const SOURCES: Source[] = [
  {
    id: 'datatrove',
    title: 'Hugging Face Datatrove (README)',
    url: 'https://github.com/huggingface/datatrove',
    kind: 'project',
    version: 'repository README, no release number shown',
    checkedAt: D,
    supports: [
      l('流水线由 block 列表组成：readers、writers、extractors、filters、stats、tokens、dedup。', 'A pipeline is a list of blocks: readers, writers, extractors, filters, stats, tokens, dedup.'),
      l('示例覆盖 MinHash 去重、句子级精确去重和 exact substring 去重。', 'Examples cover MinHash deduplication, sentence-level exact deduplication and exact-substring deduplication.'),
      l('执行器包括本地、Slurm（job array）、Ray；完成的 task 以 completions 目录中的空 marker 文件记录，重跑时跳过已完成 task，且不应改变 task 总数。', 'Executors include local, Slurm (job arrays) and Ray; a finished task is recorded by an empty marker file in a completions folder, a relaunch skips completed tasks, and the total number of tasks should not change.'),
    ],
  },
  {
    id: 'nemo-curator',
    title: 'NVIDIA NeMo Curator — Process Data for Text Curation',
    url: 'https://docs.nvidia.com/nemo/curator/curate-text/process-data',
    kind: 'docs',
    version: 'v1.4.0 (26.09)',
    checkedAt: D,
    supports: [
      l('文本处理分为语言管理、内容处理与清洗、去重、质量评估与过滤等类别。', 'Text processing is grouped into language management, content processing and cleaning, deduplication, quality assessment and filtering, and more.'),
      l('精确去重用哈希识别逐字符重复；模糊去重用 MinHash 与 LSH；语义去重用 embedding 与聚类。', 'Exact dedup finds character-for-character duplicates by hashing; fuzzy dedup uses MinHash and LSH; semantic dedup uses embeddings and clustering.'),
    ],
    notFound: [l('该页未提及 PII 处理。', 'This page does not mention PII handling.')],
  },
  {
    id: 'parquet',
    title: 'Apache Parquet — Overview and File Format',
    url: 'https://parquet.apache.org/docs/file-format/',
    kind: 'docs',
    version: 'pages last modified 2026-11 / 2026-12',
    checkedAt: D,
    supports: [
      l('Parquet 是面向列的数据文件格式。', 'Parquet is a column-oriented data file format.'),
      l('文件由 row group 和其中的 column chunk 组成；文件元数据写在数据之后，记录各 column chunk 的起始位置。', 'A file consists of row groups made of column chunks; file metadata is written after the data and records where each column chunk starts.'),
    ],
  },
  {
    id: 'stateful-dataloader',
    title: 'TorchData — StatefulDataLoader',
    url: 'https://meta-pytorch.org/data/main/torchdata.stateful_dataloader.html',
    kind: 'docs',
    version: 'main (0.12.0a0)',
    checkedAt: D,
    supports: [
      l('提供 state_dict / load_state_dict 用于 epoch 中途的 checkpoint。', 'Offers state_dict / load_state_dict for mid-epoch checkpointing.'),
      l('snapshot_every_n_steps 决定 worker 向 dataloader 传回状态的频率，建议与训练 checkpoint 频率一致。', 'snapshot_every_n_steps sets how often workers send state back to the dataloader, ideally matching the training checkpoint frequency.'),
      l('默认状态是已产出的 batch 数，用来快进 sampler 或 dataset；若 sampler / dataset 自己实现 state_dict 则调用它们。', 'The default state is the number of batches yielded, used to fast-forward the sampler or dataset; if the sampler or dataset implements state_dict, those are called.'),
      l('它聚合并分发多进程 worker 的状态，但不跨 rank。', 'It aggregates and distributes state across multiprocess workers, but not across ranks.'),
    ],
    notFound: [l('未找到关于“逐位精确恢复”或已预取 batch 处理方式的表述。', 'No statement was found about exact resume or about what happens to prefetched batches.')],
  },
  {
    id: 'ddp',
    title: 'PyTorch — Distributed Data Parallel design note',
    url: 'https://docs.pytorch.org/docs/stable/notes/ddp.html',
    kind: 'docs',
    version: 'PyTorch 2.15 docs; the note says it describes the state as of v1.4',
    checkedAt: D,
    supports: [
      l('DDP 在构造时注册 autograd hook 来触发梯度同步。', 'DDP registers autograd hooks at construction time to trigger gradient synchronisation.'),
      l('参数梯度被分入 bucket；bucket 内梯度就绪后，对该 bucket 启动异步 allreduce，计算所有进程梯度的均值；bucket 大小由 bucket_cap_mb 配置。', 'Parameter gradients are grouped into buckets; when a bucket is ready an asynchronous allreduce computes the mean of the gradients across processes; bucket size is set by bucket_cap_mb.'),
      l('各进程 allreduce 顺序不一致会导致错误结果或 backward 挂起。', 'A mismatched allreduce order across processes can give wrong results or hang the backward pass.'),
    ],
  },
  {
    id: 'fsdp2',
    title: 'PyTorch — Getting Started with Fully Sharded Data Parallel (FSDP2)',
    url: 'https://docs.pytorch.org/tutorials/intermediate/FSDP_tutorial.html',
    kind: 'docs',
    version: 'tutorials v2.15.0; last updated 2025-09-02',
    checkedAt: D,
    supports: [
      l('FSDP 通过分片模型参数、梯度和 optimizer state 降低显存占用。', 'FSDP reduces GPU memory by sharding model parameters, gradients and optimizer states.'),
      l('forward / backward 之前把分片参数 all-gather 成完整参数，计算后重新分片；本地完整梯度经 reduce-scatter 变为分片梯度。', 'Before forward and backward, sharded parameters are all-gathered into unsharded parameters and resharded afterwards; local unsharded gradients are reduce-scattered into sharded gradients.'),
      l('MixedPrecisionPolicy 可以让参数以 bfloat16 参与计算、以 float32 做梯度归约；FSDP2 以 DTensor 表示分片参数，不再使用 FlatParameter。', 'A MixedPrecisionPolicy can cast parameters to bfloat16 for computation and reduce gradients in float32; FSDP2 represents sharded parameters as DTensors and no longer uses a flat parameter.'),
    ],
  },
  {
    id: 'dcp',
    title: 'PyTorch — Getting Started with Distributed Checkpoint (DCP)',
    url: 'https://docs.pytorch.org/tutorials/recipes/distributed_checkpoint_recipe.html',
    kind: 'docs',
    version: 'tutorials v2.15.0; last updated 2025-07-10',
    checkedAt: D,
    supports: [
      l('DCP 支持多个 rank 并行保存与加载，每个 checkpoint 产生多个文件，每个 rank 至少一个。', 'DCP saves and loads from multiple ranks in parallel and produces several files per checkpoint, at least one per rank.'),
      l('支持加载时在不同集群拓扑之间重新分片，可用相同或不同的 world size 加载。', 'It supports load-time resharding across cluster topologies; loading may use the same or a different world size.'),
    ],
    notFound: [l('该页未提及 async_save 或异步 checkpoint。', 'The page does not mention async_save or asynchronous checkpointing.')],
  },
  {
    id: 'deepspeed-zero',
    title: 'DeepSpeed — Zero Redundancy Optimizer tutorial',
    url: 'https://www.deepspeed.ai/tutorials/zero/',
    kind: 'docs',
    version: 'no version shown',
    checkedAt: D,
    supports: [
      l('Stage 1 分片 optimizer states；Stage 2 另外分片用于更新权重的 16-bit 梯度；Stage 3 另外分片 16-bit 模型参数，并在 forward / backward 期间自动收集和分片。', 'Stage 1 partitions optimizer states; stage 2 also partitions the 16-bit gradients used for the update; stage 3 also partitions the 16-bit model parameters and collects and partitions them automatically during forward and backward.'),
    ],
  },
  {
    id: 'zero-paper',
    title: 'Rajbhandari et al., ZeRO: Memory Optimizations Toward Training Trillion Parameter Models (arXiv:1910.02054v3)',
    url: 'https://arxiv.org/abs/1910.02054',
    kind: 'paper',
    version: 'v3, 2020-05-13',
    checkedAt: D,
    supports: [
      l('混合精度 Adam 下模型状态占 2Ψ + 2Ψ + KΨ = 16Ψ 字节，K = 12。', 'With mixed-precision Adam, model states take 2Ψ + 2Ψ + KΨ = 16Ψ bytes with K = 12.'),
      l('三个阶段分别带来约 4 倍、8 倍和随 DP 度线性增长的显存缩减。', 'The three stages give roughly 4×, 8× and DP-degree-proportional memory reduction.'),
    ],
    notFound: [l('每设备公式（4Ψ + 12Ψ/N、2Ψ + 14Ψ/N、16Ψ/N）所在的第 5 节未能逐字核对；这些公式在 Ultra-Scale Playbook 中已逐字核对。', 'Section 5 with the per-device formulas (4Ψ + 12Ψ/N, 2Ψ + 14Ψ/N, 16Ψ/N) could not be checked verbatim; the same formulas were checked verbatim in the Ultra-Scale Playbook.')],
  },
  {
    id: 'megatron',
    title: 'NVIDIA Megatron Core — Parallelism Strategies Guide',
    url: 'https://docs.nvidia.com/megatron/parallelism-guide',
    kind: 'docs',
    version: 'Nightly',
    checkedAt: D,
    supports: [
      l('DP 复制模型并拆分 batch；TP 把单层拆到多个 GPU；PP 按深度拆层；CP 拆分长序列；EP 在 MoE 模型中分布 experts。', 'DP replicates the model and splits the batch; TP splits individual layers across GPUs; PP splits layers by depth; CP splits long sequences; EP distributes experts in MoE models.'),
      l('Sequence Parallelism 在 LayerNorm 和 Dropout 中沿序列维度分片以减少激活显存，建议与 TP 一起启用。', 'Sequence parallelism shards the sequence dimension in LayerNorm and Dropout to cut activation memory and is recommended whenever TP is used.'),
      l('该文档写作 Total GPUs = TP × PP × CP × EP × DP；这是 Megatron 自己的设备网格约定。', 'The guide writes Total GPUs = TP × PP × CP × EP × DP; that is Megatron\'s own device-grid convention.'),
      l('分布式优化器与 ZeRO-1/2/3 式的分片以单独的选项提供。', 'A distributed optimizer and ZeRO-1/2/3-style sharding are offered as separate options.'),
    ],
    notFound: [l('未找到 EP 与 DP 关系的文字说明；该页自己的一个示例行与上述乘积公式并不相符，因此本站不把 EP 当作可以无条件相乘的因子。', 'No statement was found on how EP relates to DP; one example row on the page does not satisfy the product formula, so this site does not treat EP as a factor that can always be multiplied in.')],
  },
  {
    id: 'nccl',
    title: 'NVIDIA NCCL — Collective Operations',
    url: 'https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/usage/collectives.html',
    kind: 'docs',
    version: 'NCCL 2.32.3',
    checkedAt: D,
    supports: [
      l('AllReduce：每个 rank 提供 N 个值的数组，所有 rank 得到相同的 N 个归约结果（例如 sum、min、max）。', 'AllReduce: each rank provides an array of N values and all ranks receive identical reduced results of N values (for example sum, min, max).'),
      l('AllGather：从 k 个 rank 各收集 N 个值，得到大小 k·N、按 rank 序排列的输出。', 'AllGather: gathers N values from each of k ranks into an output of size k·N ordered by rank index.'),
      l('ReduceScatter：归约结果按等大小块分散到各 rank，每个 rank 按其 rank 序得到一块。', 'ReduceScatter: the reduced result is scattered in equal blocks, each rank receiving the block given by its rank index.'),
    ],
    notFound: [l('该页没有说明使用 ring 还是 tree 算法；算法选择属于库的内部决策与环境变量配置。', 'The page does not say whether a ring or a tree algorithm is used; algorithm choice is an internal decision and an environment setting of the library.')],
  },
  {
    id: 'playbook',
    title: 'Hugging Face / Nanotron — The Ultra-Scale Playbook: Training LLMs on GPU Clusters',
    url: 'https://huggingface.co/spaces/nanotron/ultrascale-playbook',
    kind: 'project',
    version: 'no version shown',
    checkedAt: D,
    supports: [
      l('混合精度 Adam：半精度参数 2Ψ、半精度梯度 2Ψ、FP32 参数与 optimizer states 共 12Ψ。', 'Mixed-precision Adam: half-precision parameters 2Ψ, half-precision gradients 2Ψ, FP32 parameters and optimizer states 12Ψ in total.'),
      l('ZeRO-1：2Ψ + 2Ψ + kΨ/N_d；ZeRO-2：2Ψ + (2Ψ + kΨ)/N_d；ZeRO-3：(2Ψ + 2Ψ + kΨ)/N_d，Adam 时 k = 12。', 'ZeRO-1: 2Ψ + 2Ψ + kΨ/N_d; ZeRO-2: 2Ψ + (2Ψ + kΨ)/N_d; ZeRO-3: (2Ψ + 2Ψ + kΨ)/N_d, with k = 12 for Adam.'),
      l('AFAB 调度下 bubble 与理想时间之比为 (p − 1)/m；1F1B 的 bubble 大小相同；interleaved 为 (p − 1)/(v·m)。', 'For the all-forward-all-backward schedule the ratio of bubble to ideal time is (p − 1)/m; 1F1B has a bubble of the same size; interleaved stages give (p − 1)/(v·m).'),
      l('TP 分片权重、梯度、optimizer states 和激活；SP 处理 TP 未覆盖的部分（dropout、LayerNorm），与 TP 紧密耦合；CP 在整个模型上沿序列维度拆分输入，是与 SP 不同的方法。', 'TP shards weights, gradients, optimizer states and activations; SP handles the parts TP does not (dropout, LayerNorm) and is tightly coupled to TP; CP splits the input along the sequence dimension across the whole model and is a different method from SP.'),
    ],
  },
  {
    id: 'kueue',
    title: 'Kueue — Admission and Topology-Aware Scheduling',
    url: 'https://kueue.sigs.k8s.io/docs/concepts/topology_aware_scheduling/',
    kind: 'docs',
    version: 'main (selector shows v0.21); TAS beta since v0.14',
    checkedAt: D,
    supports: [
      l('Admission 决定一个 Job 何时可以开始；Workload 先进入 LocalQueue，它指向管理可用资源的 ClusterQueue。', 'Admission determines when a Job should start; a Workload first enters a LocalQueue, which points to a ClusterQueue that manages the available resources.'),
      l('podset-required-topology 要求所有 pod 调度到同一拓扑域内；podset-preferred-topology 只是偏好，放不下时可分布到多个拓扑域。', 'podset-required-topology requires all pods to be scheduled within one topology domain; podset-preferred-topology is a preference, and a workload that does not fit is admitted across several domains.'),
    ],
    notFound: [l('未找到 required 拓扑在初次准入时无法满足会怎样的表述；本站模拟中的“继续排队”是教学策略。', 'No statement was found on what happens at first admission when a required topology cannot be met; "keeps waiting" in this site\'s simulation is a teaching policy.')],
  },
  {
    id: 'ray-train',
    title: 'Ray Train overview',
    url: 'https://docs.ray.io/en/latest/train/overview.html',
    kind: 'docs',
    version: 'latest; Ray Train V2 is the default starting in Ray 2.51',
    checkedAt: D,
    supports: [
      l('四个概念：training function（训练逻辑）、worker（运行训练函数的进程）、scaling configuration（worker 数量与计算资源）、trainer（把三者组合成分布式训练作业）。', 'Four concepts: training function (the training logic), worker (a process that runs it), scaling configuration (number of workers and compute resources), and trainer (ties them into a distributed training job).'),
    ],
  },
  {
    id: 'gpipe',
    title: 'Huang et al., GPipe (arXiv:1811.06965v5)',
    url: 'https://arxiv.org/abs/1811.06965',
    kind: 'paper',
    version: 'v5, 2019-07-25',
    checkedAt: D,
    supports: [
      l('划分带来的空闲时间称为 bubble；bubble time 为 O((K − 1)/(M + K − 1))，K 为分区数，M 为 micro-batch 数；M ≥ 4K 时开销可忽略。', 'Idle time introduced by partitioning is the bubble; bubble time is O((K − 1)/(M + K − 1)) for K partitions and M micro-batches, and is negligible when M ≥ 4K.'),
    ],
  },
  {
    id: 'scaling-laws',
    title: 'Kaplan et al., Scaling Laws for Neural Language Models (arXiv:2001.08361)',
    url: 'https://arxiv.org/abs/2001.08361',
    kind: 'paper',
    version: 'v1, 2020-01-23',
    checkedAt: D,
    supports: [
      l('训练计算量估计 C ≈ 6NBS（N 为非 embedding 参数量，B 为 batch 大小，S 为步数）；forward 约 2N（另有被忽略的上下文项），backward 约为 forward 的两倍。', 'Training compute is estimated as C ≈ 6NBS (N non-embedding parameters, B batch size, S steps); a forward pass is about 2N (plus a context term that is dropped) and the backward pass about twice the forward pass.'),
    ],
  },
  {
    id: 'palm',
    title: 'Chowdhery et al., PaLM: Scaling Language Modeling with Pathways (arXiv:2204.02311v5)',
    url: 'https://arxiv.org/abs/2204.02311',
    kind: 'paper',
    version: 'v5, 2022-10-05',
    checkedAt: D,
    supports: [
      l('Model FLOPs utilization 是观测吞吐与理论最大吞吐之比；hardware FLOPs utilization 是设备上观测到的 FLOPs 与其理论峰值之比；rematerialization 用计算换内存。', 'Model FLOPs utilization is observed throughput relative to the theoretical maximum throughput; hardware FLOPs utilization is the ratio of FLOPs observed on a device to its theoretical peak; rematerialization trades compute for memory.'),
    ],
    notFound: [l('附录中的正式 MFU 公式未逐字核对。', 'The formal MFU formula in the appendix was not checked verbatim.')],
  },
];

export const sourceById = (id: string) => SOURCES.find((s) => s.id === id);
