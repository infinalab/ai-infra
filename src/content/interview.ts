import { l, type L } from '@/app/i18n';
import type { InterviewItem } from './types';

/** Ten cross-cutting questions. Chapter pages add more specific ones. */
export const CORE_INTERVIEW: (InterviewItem & { chapters: string[] })[] = [
  {
    chapters: ['c01', 'c02', 'c04'],
    q: 'Design a data pipeline that feeds a large pretraining job reliably.',
    explainZh: '考察你是否把“离线加工”和“训练时供给”分开设计，并且知道哪些东西必须版本化。重点不是列工具，而是说明每一层的合同：release 不可变、manifest 记录什么、loader 如何恢复。',
    answerEn: 'I would separate two systems. Offline, idempotent batch jobs turn raw sources into an immutable, versioned dataset release: extraction, normalisation, filtering, exact and near dedup, a contamination check against evaluation sets, then tokenisation and sharding. Each task writes to a temporary location and a release is published only when every shard and its checksum are present, so a retry never leaves a half release visible. The manifest is the contract: shard list and checksums, tokenizer version, schema version, the curation config and per-step drop counts. Online, the training loader reads shards with bounded prefetch, shuffles within a buffer, splits samples per data-parallel replica with a seeded sampler, and exposes its position so that a checkpoint can store it. I would size shards so that request overhead is small but a retry or a shuffle unit is not huge, and I would monitor queue depth and loader wait rather than GPU utilisation alone. What I would not promise is that this fixes model quality: it makes the data traceable and the supply steady.',
    followUps: ['How do you choose shard size?', 'What goes into the manifest, and what happens if the tokenizer changes?', 'How would you add a new data source without invalidating old runs?'],
    mistakes: [l('把 Parquet、Iceberg 和对象存储说成三选一：它们是文件格式、表格式和存储服务三个不同层。', 'Presenting Parquet, Iceberg and object storage as alternatives: they are a file format, a table format and a storage service — three different layers.'), l('只说“用 Spark 清洗”，不提 release 的不可变性与发布的原子性。', 'Saying "clean it with Spark" without mentioning immutable releases and atomic publication.')],
  },
  {
    chapters: ['c04', 'c10'],
    q: 'How would you investigate low GPU utilization?',
    explainZh: '考察诊断方法：先分解一个 step 的时间，再沿依赖向上游找，而不是直接加 worker 或加 GPU。还要知道 GPU utilization 本身是一个很粗的指标。',
    answerEn: 'First I would make sure which number is low: device utilisation, throughput in tokens per second, or MFU — they answer different questions. Then I break an optimizer step into data wait, host-to-device copy, compute, exposed communication, synchronisation wait and checkpoint pauses, per rank. If data wait dominates I look upstream: queue depth over time, fetch latency and bandwidth, CPU saturation in decode, cache hit rate. An empty queue with busy workers means production is below consumption; a bigger buffer will not fix that. If ranks wait at collectives I look for the slowest rank and its own cause before blaming the network. If compute dominates but throughput is low I check padding share and batch shape. I change one thing at a time and compare the same breakdown.',
    followUps: ['The queue is always full and utilisation is still low. What now?', 'How do you tell a slow rank from a slow network?', 'Why can utilisation be high while useful throughput is poor?'],
    mistakes: [l('把 nvidia-smi 的利用率当作效率：GPU 在做重计算或等同步时也可以显示很忙。', 'Treating device utilisation as efficiency: a GPU can look busy while recomputing or spinning at a synchronisation point.'), l('看到 GPU 空闲就加 DataLoader worker，不确认瓶颈是 CPU、带宽还是别的环节。', 'Adding DataLoader workers on seeing idle GPUs without checking whether CPU, bandwidth or something else is the limit.')],
  },
  {
    chapters: ['c04', 'c06'],
    q: 'How would you make data loading resumable across failures?',
    explainZh: '考察你是否清楚“数据位置”由哪些状态组成，以及它必须与模型状态来自同一个逻辑快照。',
    answerEn: 'The loader position is state, and it has to be captured in the same logical snapshot as the model and optimizer. Concretely: dataset release id, epoch and seed, the sampler cursor per data-parallel replica, mixture counters, the contents and RNG of any shuffle buffer, and what to do with batches that were prefetched but not consumed — either record them or discard and re-produce them deterministically. Sample ids must be stable so that I can verify the resume: the first ids after restart should equal the ids that followed the checkpointed step. With multiple ranks, per-worker state saving is not enough by itself; the ranks must agree on one step boundary. I would also state the guarantee honestly: same data position for the same world size, not bit-identical training, and not automatically preserved if the number of replicas changes.',
    followUps: ['What breaks if you restore the model but not the loader?', 'How does a shuffle buffer complicate this?', 'What changes when the job resumes with a different number of GPUs?'],
    mistakes: [l('认为保存了 batch 计数就等于保存了数据位置。', 'Assuming that a batch counter alone is the data position.'), l('把恢复描述成 exactly-once：回滚后重做的步会再次消费同样的样本，这是预期行为。', 'Describing resume as exactly-once: steps redone after rollback consume the same samples again, and that is expected.')],
  },
  {
    chapters: ['c05'],
    q: 'What is the difference between workflow orchestration and training runtime coordination?',
    explainZh: '考察分层：谁管依赖和重试，谁管资源准入和放置，谁管进程之间每一步的通信。',
    answerEn: 'They work at different time scales and solve different problems. Workflow orchestration orders coarse tasks — prepare data, validate, train, evaluate, publish — and handles dependencies, retries and backfills over minutes to days. Resource management decides whether and where a job runs: quota, queueing, priority, gang and topology constraints. A job controller creates the workers and restarts them. The training runtime begins after that: processes find each other, form process groups, and exchange tensors many times per second through collectives; it decides how one gradient step is computed. An orchestrator never sees a gradient, and the runtime does not know about tomorrow\'s evaluation task. Mixing them up leads to using a DAG scheduler to fix a synchronisation problem.',
    followUps: ['Where does a job queue with quota fit?', 'Which layer should own checkpoint-and-resume?', 'What does the orchestrator need to record for lineage?'],
    mistakes: [l('把调度器、作业控制器和分布式 runtime 说成同一个“平台”。', 'Calling the scheduler, the job controller and the distributed runtime one "platform".')],
  },
  {
    chapters: ['c07'],
    q: 'Why can a 7B model require much more memory to train than its weight file suggests?',
    explainZh: '考察你是否能把训练显存拆成几类状态，并说清楚每一项的假设。',
    answerEn: 'The weight file holds one copy of the parameters, for instance 2 bytes each in bf16: 14 GB for 7B. Training keeps more persistent state per parameter. Under one common mixed-precision setup — which is an assumption, not a law — that is 2 bytes of weights, 2 of gradients, 4 of fp32 master weights and 8 of Adam moments: 16 bytes per parameter, 112 GB, eight times the file. On top come activations saved for the backward pass, which scale with batch, sequence length, width and depth rather than with parameter count alone, plus temporary buffers, communication workspace and allocator reserve. Sharding the model state across devices reduces the persistent part per device, and recomputing activations trades compute for memory.',
    followUps: ['Which of these terms does ZeRO-3 / FSDP shrink, and which does it not?', 'What is the transient peak in a fully sharded setup?', 'Does gradient accumulation reduce memory?'],
    mistakes: [l('用“参数数 × 2 字节”估算训练显存。', 'Estimating training memory as "parameters × 2 bytes".'), l('把推理的 KV cache 算进训练显存。', 'Counting an inference KV cache in training memory.')],
  },
  {
    chapters: ['c08', 'c09'],
    q: 'How do DDP, FSDP, tensor parallelism, and pipeline parallelism differ?',
    explainZh: '考察“切什么、复制什么、通信什么、缓解哪类内存、带来什么代价”这五个问题能否各自回答。',
    answerEn: 'I compare them by what is split. Data parallelism replicates the whole model and splits the batch; replicas exchange gradients once per optimizer step. Fully sharded data parallelism still splits the batch, but each device stores only a shard of parameters, gradients and optimizer state; full parameters are gathered just before a module computes and freed afterwards, and gradients are reduce-scattered — less persistent memory for more communication. Tensor parallelism splits the operators inside a layer, so devices cooperate on the same samples and communicate inside every forward and backward; it reduces per-device weights and activations but needs fast links. Pipeline parallelism splits by depth: stages pass boundary activations forward and gradients back, and pay an idle bubble that more micro-batches amortise. TP and PP ranks do not consume independent samples, so only the data-parallel degree multiplies the global batch.',
    followUps: ['Which would you place inside a node and why?', 'How is context parallelism different from sequence parallelism?', 'What does expert parallelism add for MoE models?'],
    mistakes: [l('把 FSDP 说成 TP 的一种：前者分片的是存储的状态，后者分片的是计算本身。', 'Calling FSDP a kind of TP: one shards stored state, the other splits the computation.'), l('把 world size 直接当作样本并行度。', 'Treating world size as the number of independent sample consumers.')],
  },
  {
    chapters: ['c04', 'c09'],
    q: 'How do global batch size and gradient accumulation interact with parallelism?',
    explainZh: '考察 batch 口径：哪些并行度会乘进 global batch，哪些不会。',
    answerEn: 'In a dense model without context parallelism, global batch in sequences equals micro-batch per data-parallel replica × accumulation steps × number of DP replicas. Tensor and pipeline ranks belong to the same replica and work on the same sequences, so they do not multiply it. With DP 8, TP 4, PP 2, micro-batch 2 and accumulation 8 the world size is 64 but the global batch is 128 sequences, or 262,144 token slots at length 2,048. Accumulation trades steps of wall time for memory: the same global batch with smaller micro-batches. The number of tokens that actually contribute to the loss is smaller than the slot count and depends on padding and masks.',
    followUps: ['You double TP. What happens to the global batch?', 'How does accumulation change communication volume in DDP?', 'When is strong scaling the wrong comparison?'],
    mistakes: [l('把 TP 或 PP 乘进 global batch。', 'Multiplying TP or PP into the global batch.'), l('把 token slot 数当作有效 loss token 数。', 'Reporting token slots as loss tokens.')],
  },
  {
    chapters: ['c06'],
    q: 'What does a checkpoint need to contain for a meaningful resume?',
    explainZh: '考察“加载权重”与“恢复训练”的区别，以及一致性和完整性。',
    answerEn: 'Enough state to continue the same optimisation, taken at one step boundary: parameters, optimizer state, scheduler and global step, RNG state, and any precision-scaler state; the data side — release id, sampler, mixture and loader position; and the identity of tokenizer, code, environment and parallelism configuration. Around that, integrity: per-shard checksums and a commit marker written last, so that a half-written checkpoint is never selected. Loading weights alone gives a model that can run inference or start a new schedule, but it is not a resume. I would also say which guarantee I am giving: traceable configuration, statistical reproducibility, the same data position, or bitwise determinism — the last one is usually not on offer.',
    followUps: ['Synchronous or asynchronous saving — what does async still cost?', 'How do you pick the checkpoint to resume from?', 'How is this different from activation checkpointing?'],
    mistakes: [l('把 activation checkpointing（重计算换显存）和 training checkpoint（持久化状态）混为一谈。', 'Confusing activation checkpointing (recompute to save memory) with a training checkpoint (durable state).'), l('直接读“最新”的 checkpoint 目录而不检查完整性标记。', 'Reading the "latest" checkpoint directory without checking its completeness marker.')],
  },
  {
    chapters: ['c04'],
    q: 'How would you detect unintended duplicate consumption across workers?',
    explainZh: '考察能否把“有意的重复”（oversampling、尾部补齐、恢复重放）和“错误的重复”区分开，并给出可观测的检查。',
    answerEn: 'Give every sample a stable id and every intended draw an occurrence id, then log the ids each rank and worker consumes. In a sampling-without-replacement epoch the contract is simple: the union over data-parallel replicas is the whole epoch and the intersections are empty, except for explicitly padded tail items. So I compare distinct ids with consumed count per epoch, and check whether two ranks begin with the same ids — the signature of every rank iterating the full dataset, or of loader workers each replaying the same shard. Repeats that carry different occurrence ids are oversampling by design; repeats after a restart are replay. What remains is a bug.',
    followUps: ['Why does changing the seed not fix it?', 'How does drop_last interact with this?', 'What would you alert on in production?'],
    mistakes: [l('把所有重复都当作 bug，或者都当作“随机采样的正常现象”。', 'Treating every repeat as a bug — or every repeat as "normal randomness".')],
  },
  {
    chapters: ['c10'],
    q: 'Why might adding GPUs make scaling efficiency worse?',
    explainZh: '考察 strong / weak scaling 的区别，以及哪些成本不随 GPU 数下降。',
    answerEn: 'It depends on what is held fixed. With a fixed global batch — strong scaling — each device gets less work per step while communication, synchronisation and fixed per-step costs do not shrink, and may grow with more participants and more inter-node hops; the slowest rank sets the pace, and data supply must now feed more consumers. With a fixed per-device batch — weak scaling — throughput can grow almost linearly, but the global batch grows too, which is a different optimisation problem. Efficiency also falls when the added devices force traffic onto slower links, or when a pipeline bubble grows with more stages. So I state the scaling mode first, then show the per-step breakdown before and after.',
    followUps: ['How would you measure exposed communication time?', 'What does a pipeline bubble depend on?', 'When is lower efficiency still the right decision?'],
    mistakes: [l('不说明固定的是 global batch 还是 per-device batch，就比较加速比。', 'Comparing speed-ups without saying whether global batch or per-device batch was fixed.')],
  },
];

/** Transfer table from data engineering, with the limit of each analogy. */
export const BRIDGE: { de: L; ai: L; limit: L }[] = [
  { de: l('Spark partition / task', 'Spark partition / task'), ai: l('数据分片与并行加工', 'Data sharding and parallel processing'), limit: l('不等于 GPU 上的 model-parallel rank：rank 之间每一步都要交换张量。', 'Not the same as a model-parallel rank on GPUs: ranks exchange tensors at every step.') },
  { de: l('Airflow DAG', 'Airflow DAG'), ai: l('数据 / 训练 / 评测工作流', 'Data, training and evaluation workflows'), limit: l('不负责每一步的梯度同步；那是分布式 runtime 的事。', 'Does not perform per-step gradient synchronisation; that belongs to the distributed runtime.') },
  { de: l('数据版本与 lineage', 'Data versions and lineage'), ai: l('dataset release 与 run lineage', 'Dataset release and run lineage'), limit: l('还需要 tokenizer 版本、采样与 mask 的定义，否则同一份数据可以对应不同的训练输入。', 'Also needs the tokenizer version and the definitions of sampling and masks; otherwise the same data can mean different training inputs.') },
  { de: l('数据质量监控', 'Data-quality monitoring'), ai: l('语料质量与领域分布', 'Corpus quality and domain distribution'), limit: l('吞吐和保留率不直接代表模型能力。', 'Throughput and retention rate do not directly indicate model ability.') },
  { de: l('batch retry / backfill', 'Batch retry / backfill'), ai: l('checkpoint / resume', 'Checkpoint and resume'), limit: l('优化器状态与数据位置必须来自同一个快照；重做的步会再次消费同样的样本，不是 exactly-once。', 'Optimizer state and data position must come from one snapshot; redone steps consume the same samples again — this is not exactly-once.') },
  { de: l('数据倾斜与慢任务', 'Data skew and slow tasks'), ai: l('slow rank 与同步延迟', 'Slow rank and synchronisation delay'), limit: l('集体通信会放大局部延迟：一个慢 rank 让所有 rank 等，而不是只拖慢自己的 partition。', 'Collective communication amplifies a local delay: one slow rank makes every rank wait, not just its own partition.') },
];
