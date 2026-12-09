import { l } from '@/app/i18n';
import type { Chapter } from '../types';

export const chapter: Chapter = {
  id: 'c01',
  n: 1,
  path: 'data',
  title: l('数据、存储与版本', 'Data, storage and versions'),
  question: l('什么样的数据组织方式适合持续、并行地供给训练？', 'What way of organising data can feed training continuously and in parallel?'),

  scenario: [
    l(
      'Atlas-7B 的教学语料有 16 GB 已清洗文本。数据处理作业把它写成了 4096 个小文件（每个约 3.9 MB），放在对象存储上。训练侧开了 16 条读取 stream，存储带宽上限是 800 MB/s，监控却显示有效吞吐只有约 480 MB/s。有人提议“把带宽再加一倍”。',
      'The Atlas-7B teaching corpus holds 16 GB of cleaned text. The processing job wrote it as 4096 small files (about 3.9 MB each) on an object store. Training opens 16 read streams, the storage bandwidth cap is 800 MB/s, yet monitoring shows an effective throughput of only about 480 MB/s. Someone proposes "doubling the bandwidth".',
    ),
    l(
      '第二周，另一位同事把同一份数据重写成 4 个 4 GB 的大文件。这次每条 stream 都跑满了，但 16 条 stream 里只有 4 条有活干；一次网络中断让其中一个文件从头重读。更麻烦的是，没人说得清训练用的到底是哪一次写出来的数据：目录是原地覆盖的。',
      'In week two a colleague rewrites the same data as four 4 GB files. Now every stream runs at full speed, but only 4 of the 16 streams have anything to do, and one network interruption makes a file start over from byte zero. Worse, nobody can say which write the training run actually consumed: the directory was overwritten in place.',
    ),
  ],

  predict: {
    prompt: l(
      '4096 个 3.9 MB 的文件，每个请求有 50 ms 固定延迟，16 条 stream 各 50 MB/s。把总带宽上限从 800 MB/s 提到 1600 MB/s（单 stream 上限 100 MB/s 不变），有效吞吐最可能怎样？',
      '4096 files of 3.9 MB, 50 ms fixed latency per request, 16 streams at 50 MB/s each. If the total bandwidth cap rises from 800 to 1600 MB/s (per-stream cap stays 100 MB/s), what most likely happens to effective throughput?',
    ),
    options: [
      {
        label: l('翻倍，约 970 MB/s', 'It doubles, to about 970 MB/s'),
        correct: false,
        feedback: l(
          '只有当时间都花在传输字节上时才会翻倍。这里每个 GET 先付 50 ms 延迟、再传 78 ms 数据；带宽翻倍只缩短后一段。',
          'It would double only if all time went into moving bytes. Here each GET pays 50 ms of latency and then 78 ms of transfer; doubling bandwidth shortens only the second part.',
        ),
      },
      {
        label: l('有提升但远不到翻倍，约 690 MB/s', 'It improves but far from doubles, to about 690 MB/s'),
        correct: true,
        feedback: l(
          '对。每条 stream 升到 100 MB/s 后，每个文件是 50 ms 延迟 + 39 ms 传输，延迟成了大头（请求开销占比从约 39% 升到约 56%）。减少请求数比加带宽更有效：同样带宽下改成 64 个文件就有约 790 MB/s。在实验里可以验证这两个数。',
          'Right. With each stream at 100 MB/s a file costs 50 ms of latency plus 39 ms of transfer, so latency is now the larger part (request-overhead share goes from about 39% to about 56%). Fewer requests help more than more bandwidth: at the original bandwidth, 64 files already give about 790 MB/s. You can check both numbers in the experiment.',
        ),
      },
      {
        label: l('完全不变', 'No change at all'),
        correct: false,
        feedback: l(
          '传输段确实变短了（78 ms → 39 ms），所以会有提升；只是固定的请求延迟不随带宽变化。',
          'The transfer part does get shorter (78 ms → 39 ms), so there is some gain; it is the fixed request latency that does not move with bandwidth.',
        ),
      },
      {
        label: l('下降，因为请求更密集', 'It drops, because requests become denser'),
        correct: false,
        feedback: l(
          '真实存储可能因限流而出现这种情况，但本章的简化模型没有限流；在模型里它不会下降。回答系统问题时要说清楚依据的是哪个机制。',
          'A real store might do this through throttling, but this chapter\'s simplified model has no throttling and throughput does not drop in it. When answering a systems question, say which mechanism you are relying on.',
        ),
      },
    ],
  },

  panels: [
    {
      id: 'a.storage',
      task: l(
        '先把失败概率设为 0。把 F 从 2^12 降到 2^6，记下有效吞吐和请求开销占比；再降到 2^2，观察 stream 数和重试粒度。然后把失败概率调到 5%，分别在 F = 4 和 F = 4096 下换几个 seed：哪一种布局的 wall time 波动更大？',
        'Set the failure probability to 0 first. Lower F from 2^12 to 2^6 and note effective throughput and request-overhead share; then go to 2^2 and look at the stream count and the retry unit. Now set the failure probability to 5% and try a few seeds at F = 4 and at F = 4096: which layout has the less predictable wall time?',
      ),
    },
    {
      id: 'a.pipeline',
      task: l(
        '打开面板底部的 manifest。改动任意一个阈值，再改回来：`release_id`、`checksum`、`shards` 各自怎样变化？这说明 manifest 记录的不只是“有哪些文件”。',
        'Open the manifest at the bottom of the panel. Change any threshold and change it back: how do `release_id`, `checksum` and `shards` each react? It shows that a manifest records more than "which files exist".',
      ),
    },
  ],

  plain: [
    l(
      '训练是一个持续几天到几周的消费者：它需要的不是“把数据存下来”，而是“任何时刻都有很多个 reader 能同时、稳定地把数据读出来，而且读到的是同一份、说得清来历的数据”。本章的三个主题——存储层次、文件布局、版本——都是为这句话服务的。',
      'Training is a consumer that runs for days or weeks. It does not need data to be "stored"; it needs many readers to pull data out concurrently and steadily at any moment, and to pull the same, accountable data every time. The three themes of this chapter (storage tiers, file layout, versions) all serve that sentence.',
    ),
    l(
      '**存储层次各司其职。** 对象存储是容量大、便宜、按请求访问的“真相来源”，每次访问都有请求开销；分布式文件系统提供目录语义和较低的单次访问延迟，常用来放训练要反复读的数据；本地 NVMe cache 把热数据放在节点上，避免每个 epoch 都走网络；CPU memory 里是已解码、等待组 batch 的样本；GPU HBM（显存）只放当前这个 step 需要的 tensor。数据从上到下越来越近、越来越小、越来越贵。',
      '**Each storage tier has its own job.** An object store is the large, cheap, request-addressed source of truth, and every access carries request overhead. A distributed file system offers directory semantics and lower per-access latency and often holds data that training reads repeatedly. A local NVMe cache keeps hot data on the node so that each epoch does not cross the network. CPU memory holds decoded samples waiting to be batched. GPU HBM (device memory) holds only the tensors of the current step. From top to bottom data gets closer, smaller and more expensive to hold.',
    ),
    l(
      '**文件格式、表格式、存储服务是三层，不是三选一。** 文件格式决定“一个文件内部怎样编码”（例如 Parquet 是列式文件格式）；表格式决定“哪些文件在哪个快照里共同组成一张表”（例如 Iceberg 这一类）；存储服务决定“字节放在哪里、怎样被请求”（例如对象存储）。一份数据可以同时是“对象存储上的、由某种表格式管理的 Parquet 文件”。问“用 Parquet 还是用对象存储”是问错了层。',
      '**File format, table format and storage service are three layers, not three alternatives.** A file format decides how one file is encoded inside (Parquet, for instance, is a columnar file format). A table format decides which files together form a table in which snapshot (the Iceberg family, for instance). A storage service decides where bytes live and how they are requested (an object store, for instance). One dataset can be "Parquet files, managed by a table format, on an object store" all at once. Asking "Parquet or object storage?" mixes up the layers.',
    ),
    l(
      '**没有一种布局对所有预训练数据都最好。** JSONL 人能直接读、可按行追加，但要整行解析，没有索引；Parquet 适合按列读取和带统计信息的过滤，适合处理阶段的分析与清洗；tar shards 把大量小样本打成几百 MB 的包，适合顺序流式读；indexed token binaries（定长 token 数组 + 偏移索引）适合训练时按位置随机取 sequence。选择取决于读法：顺序还是随机、整行还是几列、是否需要解码。',
      '**No single layout is best for all pretraining data.** JSONL is human-readable and appendable but must be parsed row by row and has no index. Parquet suits column-wise reads and statistics-based filtering, which fits analysis and cleaning during processing. Tar shards bundle many small samples into packages of a few hundred MB for sequential streaming. Indexed token binaries (flat token arrays plus an offset index) suit random access to sequences by position during training. The choice follows the read pattern: sequential or random, whole rows or a few columns, decode needed or not.',
    ),
    l(
      '**文件切多大是一个取舍。** 文件太小，时间都花在请求和 metadata 上；文件太大，能并行的单元太少，一次失败要重读的东西太多，shuffle 的颗粒也太粗。**版本则是另一件事**：一次数据 release 一旦发布就不再改动，用 manifest 把“有哪些 shard、每个的 checksum、用哪个 schema 和 tokenizer 版本、由什么配置从什么输入算出来”写成合同。训练作业引用的是 release id，而不是一个会变的目录。',
      '**How large to cut files is a trade-off.** Too small and time goes into requests and metadata; too large and there are too few units to parallelise, too much to re-read after one failure, and too coarse a grain for shuffling. **Versions are a separate matter**: once a data release is published it never changes, and a manifest writes down as a contract which shards exist, the checksum of each, which schema and tokenizer versions apply, and what configuration produced it from what input. A training job refers to a release id, not to a directory that can change.',
    ),
  ],

  deep: [
    {
      title: l('六个容易混用的词：partition、file、shard、sample、sequence、batch', 'Six words that get mixed up: partition, file, shard, sample, sequence, batch'),
      blocks: [
        {
          t: 'table',
          head: [l('词', 'Term'), l('它是什么', 'What it is'), l('谁决定它', 'Who decides it'), l('常见误用', 'Common misuse')],
          rows: [
            [l('partition', 'partition'), l('按某个键（日期、来源、语言）对数据做的逻辑划分', 'A logical split of data by a key (date, source, language)'), l('数据建模', 'Data modelling'), l('当成并行度的单位', 'Treated as the unit of parallelism')],
            [l('file', 'file'), l('存储上的一个对象 / 一个可独立请求的字节序列', 'One object in storage: an independently requestable byte sequence'), l('写入作业', 'The writing job'), l('以为一个 file 就是一个 partition', 'Assumed to equal one partition')],
            [l('shard（数据）', 'shard (data)'), l('为了并行读取和分发而切出的一份数据，通常是一个或一组 file', 'A piece of data cut for parallel reading and distribution, usually one file or a group'), l('发布 / 读取策略', 'Release and read policy'), l('与模型参数 shard 混为一谈', 'Confused with model-parameter shards')],
            [l('sample', 'sample'), l('一条逻辑记录：一篇文档及其 metadata', 'One logical record: a document and its metadata'), l('语料加工', 'Curation'), l('以为等于一条训练输入', 'Assumed to equal one training input')],
            [l('sequence', 'sequence'), l('定长的 token 数组，是模型一次前向的输入单位；一篇文档可能被切成多条，多篇也可能装进一条', 'A fixed-length token array, the unit of one forward pass; one document may yield several, and several documents may share one'), l('tokenization 与 packing（第 03 章）', 'Tokenisation and packing (chapter 03)'), l('与 sample 一一对应', 'Assumed one-to-one with samples')],
            [l('batch', 'batch'), l('一次送进一个 DP replica 的若干条 sequence', 'The sequences sent to one DP replica at once'), l('训练配置（第 04、08 章）', 'Training configuration (chapters 04, 08)'), l('不说明是 micro-batch 还是 global batch', 'Not saying micro-batch or global batch')],
          ],
        },
        {
          t: 'note',
          s: l(
            '**数据 shard ≠ 模型参数 shard。** 数据 shard 切的是样本，目的是让多个 reader、多个 DP replica 各读一份不重叠的数据。模型参数 shard（第 09 章的 ZeRO / FSDP、TP）切的是参数、梯度和 optimizer state，目的是让一张 GPU 放得下。两者的切分轴、生命周期和一致性要求完全不同；本站凡提到 shard 都会写明是哪一种。',
            '**A data shard is not a model-parameter shard.** Data shards cut samples so that many readers and many DP replicas each read a non-overlapping part. Model-parameter shards (ZeRO / FSDP and TP in chapter 09) cut parameters, gradients and optimizer state so that they fit on one GPU. Axis, lifetime and consistency requirements differ completely; whenever this site says shard it says which kind.',
          ),
        },
      ],
    },
    {
      title: l('把一次读取拆开算：请求开销、吞吐上限与文件数量（深入例子）', 'Taking one read apart: request overhead, throughput caps and file count (worked example)'),
      blocks: [
        {
          t: 'p',
          s: l(
            '下面是本站 `engine/storage.ts` 使用的简化模型。它**不是** Parquet 扫描模拟器：真实扫描还取决于压缩与解码、列裁剪、row group 统计信息、range read 等，这些无法用一个简单公式表达。这里只保留三样东西——每个请求的固定延迟、单 stream 与总带宽两个上限、以及整文件重试——因为它们足以解释“文件切多大”这个取舍。',
            'Below is the simplified model used by this site\'s `engine/storage.ts`. It is **not** a Parquet scan simulator: a real scan also depends on compression and decoding, column pruning, row-group statistics, ranged reads and more, which no simple formula captures. Only three things are kept here (a fixed latency per request, a per-stream and a total bandwidth cap, and whole-file retries) because they suffice to explain the file-size trade-off.',
          ),
        },
        {
          t: 'tex',
          tex: 'S=\\min(C,F),\\qquad r=\\min\\!\\left(r_{\\text{stream}},\\ \\frac{B}{S}\\right),\\qquad t_{\\text{file}}=\\ell+\\frac{V/F}{r}',
          where: [
            l('$V$：数据总量，MB（1 MB = 10^6 bytes）', '$V$: data volume, MB (1 MB = 10^6 bytes)'),
            l('$F$：等大文件的数量；$C$：读取并发（stream 数上限）；$S$：实际能用上的 stream 数', '$F$: number of equal files; $C$: read concurrency (maximum streams); $S$: streams actually usable'),
            l('$r_{\\text{stream}}$：单 stream 吞吐上限，MB/s；$B$：总带宽上限，MB/s；$r$：每条 stream 的固定速率，MB/s', '$r_{\\text{stream}}$: per-stream throughput cap, MB/s; $B$: total bandwidth cap, MB/s; $r$: fixed rate of each stream, MB/s'),
            l('$\\ell$：每个请求在第一个数据字节到达前的固定延迟，s；$t_{\\text{file}}$：成功读完一个文件的时间，s', '$\\ell$: fixed latency of a request before its first payload byte, s; $t_{\\text{file}}$: time to read one file successfully, s'),
          ],
        },
        {
          t: 'tex',
          tex: 'T_{\\text{wall}}\\approx \\left\\lceil\\frac{F}{K}\\right\\rceil \\ell+\\frac{F}{S}\\,t_{\\text{file}},\\qquad \\text{overhead share}=\\frac{\\lceil F/K\\rceil\\,\\ell+F\\ell}{\\lceil F/K\\rceil\\,\\ell+F\\,t_{\\text{file}}}',
          where: [
            l('$K$：一次 LIST 返回的 key 数（本模型取 1000）；第一项是列出全部文件的时间', '$K$: keys returned per LIST request (1000 in this model); the first term is the time to list all files'),
            l('$T_{\\text{wall}}$：无失败、$F$ 能被 $S$ 整除时的 wall time，s；有效吞吐 = $V / T_{\\text{wall}}$', '$T_{\\text{wall}}$: wall time without failures when $S$ divides $F$, s; effective throughput = $V / T_{\\text{wall}}$'),
            l('overhead share：请求延迟占全部 stream 忙碌时间的比例（无量纲）', 'overhead share: request latency as a fraction of all busy stream time (dimensionless)'),
          ],
        },
        {
          t: 'p',
          s: l(
            '代入场景里的数：$V$ = 16 000 MB，$C$ = 16，$\\ell$ = 0.05 s，$r_{\\text{stream}}$ = 100 MB/s，$B$ = 800 MB/s，失败概率先取 0。',
            'Plug in the scenario: $V$ = 16 000 MB, $C$ = 16, $\\ell$ = 0.05 s, $r_{\\text{stream}}$ = 100 MB/s, $B$ = 800 MB/s, failure probability 0 for now.',
          ),
        },
        {
          t: 'table',
          head: [l('F', 'F'), l('单文件', 'File size'), l('S', 'S'), l('r (MB/s)', 'r (MB/s)'), l('每文件：延迟 + 传输', 'Per file: latency + transfer'), l('Wall time', 'Wall time'), l('有效吞吐', 'Effective throughput'), l('请求开销占比', 'Overhead share')],
          rows: [
            [l('4096', '4096'), l('3.9 MB', '3.9 MB'), l('16', '16'), l('50', '50'), l('50 ms + 78 ms', '50 ms + 78 ms'), l('0.25 + 256 × 0.128 = 33.05 s', '0.25 + 256 × 0.128 = 33.05 s'), l('484 MB/s', '484 MB/s'), l('39.1%', '39.1%')],
            [l('64', '64'), l('250 MB', '250 MB'), l('16', '16'), l('50', '50'), l('50 ms + 5 s', '50 ms + 5 s'), l('0.05 + 4 × 5.05 = 20.25 s', '0.05 + 4 × 5.05 = 20.25 s'), l('790 MB/s', '790 MB/s'), l('1.0%', '1.0%')],
            [l('4', '4'), l('4 GB', '4 GB'), l('4', '4'), l('100', '100'), l('50 ms + 40 s', '50 ms + 40 s'), l('0.05 + 40.05 = 40.1 s', '0.05 + 40.05 = 40.1 s'), l('399 MB/s', '399 MB/s'), l('0.2%', '0.2%')],
          ],
        },
        {
          t: 'list',
          items: [
            l('**F = 4096**：带宽没有用满不是因为带宽不够，而是每条 stream 有 39% 的时间在等请求返回。', '**F = 4096**: bandwidth is not saturated, not for lack of bandwidth but because each stream spends 39% of its time waiting for requests.'),
            l('**F = 64**：接近上限 800 MB/s。此时单 stream 速率是 800 / 16 = 50 MB/s，瓶颈是总带宽。', '**F = 64**: close to the 800 MB/s ceiling. Each stream runs at 800 / 16 = 50 MB/s and the bottleneck is total bandwidth.'),
            l('**F = 4**：只有 4 个可并行的单元，$S$ 从 16 掉到 4，上限变成 4 × 100 = 400 MB/s。再多的 reader 也帮不上忙。', '**F = 4**: only four units can be read in parallel, $S$ falls from 16 to 4 and the ceiling becomes 4 × 100 = 400 MB/s. No number of extra readers helps.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**重试粒度。** 模型假设每次 GET 以概率 $p$ 独立失败，失败点在文件内均匀分布，失败后整文件重读。于是一次失败平均浪费半个文件，期望失败次数是 $Fp/(1-p)$，期望重读量为：',
            '**Retry granularity.** The model assumes every GET fails independently with probability $p$, at a point uniform inside the file, and the whole file is read again. One failure therefore wastes half a file on average, the expected number of failures is $Fp/(1-p)$, and the expected re-read volume is:',
          ),
        },
        {
          t: 'tex',
          tex: '\\mathbb{E}[\\text{re-read}]=\\frac{Fp}{1-p}\\cdot\\frac{V}{2F}=\\frac{p}{2(1-p)}\\,V',
          where: [
            l('$p$：单次 GET 的失败概率（无量纲）', '$p$: failure probability of one GET (dimensionless)'),
            l('结果与 $F$ 无关：$p$ = 2% 时约为 $V$ 的 1.02%，即 16 GB 中约 163 MB', 'The result does not depend on $F$: at $p$ = 2% it is about 1.02% of $V$, roughly 163 MB of 16 GB'),
          ],
        },
        {
          t: 'p',
          s: l(
            '在这个假设下，大文件并不让**平均**重读量变多，变的是**粒度和方差**：F = 4096 时一次失败平均丢 2 MB，很多次小损失加起来很稳定；F = 4 时一次失败平均丢 2 GB，是否发生全凭运气。这也是模型的边界：真实系统里长传输往往更容易中断（那会让大文件更吃亏），而 range read / 断点续传又能把重试粒度和文件大小解耦——两者本模型都没有建模。',
            'Under this assumption large files do not raise the **average** re-read volume; they change **granularity and variance**. At F = 4096 a failure loses 2 MB on average and many small losses add up predictably; at F = 4 a failure loses 2 GB on average and whether it happens is luck. This is also where the model ends: in real systems long transfers tend to break more often (which would penalise large files further), while ranged reads or resumable transfers decouple the retry unit from file size. Neither is modelled.',
          ),
        },
      ],
    },
    {
      title: l('小文件之外：解码、访问模式、索引、热点与局部性', 'Beyond small files: decoding, access patterns, indexes, hot spots and locality'),
      blocks: [
        {
          t: 'list',
          items: [
            l('**压缩与解码**：压缩减少要传的字节，却把成本转移到 reader 的 CPU 上。字节吞吐高不等于样本吞吐高；第 04 章会看到解码成为瓶颈的情形。', '**Compression and decoding**: compression cuts the bytes to move and shifts the cost to the reader\'s CPU. High byte throughput is not high sample throughput; chapter 04 shows decoding as the bottleneck.'),
            l('**顺序读取 vs 随机访问**：顺序读一个大对象只付一次请求开销，适合流式消费；随机访问每次都可能付一次请求开销，除非数据在本地 cache 或内存映射中。', '**Sequential vs random access**: reading a large object sequentially pays request overhead once and suits streaming; each random access may pay it again unless data sits in a local cache or a memory map.'),
            l('**索引**：想按“第 i 条 sequence”取数据，就需要“偏移 → 位置”的索引。Parquet 把文件元数据写在数据之后，记录各 column chunk 的起始位置，reader 先读元数据再定位；indexed token binary 则用一张定长偏移表。没有索引的 JSONL 只能从头扫。', '**Indexes**: fetching "sequence i" needs an index from position to offset. Parquet writes file metadata after the data and records where each column chunk starts, so a reader reads the metadata first and then seeks; an indexed token binary uses a flat offset table. JSONL without an index can only be scanned from the start.'),
            l('**分片大小与 shuffle**：若训练只在 shard 之间打乱、shard 内顺序读，那么 shard 越大，相邻样本越相关。常见做法是 shard 级 shuffle 再加一个有限大小的 shuffle buffer，这是随机性与 I/O 效率之间的取舍（第 04 章）。', '**Shard size and shuffling**: if training shuffles only across shards and reads sequentially within one, larger shards mean more correlated neighbours. A common pattern is shard-level shuffling plus a bounded shuffle buffer, a trade between randomness and I/O efficiency (chapter 04).'),
            l('**热点**：所有 reader 同时从同一个 shard、同一个 key 前缀开始读，会把负载集中在存储的一小部分上。给每个 reader 不同的起始 shard 可以摊开负载。', '**Hot spots**: when every reader starts on the same shard or key prefix, load concentrates on a small part of the store. Giving each reader a different starting shard spreads it.'),
            l('**数据局部性**：把会被反复读取的数据放到离 GPU 节点近的层（本地 NVMe、同机房的文件系统），用容量换延迟。cache 命中前的第一个 epoch 与之后的 epoch，吞吐特性可能完全不同。', '**Data locality**: keep repeatedly read data on a tier close to the GPU nodes (local NVMe, a file system in the same site), trading capacity for latency. The first epoch before the cache is warm can behave very differently from later ones.'),
          ],
        },
        {
          t: 'note',
          s: l(
            '关于 Parquet，本章只依赖其官方文档中的两点：它是面向列的文件格式；文件由 row group 和其中的 column chunk 组成，文件元数据写在数据之后并记录各 column chunk 的起始位置。其余关于“哪种格式更快”的说法都取决于工作负载，本站不给通用结论。',
            'About Parquet this chapter relies on only two points from its official documentation: it is a column-oriented file format; a file consists of row groups made of column chunks, with file metadata written after the data and recording where each column chunk starts. Any claim about "which format is faster" depends on the workload, and this site offers no general verdict.',
          ),
        },
      ],
    },
    {
      title: l('不可变 release 与 manifest：把数据变成可以引用的东西', 'Immutable releases and manifests: making data something you can refer to'),
      blocks: [
        {
          t: 'p',
          s: l(
            '“数据在 `/corpus/latest/` 下”不是一个可复现的陈述：目录的内容可以变。可复现的陈述是“训练使用 release `atlas-corpus-a2d693da`”，并且这个 id 背后有一份 manifest。Lab A 的 manifest 由引擎生成，默认配置下的关键字段如下。',
            '"The data is under `/corpus/latest/`" is not a reproducible statement: the contents of a directory can change. A reproducible statement is "training uses release `atlas-corpus-a2d693da`", with a manifest behind that id. The Lab A manifest is generated by the engine; with the default configuration its key fields are these.',
          ),
        },
        {
          t: 'code',
          lang: 'json',
          kind: 'illustrative',
          caption: l('本站引擎在默认配置下生成的 manifest（节选；字段经过删减，hash 为 32 位教学哈希）', 'Manifest generated by this site\'s engine for the default configuration (excerpt; fields trimmed; hashes are 32-bit teaching hashes)'),
          code: `{
  "release_id": "atlas-corpus-a2d693da",
  "immutable": true,
  "schema_version": "doc-v1",
  "doc_count": 27,
  "checksum": "5a1aaeb4",
  "by_domain": { "web": 13, "code": 7, "math": 7 },
  "curation_config": { "minWords": 5, "nearThreshold": 0.7, "seed": 7, "...": "..." },
  "transformations": ["extract:markup_removed", "normalize:nfkc_whitespace",
                      "pii:contact_redaction", "dedup:exact_then_near",
                      "contamination:eval_overlap"],
  "shards": [
    { "shard_id": "shard-0000", "doc_ids": ["doc_001", "..."], "checksum": "6b0d9aae" },
    { "shard_id": "shard-0003", "doc_ids": ["doc_036", "doc_039", "doc_040"], "checksum": "beba8cab" }
  ]
}`,
        },
        {
          t: 'list',
          items: [
            l('**shard 列表 + 每个 shard 的 checksum**：reader 可以验证自己读到的字节就是发布时的字节；少一个 shard、多一个 shard、内容被改，都能被发现。', '**Shard list plus a checksum per shard**: a reader can verify that the bytes it read are the bytes that were published; a missing shard, an extra shard or altered content is detectable.'),
            l('**schema version 与 tokenizer version**：下游按什么结构解析、token id 对应哪张词表。tokenizer 换了，旧的 token 文件就不再是同一份数据（第 03 章）。本站的文档级 manifest 记录 `schema_version`；tokenizer 版本记录在 token 级产物上。', '**Schema version and tokenizer version**: how downstream parses records and which vocabulary the token ids refer to. Change the tokenizer and old token files are no longer the same data (chapter 03). This site\'s document-level manifest records `schema_version`; the tokenizer version is recorded on token-level artefacts.'),
            l('**来源与转换记录**：输入是什么、用什么配置、经过哪些步骤、每种原因丢了多少。`release_id` 由内容 checksum 和完整配置共同导出，所以配置变了 id 一定变。', '**Provenance and transformation record**: what the input was, which configuration ran, which steps were applied and how many items each reason removed. `release_id` is derived from the content checksum and the full configuration, so a changed configuration always changes the id.'),
            l('**不可变**：修数据 = 发一个新 release，而不是改旧的。这样正在跑的训练、已有的 checkpoint、过去的评测结果，都仍然指向一份确定的数据。', '**Immutability**: fixing data means publishing a new release, not editing an old one. Running jobs, existing checkpoints and past evaluation results then still point at one definite dataset.'),
          ],
        },
        {
          t: 'note',
          s: l(
            '**Manifest 是合同，不是文件清单。** 只列几个路径，回答不了“内容有没有被改过”“用的是哪版 tokenizer”“为什么这篇文档不在里面”。能回答这些问题，下游才可以只凭一个 id 复现输入。',
            '**A manifest is a contract, not a file listing.** A few paths cannot answer "was the content altered?", "which tokenizer version?", or "why is this document absent?". Only when those questions have answers can downstream reproduce its input from an id alone.',
          ),
        },
      ],
    },
    {
      title: l('离线处理的幂等、重试、部分完成与原子发布', 'Idempotence, retries, partial completion and atomic publication in offline processing'),
      blocks: [
        {
          t: 'p',
          s: l(
            '生成一个 release 的作业通常被切成许多 task（例如每个输入 shard 一个）。集群上总会有 task 失败或被抢占，所以流程必须回答三个问题：重跑一个 task 会不会产生不同或重复的输出？怎样知道哪些 task 已经完成？读者会不会看到写了一半的版本？',
            'The job that builds a release is usually cut into many tasks (one per input shard, say). On a cluster some task always fails or is preempted, so the process has to answer three questions: does re-running a task produce different or duplicated output? How do we know which tasks are done? Can a reader ever see a half-written version?',
          ),
        },
        {
          t: 'code',
          lang: 'text',
          kind: 'pseudocode',
          caption: l('幂等 task + 完成标记 + 最后一步发布（通用模式的伪代码）', 'Idempotent tasks, completion markers and publication as the last step (pseudocode of the general pattern)'),
          code: `# task i is a pure function of (input shard i, config, code version)
for i in tasks:
    if exists(staging/release_id/_done/i):      # completed earlier -> skip
        continue
    out = process(input[i], config)             # deterministic; seeded if random
    write(staging/release_id/tmp/i.attempt_k, out)
    rename(tmp/i.attempt_k -> staging/release_id/shard-i)   # one shard, one final name
    touch(staging/release_id/_done/i)           # marker written LAST

# publish only when the set is complete
assert all(exists(_done/i) for i in tasks)
manifest = build_manifest(shards, checksums, config, schema_version)
write(releases/release_id/MANIFEST, manifest)   # readers resolve a release ONLY via the manifest`,
        },
        {
          t: 'list',
          items: [
            l('**幂等**：同一个 task 重跑多少次，最终状态都一样。前提是输出名由 task 身份决定（而不是时间戳或随机名），且处理是确定性的。', '**Idempotence**: however many times a task re-runs, the final state is the same. That requires output names derived from the task identity (not timestamps or random names) and deterministic processing.'),
            l('**完成标记**：先写数据、最后写标记。重启时跳过有标记的 task。Datatrove 的 README 描述的正是这种做法：完成的 task 以 completions 目录中的空 marker 文件记录，重跑时跳过；并且重跑时不应改变 task 总数——否则“第 i 个 task”对应的输入就变了。', '**Completion markers**: data first, marker last. A restart skips tasks that have a marker. The Datatrove README describes this pattern: a finished task is recorded by an empty marker file in a completions folder and skipped on relaunch, and the total number of tasks should not change between launches, otherwise "task i" would map to different input.'),
            l('**部分完成不可见**：读者只通过 manifest 找数据，而 manifest 在所有 shard 就绪并校验后才写入。于是“发布”是一个单点动作：要么看到完整版本，要么看不到。', '**Partial completion stays invisible**: readers find data only through the manifest, and the manifest is written after all shards exist and verify. Publication is then a single action: a reader sees the complete version or nothing.'),
            l('**失败的版本不修补**：发现问题就用新配置生成新 release id，旧的保留或标记废弃。', '**A bad version is not patched**: when a problem is found, build a new release id from a new configuration and keep or deprecate the old one.'),
          ],
        },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('很多小文件（每个几 MB）', 'Many small files (a few MB each)'),
      when: l('需要细粒度重试、细粒度 shuffle，或上游天然按小单元产出；并且读取路径的单次请求延迟很低（本地盘、已 cache）。', 'When fine-grained retries and shuffling matter or upstream naturally emits small units, and per-request latency on the read path is very low (local disk, cached).'),
      cost: l('在对象存储上请求开销占比高，LIST 与 manifest 随文件数增长；本章例子中 4096 个文件时 39% 的 stream 时间花在请求上。', 'On an object store the request-overhead share is high and LIST and manifest size grow with file count; in this chapter\'s example 39% of stream time goes into requests at 4096 files.'),
    },
    {
      option: l('少量大文件（每个几 GB 以上）', 'A few large files (several GB or more)'),
      when: l('单 reader 顺序扫描、归档、或文件内部有索引并支持 range read 时。', 'For single-reader sequential scans, archives, or when files carry an internal index and ranged reads are available.'),
      cost: l('可并行单元少（F < C 时 stream 闲置）；不支持续传时一次失败重读整个文件；shard 级 shuffle 颗粒粗。', 'Few parallel units (idle streams when F < C); without resume one failure re-reads a whole file; coarse grain for shard-level shuffling.'),
    },
    {
      option: l('中等大小的 shard（几十到几百 MB）', 'Medium shards (tens to hundreds of MB)'),
      when: l('流式训练读取的常见折中：请求开销可以忽略，shard 数量又远多于 reader 数。', 'A common compromise for streaming training reads: negligible request overhead with far more shards than readers.'),
      cost: l('“合适”的大小依赖延迟、带宽、并发与失败率；需要按自己的参数测，而不是背一个数字。', 'The "right" size depends on latency, bandwidth, concurrency and failure rate; measure with your own parameters rather than memorise a number.'),
    },
    {
      option: l('列式文件（如 Parquet）保存文档与 metadata', 'Columnar files (e.g. Parquet) for documents and metadata'),
      when: l('处理与分析阶段：只读几列、按统计信息过滤、需要 schema。', 'During processing and analysis: reading a few columns, filtering by statistics, needing a schema.'),
      cost: l('训练时逐样本随机访问并不是它的长处；通常会再物化一份面向训练的 token 级布局，于是多了一份要版本化的产物。', 'Per-sample random access during training is not its strength; a training-oriented token-level layout is usually materialised as well, which is one more artefact to version.'),
    },
    {
      option: l('不可变 release + manifest', 'Immutable release plus manifest'),
      when: l('任何结果需要被复现、比较或追责的训练。', 'Any training whose results must be reproduced, compared or accounted for.'),
      cost: l('多份 release 占存储；需要保留与清理策略，以及“谁还在引用哪个 release”的记录。', 'Several releases occupy storage; a retention policy is needed along with a record of who still refers to which release.'),
    },
  ],

  bridge: [
    {
      concept: l('小文件问题', 'The small-files problem'),
      link: l('与数据湖中的小文件问题同源：每个文件一份固定开销（请求、metadata、task 调度），文件越小，固定开销占比越高。compaction 的直觉可以直接迁移。', 'The same root as the small-files problem in data lakes: a fixed cost per file (request, metadata, task scheduling) whose share grows as files shrink. The intuition behind compaction carries over directly.'),
      boundary: l('分析引擎偏好大文件是因为可以在文件内按 row group 切分并裁剪；训练 reader 常常整文件顺序读、并需要 shard 级 shuffle，所以“越大越好”不成立，最佳点更靠中间。', 'Analytical engines prefer large files because they can split and prune by row group inside a file; training readers often read whole files sequentially and need shard-level shuffling, so "bigger is better" does not hold and the sweet spot sits nearer the middle.'),
    },
    {
      concept: l('表快照 / 分区覆盖写', 'Table snapshots / partition overwrite'),
      link: l('不可变 release + manifest 与表格式的 snapshot 是同一个想法：用一份元数据原子地指明“这一版由哪些文件组成”。', 'An immutable release with a manifest is the same idea as a table-format snapshot: one piece of metadata atomically states which files make up this version.'),
      boundary: l('表快照主要保证读写隔离与 schema 演进；训练 release 还必须冻结表之外的东西——tokenizer 版本、过滤配置、采样 seed——否则同一个快照也会产出不同的训练输入。', 'Table snapshots mainly give read/write isolation and schema evolution; a training release must also freeze things outside the table (tokenizer version, filter configuration, sampling seed), otherwise the same snapshot still yields different training input.'),
    },
    {
      concept: l('幂等 ETL task 与 _SUCCESS 标记', 'Idempotent ETL tasks and _SUCCESS markers'),
      link: l('完成标记、输出按 task 命名、最后一步发布，与批处理作业的做法一致。', 'Completion markers, outputs named by task and publication as the final step match batch-processing practice.'),
      boundary: l('ETL 重跑通常可以覆盖昨天的分区；训练数据一旦被某个 run 消费就不能再覆盖，否则该 run 的 checkpoint 与数据位置（第 06 章）就对不上了。', 'An ETL re-run can usually overwrite yesterday\'s partition; training data that a run has consumed must not be overwritten, or that run\'s checkpoints and data position (chapter 06) no longer match.'),
    },
    {
      concept: l('Partition pruning', 'Partition pruning'),
      link: l('按来源、语言、日期分区，让处理作业只读需要的部分——这在语料加工阶段同样有用。', 'Partitioning by source, language or date lets processing jobs read only what they need, which is just as useful during curation.'),
      boundary: l('训练读取几乎不做谓词过滤：它要按配比读“全部”，并且要随机。分区键在训练时更像是 mixing 的分组依据（第 03 章），而不是剪枝条件。', 'Training reads almost never filter by predicate: they read "everything" in a chosen mix and in random order. At training time a partition key acts more like a grouping for mixing (chapter 03) than a pruning condition.'),
    },
  ],

  transfer: {
    q: l(
      '同样 16 GB、16 条 stream、800 MB/s 带宽。现在数据换到一个单次请求延迟只有 1 ms 的本地 NVMe cache 上（其他参数不变），4096 个小文件还是问题吗？如果改成 64 个文件、但读取并发提高到 128 呢？',
      'Same 16 GB, 16 streams and 800 MB/s. The data now sits on a local NVMe cache with a per-request latency of only 1 ms (other parameters unchanged). Are 4096 small files still a problem? And what if there are 64 files but the read concurrency rises to 128?',
    ),
    a: l(
      '延迟 1 ms 时，每个文件是 1 ms + 78 ms，请求开销占比降到约 1.3%，小文件在这个模型里不再是吞吐问题（metadata 数量与 manifest 大小仍在）。所以“小文件不好”不是定律，而是“固定开销 / 传输时间”这个比值的结论。第二问：F = 64 时最多只有 64 条 stream 可用，每条的速率是 min(100, 800 / 64) = 12.5 MB/s，总和仍是 800 MB/s——并发超过带宽能支撑的程度后不会更快，而每个文件的读取时间从 5 s 变成 20 s，单次失败丢掉的时间更长。两问都可以在 `a.storage` 面板里验证。',
      'At 1 ms a file costs 1 ms + 78 ms and the request-overhead share falls to about 1.3%, so in this model small files stop being a throughput problem (metadata volume and manifest size remain). "Small files are bad" is therefore not a law but a statement about the ratio of fixed cost to transfer time. Second part: with F = 64 at most 64 streams are usable, each at min(100, 800 / 64) = 12.5 MB/s, still 800 MB/s in total. Concurrency beyond what bandwidth supports adds no speed, while each file now takes 20 s instead of 5 s to read, so a single failure throws away more time. Both parts can be checked in the `a.storage` panel.',
    ),
  },

  interview: [
    {
      q: 'You have a few hundred terabytes of cleaned text on object storage for pretraining. How do you decide the shard size and layout?',
      explainZh: '考察是否能把“文件大小”还原成几个可测量的量之间的取舍（请求开销、并行单元数、重试粒度、shuffle 颗粒），以及是否知道处理阶段和训练阶段的读法不同。不要背一个“最佳大小”。',
      answerEn:
        'I would start from the read pattern rather than from a number. Training readers mostly stream whole shards sequentially, many in parallel, and shuffle at shard level plus a buffer. So I want (1) per-request overhead to be a small fraction of the transfer time of one shard, which pushes shards up; (2) many more shards than concurrent readers across all data-parallel replicas, so that every reader has work and shard-level shuffling has enough units, which pushes shards down; (3) a retry unit I can afford to re-read, unless the client does ranged or resumable reads. In practice that lands in the range of tens to hundreds of megabytes per shard, but I would measure with the real latency, per-stream throughput, bandwidth cap and failure rate before fixing it. For the processing stage I may keep a columnar copy with metadata for filtering and auditing, and materialise a separate token-level, indexed layout for training. Both are published as immutable releases with a manifest carrying shard checksums, schema and tokenizer versions and the producing configuration. The trade-off is extra storage and one more artefact to version.',
      followUps: [
        'What changes if the data is read from a local NVMe cache instead of the object store?',
        'How would you detect that request overhead, not bandwidth, is the bottleneck?',
        'How does shard size interact with shuffle quality?',
      ],
      mistakes: [
        l('直接报一个数字（“用 128 MB”）而不说明依赖哪些参数。', 'Quoting a number ("use 128 MB") without saying which parameters it depends on.'),
        l('把文件格式、表格式和对象存储当成互斥选项来比较。', 'Comparing file format, table format and object storage as if they were alternatives.'),
        l('只谈吞吐，不谈重试粒度和 shuffle 颗粒。', 'Talking about throughput only, ignoring retry granularity and shuffle grain.'),
      ],
    },
    {
      q: 'What should a dataset manifest contain, and why is a list of paths not enough for reproducibility?',
      explainZh: '考察“可复现”的具体含义：内容完整性（checksum）、解释方式（schema / tokenizer version）、来历（配置与转换记录）、不可变性与原子发布。',
      answerEn:
        'A manifest is the contract between the producer of a data release and its consumers. Beyond paths it needs: an immutable release id; the list of shards with sizes or counts and a checksum each, so a reader can prove it read the published bytes and that none is missing; the schema version and, for tokenised data, the tokenizer version, because the same bytes mean something else under another vocabulary; provenance, meaning the input releases, the code and configuration that produced it and the transformation steps with counts of what each removed; and summary statistics such as counts per domain and language that downstream checks can compare against. A list of paths fails because paths are mutable and say nothing about content or interpretation: a file can be rewritten in place, a partially finished job can leave a subset, and two tokenizer versions can share a directory layout. Two process rules make the manifest trustworthy: tasks are idempotent and record completion, and the manifest is written last so that a partial release is never visible. The cost is storage for multiple releases and the discipline of publishing a new release instead of patching.',
      followUps: [
        'How do you make publication atomic on a store without atomic directory rename?',
        'Where would you record the sampling seed and the position of the data loader: in the data manifest or in the run?',
        'How do you garbage-collect old releases safely?',
      ],
      mistakes: [
        l('认为“有 checksum 就可复现”，忽略 tokenizer / schema 版本与生成配置。', 'Believing "a checksum makes it reproducible" while ignoring tokenizer / schema versions and the producing configuration.'),
        l('在原目录上修数据，而不是发布新 release。', 'Fixing data in the same directory instead of publishing a new release.'),
        l('把正在写的目录直接暴露给读者。', 'Exposing a directory that is still being written to readers.'),
      ],
    },
    {
      q: 'In a training stack, what is the difference between a data shard and a model shard?',
      explainZh: '简短但高频的概念题：同一个词在数据侧和模型侧含义不同。考察是否能说清各自切的是什么、为什么切、由谁保证一致性。',
      answerEn:
        'They cut different things for different reasons. A data shard is a piece of the dataset, typically a file or group of files, cut so that many readers can work in parallel and so that each data-parallel replica gets a disjoint part of each epoch; its contract is about coverage and overlap of samples. A model shard is a piece of model state, parameters, gradients or optimizer state, placed on one device because the whole does not fit or to save memory, as in ZeRO or FSDP style sharding or tensor parallelism; its contract is numerical: the shards together must reproduce the same update as the unsharded model. Changing the number of data shards changes I/O and shuffling, not the math of a step; changing model sharding changes memory and communication, not which samples are seen. Mixing the two leads to errors such as multiplying the batch size by a tensor-parallel degree.',
      followUps: ['Which of the two has to be recorded in a checkpoint, and how?', 'If you double the data-parallel degree, what must change in data sharding?'],
      mistakes: [
        l('说“都是为了并行”而不区分切分对象。', 'Saying "both are for parallelism" without separating what is being cut.'),
        l('认为 TP / PP 的并行度会增加独立样本数。', 'Believing that TP / PP degrees add independent samples.'),
      ],
    },
  ],

  sources: ['parquet', 'datatrove'],

  assumptions: [
    l('文件布局实验是可解释的简化模型：等大文件、固定请求延迟、静态带宽份额、独立同分布的失败与整文件重试。它不是 Parquet 扫描、对象存储或文件系统的性能模拟器。', 'The file-layout experiment is an explainable simplification: equal files, a fixed request latency, static bandwidth shares, independent identical failures and whole-file retries. It is not a performance simulator of Parquet scans, object stores or file systems.'),
    l('本章所有吞吐与时间数字都是该模型在所列参数下的输出，不是任何真实存储或硬件的 benchmark。', 'Every throughput and time figure in this chapter is that model\'s output for the listed parameters, not a benchmark of any real storage or hardware.'),
    l('存储层次的描述是通用概念；各层的实际延迟、带宽与成本因系统而异，本章不给具体产品的数值。表格式（如 Iceberg）仅作为“层”的例子提及，未展开其机制。', 'The description of storage tiers is conceptual; real latency, bandwidth and cost of each tier vary by system, and no product figures are given. Table formats (such as Iceberg) are mentioned only as an example of a layer; their mechanisms are not covered.'),
    l('Manifest 中的 hash 是 32 位 FNV-1a 教学哈希；真实系统应使用强校验和。', 'Hashes in the manifest are 32-bit FNV-1a teaching hashes; a real system should use a strong checksum.'),
    l('幂等与原子发布以伪代码呈现通用模式，没有在任何集群上执行。', 'Idempotence and atomic publication are shown as pseudocode of a general pattern; nothing was executed on a cluster.'),
  ],

  extensions: [
    {
      title: l('多模态数据', 'Multimodal data'),
      body: l(
        '图像、音频、视频样本的体积比文本大几个数量级，解码成本也高得多。与本章的文本主线相比：打包成 tar shards 之类的顺序格式更常见，“字节吞吐”与“样本吞吐”的差距更大，CPU 解码更容易成为瓶颈。本站的实验只覆盖文本。',
        'Image, audio and video samples are orders of magnitude larger than text and far costlier to decode. Compared with the text main line of this chapter, sequential bundles such as tar shards are more common, the gap between byte throughput and sample throughput is wider, and CPU decoding becomes the bottleneck more easily. The experiments here cover text only.',
      ),
    },
    {
      title: l('SFT 与 RL 数据', 'SFT and RL data'),
      body: l(
        'Supervised fine-tuning 的数据集通常小得多（可以整个放进内存），布局不是主要矛盾，版本与来源记录反而更关键：每条样本的标注来源、模板版本都会影响结果。RL 的数据是训练过程中在线产生的 trajectory，没有“预先发布的不可变 release”，需要另一套记录方式。两者都不同于本章的 dense decoder-only 预训练主线。',
        'Supervised fine-tuning datasets are usually far smaller (often fitting in memory), so layout is not the main issue while versioning and provenance matter even more: annotation source and template version of every sample affect results. RL data are trajectories produced online during training; there is no pre-published immutable release, and a different way of recording is needed. Both differ from the dense decoder-only pretraining main line of this chapter.',
      ),
    },
  ],
};
