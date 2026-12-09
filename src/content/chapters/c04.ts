import { l } from '@/app/i18n';
import type { Chapter } from '../types';

export const chapter: Chapter = {
  id: 'c04',
  n: 4,
  path: 'pretrain',
  title: l('训练时的数据供给：Runtime DataLoader', 'Feeding the run: the runtime DataLoader'),
  question: l('GPU 在等数据时，它到底在等远端读取、CPU 解码，还是别的什么？每个 DP replica 又该读到哪些样本？', 'When a GPU waits for data, is it waiting for remote reads, CPU decode, or something else? And which samples should each DP replica read?'),
  scenario: [
    l(
      '一个预训练作业的单步计算需要 100 ms，理论上每个 DP replica 每秒 10 步。实际只有 7 步左右，GPU 利用率曲线呈锯齿状。有人提议把 loader workers 从 3 加到 16，有人提议把 prefetch 队列调大十倍，还有人怀疑是网络上的梯度同步变慢了。',
      'A pretraining job needs 100 ms of compute per step, so each DP replica should run 10 steps per second. It runs about 7, and GPU utilisation is a sawtooth. One person proposes raising loader workers from 3 to 16, another a ten-times larger prefetch queue, a third suspects gradient synchronisation over the network.',
    ),
    l(
      '同一周，另一个作业的 epoch 花了预期四倍的 step 才结束，训练 loss 比历史 run 更平滑，却没有人收到任何报错。',
      'The same week another job needs four times the expected steps to finish an epoch, its training loss is smoother than in earlier runs, and nobody receives an error.',
    ),
    l(
      '两件事都发生在“离线数据已经准备好”之后、“GPU 开始算”之前的那一段：运行时的数据供给。它既是一个吞吐问题（生产者能否跟上消费者），也是一个正确性问题（谁读哪些样本、崩溃后从哪里继续）。',
      'Both happen in the stretch after "the offline data is ready" and before "the GPU starts computing": runtime data supply. It is a throughput problem (can producers keep up with the consumer) and a correctness problem (who reads which samples, and where to continue after a crash).',
    ),
  ],
  predict: {
    prompt: l(
      '供给能力约 8.3 batches/s，GPU 需求 10 batches/s，prefetch 队列容量 4。把队列容量调到 64，其余不变，长期步速会怎样？',
      'Supply capacity is about 8.3 batches/s, GPU demand is 10 batches/s and the prefetch queue holds 4. Raise the capacity to 64 and change nothing else: what happens to the long-run step rate?',
    ),
    options: [
      {
        label: l('升到接近 10 steps/s：更大的缓冲能把 GPU 喂饱', 'It rises to nearly 10 steps/s: a larger buffer keeps the GPU fed'),
        correct: false,
        feedback: l('缓冲不生产数据。它只能把“多出来的”存起来以后用，而这里没有多出来的。', 'A buffer produces nothing. It can only store a surplus for later, and here there is no surplus.'),
      },
      {
        label: l('基本不变：生产速率低于消费速率时，队列永远填不起来', 'It barely changes: when production is slower than consumption the queue never fills'),
        correct: true,
        feedback: l('对。长期步速 = min(生产速率, 消费速率)。容量只决定能吸收多大的短时波动。', 'Yes. Long-run rate = min(production rate, consumption rate). Capacity only decides how large a short gap can be absorbed.'),
      },
      {
        label: l('下降：更大的队列占用更多内存，拖慢 workers', 'It drops: a larger queue uses more memory and slows the workers'),
        correct: false,
        feedback: l('队列从未被填满，多出的容量既没被使用也没占内存。真正占内存的是 workers 与已经排队的 batch。', 'The queue never fills, so the extra capacity is neither used nor occupied. What costs memory are workers and batches that are actually queued.'),
      },
      {
        label: l('先升后降：启动时填满，随后被取空', 'It rises then falls: full at start-up, then drained'),
        correct: false,
        feedback: l('训练一开始 GPU 就在消费，队列没有“先填满”的机会——除非你特意让 loader 提前启动。即便如此，也只是把饥饿推迟了 容量 ÷ (需求 − 供给) 这么久。', 'The GPU consumes from the first moment, so the queue has no chance to fill first — unless the loader is deliberately started early. Even then starvation is only postponed by capacity ÷ (demand − supply).'),
      },
    ],
  },
  panels: [
    {
      id: 'c.feed',
      task: l(
        '默认配置是 fetch-bound。先点一段 GPU 等待，读 Inspector 里的三个倍数；然后只调 workers（3 → 6 → 16），记录步速在哪里停止上升、“供给上限”卡在哪种资源；再把 workers 调回 3，只把队列容量从 4 调到 64，对比。最后把 cores 调到 2、解码时间调到 300 ms，看等待原因如何变成 decode-bound。',
        'The default is fetch-bound. Click a GPU wait and read the three factors in the Inspector; then change only the workers (3 → 6 → 16) and note where the rate stops rising and which resource the "supply bound" names; set workers back to 3 and change only the queue capacity from 4 to 64. Finally set cores to 2 and decode time to 300 ms and watch the cause become decode-bound.',
      ),
    },
    {
      id: 'c.shards',
      task: l(
        '把 n 设成不能被 dp 整除的数，依次切换 drop / pad / uneven，核对“消费次数、不同 sample、补齐、丢弃”四个数。然后把 rank 级分片切到“未分片”，再换几个 seed：哪些数变了，哪些没变？最后恢复 rank 级分片，把 worker 级切到“每个 worker 读全部”，看哪一条合同检查能发现它。',
        'Choose an n that dp does not divide and switch between drop / pad / uneven, checking the four numbers: consumptions, distinct samples, padded, dropped. Then set rank-level sharding to "unsharded" and try a few seeds: which numbers change and which do not? Finally restore rank-level sharding, set worker level to "each worker reads all" and see which contract check catches it.',
      ),
    },
    {
      id: 'c.shuffle',
      task: l(
        '把 shuffle buffer 从 1 调到一个 shard 的大小，再调到三个 shard 的大小，观察“每 8 个连续样本中的 shard 数”。然后依次选择五种恢复策略，记录各自的遗漏与重复数，并解释 count_only 为什么总数正确而内容错误。',
        'Raise the shuffle buffer from 1 to the size of one shard and then of three shards, watching "shards among 8 consecutive samples". Then go through the five resume policies, note missing and duplicated counts for each, and explain why count_only has the right total and the wrong content.',
      ),
    },
  ],
  plain: [
    l(
      '离线数据加工（前三章）是批处理：把原始文档变成干净、去重、token 化、按 shard 存放的数据集，慢一点没关系，只要结果正确且可重跑。**在线供给**则是一个有实时约束的流：每一步都必须在 GPU 算完上一步之前，把下一个 batch 放到 device 上。它不改变数据内容，只负责“按正确的顺序、分给正确的 replica、足够快地送到”。',
      'Offline data processing (the first three chapters) is batch work: turn raw documents into a clean, deduplicated, tokenised dataset stored in shards; being slow is acceptable as long as the result is correct and re-runnable. **Online supply** is a stream with a real-time constraint: at every step the next batch must be on the device before the GPU finishes the previous one. It does not change the data; it delivers it in the right order, to the right replica, fast enough.',
    ),
    l(
      '路径是：remote storage → fetch → decompress / decode → sample / shuffle → collate → host buffer → host-to-device（H2D）→ GPU。前半段由若干 **loader worker** 进程并行完成，产物放进一个**有界的 batch queue**；后半段由训练进程从队列取出、拷到 GPU、消费。队列把两边解耦：生产者快就填满队列然后被**背压**挡住，消费者快就把队列取空然后空等。',
      'The path is: remote storage → fetch → decompress / decode → sample / shuffle → collate → host buffer → host-to-device (H2D) → GPU. The first half runs in parallel in several **loader worker** processes that put their output into a **bounded batch queue**; in the second half the training process takes a batch from the queue, copies it to the GPU and consumes it. The queue decouples the two sides: fast producers fill it and are stopped by **back-pressure**; a fast consumer drains it and then idles.',
    ),
    l(
      '所以“GPU 在等数据”只是现象。看队列就能分出方向：**队列常空**说明生产侧慢，接着再问慢在远端请求、带宽还是 CPU 解码；**队列常满**说明 loader 已经跑在前面，慢的是下游的计算、通信或同步点——这时把根因标成 DataLoader 就是误诊。',
      'So "the GPU is waiting for data" is only a symptom. The queue tells the direction: a **mostly empty queue** means the producer side is slow, and the next question is whether requests, bandwidth or CPU decode is the limit; a **mostly full queue** means the loader runs ahead and the slow part is downstream — compute, communication or a sync point — in which case labelling the cause "DataLoader" is a misdiagnosis.',
    ),
    l(
      '加 workers 是最常见的反应，它只在 worker 数本身是限制时有效。Workers 多于 CPU cores 时只是分时；共享的读取带宽被占满后每个传输都变慢；存储端对并发请求有限制时请求会排队；而每个 worker 都要占 host 内存。同样要分清两种不足：**持续不足**（平均生产速率 < 消费速率）只有提高生产能力才能解决；**短时抖动**（平均够用但偶尔断档）才是缓冲能吸收的。',
      'Adding workers is the usual reaction, and it works only while the worker count itself is the limit. More workers than CPU cores merely time-share; once the shared read bandwidth is saturated every transfer slows down; when storage limits concurrent requests they queue; and every worker costs host memory. Two kinds of shortage must be told apart as well: **sustained under-supply** (mean production rate < consumption rate) is fixed only by more production capacity; **short jitter** (enough on average, occasional gaps) is what a buffer can absorb.',
    ),
    l(
      '正确性一侧有两个合同。第一，**分片**：数据按 DP replica 划分，各 replica 的样本并集是整个 epoch、交集为空；一个 replica 内部的 TP / PP / CP ranks 是在协同处理同一份输入，不是独立的样本消费者。尾部不整除时丢弃还是补齐，是必须写明的策略。第二，**可恢复**：loader 是有状态的——epoch、seed、sampler 位置、RNG、shuffle buffer 里的内容、已预取但没被消费的样本——崩溃后只恢复其中一部分，就会悄悄地漏读或重读。',
      'On the correctness side there are two contracts. First, **sharding**: data is split per DP replica, the union of the replicas\' samples is the whole epoch and the intersections are empty; TP / PP / CP ranks inside a replica work on the same input together and are not independent consumers. Whether to drop or pad an uneven tail is a policy that must be written down. Second, **resumability**: a loader has state — epoch, seed, sampler position, RNG, the contents of the shuffle buffer, samples prefetched but not consumed — and restoring only part of it after a crash silently skips or repeats samples.',
    ),
  ],
  deep: [
    {
      title: l('1. 生产者 / 消费者：速率、上限与背压', '1. Producers and consumers: rates, bounds and back-pressure'),
      blocks: [
        {
          t: 'p',
          s: l(
            '把一个 DP replica 的供给看成封闭的排队网络：$W$ 个 worker 循环地“取数 → 解码 → 交付”。长期来看，训练步速等于生产速率与 GPU 需求两者中较小的一个。',
            'Treat the supply of one DP replica as a closed queueing network: $W$ workers cycle through "fetch → decode → deliver". In the long run the step rate is the smaller of the production rate and the GPU demand.',
          ),
        },
        {
          t: 'tex',
          tex: 'r_{step} = \\min(r_{prod},\\ r_{gpu}),\\qquad r_{gpu} = \\frac{1}{t_{step} + t_{h2d}^{\\,visible}}',
          where: [
            l('$r_{step}$：长期训练步速，steps/s（每步消费一个 batch）', '$r_{step}$: long-run step rate, steps/s (one batch per step)'),
            l('$r_{prod}$：loader 的稳态生产速率，batches/s', '$r_{prod}$: steady-state production rate of the loader, batches/s'),
            l('$t_{step}$：GPU 单步计算时间，s', '$t_{step}$: GPU compute time per step, s'),
            l('$t_{h2d}^{visible}$：GPU 看得见的 H2D 时间，s。拷贝与计算串行时等于拷贝时间；与计算重叠时约为 0（前提是拷贝不比一步计算更长）', '$t_{h2d}^{visible}$: the H2D time the GPU sees, s. Equal to the copy time when copy and compute are serial; about 0 when overlapped (as long as the copy is not longer than one step)'),
          ],
        },
        {
          t: 'p',
          s: l('生产速率有四个互相独立的硬上限，谁最小谁就是瓶颈：', 'The production rate has four independent hard bounds, and the smallest one is the bottleneck:'),
        },
        {
          t: 'tex',
          tex: 'r_{prod} \\le \\min\\Big( \\frac{W}{t_{fetch}+t_{dec}},\\ \\frac{C}{t_{dec}},\\ \\frac{B}{(1-h)\\,S},\\ \\frac{K}{(1-h)\\,q\\,\\ell} \\Big),\\qquad t_{fetch} = h\\,t_{local} + (1-h)\\Big(q\\,\\ell + \\frac{S}{B}\\Big)',
          where: [
            l('$W$：loader worker 数；$C$：workers 可用的 CPU core 数', '$W$: loader workers; $C$: CPU cores available to them'),
            l('$t_{dec}$：一个 batch 在一个 core 上的解压 / 解码 / collate 时间，s', '$t_{dec}$: decompress / decode / collate time of one batch on one core, s'),
            l('$B$：读取带宽，MB/s；$S$：一个 batch 在存储上的大小，MB', '$B$: read bandwidth, MB/s; $S$: stored size of one batch, MB'),
            l('$q$：一个 batch 需要的请求数；$\\ell$：单次请求的平均延迟，s', '$q$: requests needed per batch; $\\ell$: mean latency per request, s'),
            l('$K$：存储全速服务的并发请求数；$h$：本地缓存命中率；$t_{local}$：本地读取一个 batch 的时间，s', '$K$: concurrent requests the storage serves at full speed; $h$: local cache hit rate; $t_{local}$: time to read one batch locally, s'),
          ],
        },
        {
          t: 'list',
          items: [
            l('第一项随 $W$ 线性增长，其余三项与 $W$ 无关。这就是“加 workers 先有效、后无效”的全部原因：一旦第一项超过了另外某一项，再加 worker 只会让它们在共享资源上互相拖慢，并多占内存。', 'The first term grows linearly with $W$; the other three do not depend on $W$. That is the whole reason why adding workers helps first and then stops: once the first term exceeds one of the others, extra workers only slow each other down on the shared resource and use more memory.'),
            l('小文件把 $q$ 变大。字节数 $S$ 没变，但 $q\\,\\ell$ 这一项成为 $t_{fetch}$ 的主体——带宽利用率很低，供给却不够。', 'Small files make $q$ large. The bytes $S$ are unchanged, but the $q\\,\\ell$ term comes to dominate $t_{fetch}$ — bandwidth utilisation is low and supply is still short.'),
            l('这些是上限而非预测。接近两个上限的交界处，worker 之间的排队会让实际速率更低；实验面板同时给出上限、近似估计与模拟值。', 'These are bounds, not predictions. Near the crossover of two bounds, queueing among workers makes the real rate lower; the lab panel shows the bound, an approximate estimate and the simulated value side by side.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**背压**是有界队列的另一半语义：队列满时，手里拿着成品的 worker 停下来，不再发起新的读取。它把“消费者慢”这一事实一路传回上游，防止内存被无限预取撑爆。看到 workers 大量阻塞在满队列上，不是 loader 出了问题，而是 loader 有富余。',
            '**Back-pressure** is the other half of a bounded queue: when it is full, a worker holding a finished batch stops and starts no new read. It propagates "the consumer is slow" upstream and keeps unbounded prefetch from exhausting memory. Workers blocked on a full queue do not indicate a loader problem; they indicate loader headroom.',
          ),
        },
      ],
    },
    {
      title: l('2. 走一遍：默认配置为什么是 fetch-bound', '2. Worked example: why the default configuration is fetch-bound'),
      blocks: [
        {
          t: 'p',
          s: l(
            '实验面板的默认参数（均为教学用的虚构数值）：$W=3$，$C=8$，$q=8$，$\\ell=20$ ms，$S=16$ MB，$B=200$ MB/s，$K=16$，$h=0$，$t_{dec}=120$ ms，$t_{step}=100$ ms，H2D 与计算重叠。',
            'Default parameters of the lab panel (all fictional teaching values): $W=3$, $C=8$, $q=8$, $\\ell=20$ ms, $S=16$ MB, $B=200$ MB/s, $K=16$, $h=0$, $t_{dec}=120$ ms, $t_{step}=100$ ms, H2D overlapped with compute.',
          ),
        },
        {
          t: 'table',
          head: [l('量', 'Quantity'), l('计算', 'Computation'), l('结果', 'Result')],
          rows: [
            [l('请求延迟 / batch', 'Request latency / batch'), l('8 × 20 ms', '8 × 20 ms'), l('160 ms', '160 ms')],
            [l('传输 / batch（独占带宽）', 'Transfer / batch (bandwidth to itself)'), l('16 MB ÷ 200 MB/s', '16 MB ÷ 200 MB/s'), l('80 ms', '80 ms')],
            [l('一个 worker 一个 batch', 'One worker, one batch'), l('160 + 80 + 120 ms', '160 + 80 + 120 ms'), l('360 ms', '360 ms')],
            [l('worker 上限', 'Worker bound'), l('3 ÷ 0.36 s', '3 ÷ 0.36 s'), l('8.33 batches/s', '8.33 batches/s')],
            [l('CPU 上限', 'CPU bound'), l('8 ÷ 0.12 s', '8 ÷ 0.12 s'), l('66.7 batches/s', '66.7 batches/s')],
            [l('带宽上限', 'Bandwidth bound'), l('200 ÷ 16', '200 ÷ 16'), l('12.5 batches/s', '12.5 batches/s')],
            [l('请求并发上限', 'Request-concurrency bound'), l('16 ÷ 0.16 s', '16 ÷ 0.16 s'), l('100 batches/s', '100 batches/s')],
            [l('GPU 需求', 'GPU demand'), l('1 ÷ 0.1 s', '1 ÷ 0.1 s'), l('10 batches/s', '10 batches/s')],
          ],
        },
        {
          t: 'list',
          items: [
            l('最小的上限是 worker 项 8.33 < 10：持续不足。一个 batch 的 360 ms 里有 240 ms 在取数，所以是 fetch-bound 而不是 decode-bound。', 'The smallest bound is the worker term, 8.33 < 10: sustained under-supply. Of the 360 ms per batch, 240 ms are fetching, so this is fetch-bound, not decode-bound.'),
            l('加到 $W=4$：worker 上限变成 11.1，看起来够了。但带宽上限只有 12.5，四个 worker 的传输经常重叠、平分带宽，实际传输时间超过 80 ms。面板里的模拟值因此仍低于 10——上限乐观，模拟才是这套假设下的答案。', 'With $W=4$ the worker bound becomes 11.1, which looks sufficient. But the bandwidth bound is only 12.5: the transfers of four workers often overlap and split the bandwidth, so a transfer takes more than 80 ms. The simulated value in the panel therefore stays below 10 — the bound is optimistic and the simulation is the answer under these assumptions.'),
            l('继续加 worker，生产速率向 12.5 靠拢后不再上升：限制已经换成带宽。此时该做的是减少每个 batch 的远端字节（缓存、更高压缩比）或提高带宽，而不是第 17 个 worker。', 'With still more workers the production rate approaches 12.5 and stops: the limit is now bandwidth. The thing to do is to reduce remote bytes per batch (cache, better compression) or raise bandwidth, not to add a 17th worker.'),
            l('把队列容量从 4 改成 64：八个数字一个都没变，所以长期步速也不变。', 'Change the queue capacity from 4 to 64: none of the eight numbers changes, so the long-run rate does not either.'),
          ],
        },
        {
          t: 'note',
          s: l(
            '诊断时不要从配置反推，而要看观测：每个 batch 在请求、传输、解码三个阶段的实测时间，各自除以不共享资源时的标称值。请求倍数 > 1 指向存储并发限制，传输倍数 > 1 指向带宽，解码倍数 > 1 指向 CPU；三者都 ≈ 1 而供给仍不足，才是“worker 太少”。',
            'Diagnose from observations, not from the configuration: the measured time per batch in the request, transfer and decode phases, each divided by its nominal value without sharing. A request factor > 1 points at storage concurrency, a transfer factor > 1 at bandwidth, a decode factor > 1 at CPU; only when all three are ≈ 1 and supply is still short is it "too few workers".',
          ),
        },
      ],
    },
    {
      title: l('3. 缓冲、抖动、pinned memory 与 H2D', '3. Buffers, jitter, pinned memory and H2D'),
      blocks: [
        {
          t: 'p',
          s: l(
            '缓冲（prefetch 队列）存的是时间差。设某一段时间内供给比需求少 $\\Delta r$，容量为 $Q$ 且开始时是满的，那么 GPU 在 $Q/\\Delta r$ 之后开始空等。',
            'A buffer (the prefetch queue) stores a time difference. If for a while supply is short of demand by $\\Delta r$, and a queue of capacity $Q$ starts full, the GPU starts to idle after $Q/\\Delta r$.',
          ),
        },
        {
          t: 'tex',
          tex: 't_{starve} = \\frac{Q}{r_{gpu} - r_{prod}} \\quad (r_{prod} < r_{gpu})',
          where: [
            l('$t_{starve}$：从满队列到取空所需的时间，s', '$t_{starve}$: time from a full queue to an empty one, s'),
            l('$Q$：队列容量，batches', '$Q$: queue capacity, batches'),
            l('$r_{gpu} - r_{prod}$：缺口，batches/s', '$r_{gpu} - r_{prod}$: the shortfall, batches/s'),
          ],
        },
        {
          t: 'list',
          items: [
            l('**短时抖动**：缺口只持续很短（一次请求落入延迟长尾、一次 GC、一次 shard 切换），而平均供给 ≥ 需求。只要 $Q$ 大于这段时间内的缺口总量，GPU 就完全察觉不到；间隙过后队列会重新填满。', '**Short jitter**: the shortfall lasts briefly (a request in the latency tail, a GC pause, a shard switch) while mean supply ≥ demand. If $Q$ exceeds the total shortfall of that interval the GPU notices nothing, and the queue refills afterwards.'),
            l('**持续不足**：缺口一直存在。$t_{starve}$ 是有限的，之后队列永远是空的；更大的 $Q$ 只是把这一刻往后推，而且训练开始时队列通常本来就是空的。', '**Sustained under-supply**: the shortfall never ends. $t_{starve}$ is finite and afterwards the queue is empty for good; a larger $Q$ only postpones that moment, and at the start of training the queue is usually empty anyway.'),
            l('区分两者要看**更长窗口内的平均生产能力**是否覆盖需求，而不是看某一次等待有多长。p95 step 时间远大于平均值、而平均步速接近需求，是抖动的指纹；平均步速本身就低，是持续不足。', 'To tell them apart, look at whether **mean production capacity over a longer window** covers demand, not at how long one wait was. A p95 step time far above the mean with a mean rate near demand is the fingerprint of jitter; a low mean rate is sustained under-supply.'),
            l('缓冲的代价是 host 内存（每个排队的 batch、每个 worker 正在组装的 batch），以及恢复时更多“已预取未消费”的状态。', 'A buffer costs host memory (every queued batch, every batch a worker is assembling) and more "prefetched but not consumed" state on resume.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**Host-to-device（H2D）**是最后一跳：batch 从 host 内存拷到 GPU 显存。作为一般概念，**pinned（page-locked）memory** 指不会被换出的 host 页，从这样的内存发起的拷贝可以异步进行，于是下一个 batch 的拷贝能与当前步的计算**重叠**；否则拷贝在训练循环里串行发生，每一步都多付一段 $t_{h2d}$。代价是被锁住的内存不能被系统挪作他用。对纯文本 token batch，H2D 的字节数通常很小；对图像、视频等大 batch，它才会成为可见的一项。',
            '**Host-to-device (H2D)** is the last hop: the batch is copied from host memory to GPU memory. As a general concept, **pinned (page-locked) memory** means host pages that cannot be swapped out; a copy from such memory can run asynchronously, so the copy of the next batch can **overlap** the compute of the current step. Otherwise the copy happens serially inside the training loop and every step pays an extra $t_{h2d}$. The price is that locked memory cannot be reused by the system. For plain-text token batches the H2D bytes are usually small; for large batches such as images or video it becomes a visible term.',
          ),
        },
        {
          t: 'note',
          s: l(
            '**缓存**改变的是 $h$：命中的 batch 既不付请求延迟也不占远端带宽。它只在数据会被重复读取（多 epoch、多个作业共享、重启后）且缓存已预热时有效；对只扫一遍的超大语料，第一遍永远是冷的。',
            'A **cache** changes $h$: a hit pays neither request latency nor remote bandwidth. It helps only when data is read again (several epochs, several jobs sharing it, after a restart) and the cache is warm; for a huge corpus scanned once, the first pass is always cold.',
          ),
        },
      ],
    },
    {
      title: l('4. 读取方式与 shuffle：map-style、iterable、shuffle buffer', '4. Access patterns and shuffling: map-style, iterable, shuffle buffer'),
      blocks: [
        {
          t: 'table',
          head: [l('', ''), l('Map-style（按索引取）', 'Map-style (indexed)'), l('Iterable（顺序流）', 'Iterable (stream)')],
          rows: [
            [l('接口', 'Interface'), l('给定索引 i，返回第 i 个样本；需要已知长度与随机访问', 'Given index i, return sample i; needs a known length and random access'), l('只能问“下一个”；长度可以未知', 'Only "next"; the length may be unknown')],
            [l('Shuffle', 'Shuffle'), l('对索引做全局 permutation', 'A global permutation of the indices'), l('打乱 shard 顺序 + shuffle buffer（局部）', 'Shuffled shard order + shuffle buffer (local)')],
            [l('I/O 形态', 'I/O pattern'), l('随机读：每个样本可能落在不同文件 / 不同位置', 'Random reads: every sample may be in a different file or offset'), l('顺序读整个 shard：对象存储与压缩格式最友好', 'Sequential reads of whole shards: friendliest to object stores and compressed formats')],
            [l('分片', 'Sharding'), l('sampler 把索引分给各 DP rank', 'The sampler assigns indices to DP ranks'), l('把 shard（或流中的位置）分给各 DP rank 与 worker', 'Shards (or stream positions) are assigned to DP ranks and workers')],
            [l('恢复状态', 'Resume state'), l('seed、epoch、已消费位置', 'Seed, epoch, consumed position'), l('另加 shard 游标、shuffle buffer 内容、RNG 位置', 'Plus shard cursor, shuffle-buffer contents and RNG position')],
          ],
        },
        {
          t: 'p',
          s: l(
            '**Shuffle buffer** 的算法很短：维护一个大小为 $B$ 的缓冲，每次从中均匀抽一个输出，再从流里读一个补上。',
            'The **shuffle buffer** algorithm is short: keep a buffer of size $B$, emit one element chosen uniformly, and refill from the stream.',
          ),
        },
        {
          t: 'code',
          lang: 'text',
          kind: 'pseudocode',
          code: `state: cursor = 0, buffer = [], draws = 0          # everything a resume needs
next():
    while len(buffer) < B and cursor < n:           # top up from the stream
        buffer.append(stream[cursor]); cursor += 1
    if buffer is empty: return END
    j = floor(rand(seed, epoch, draws) * len(buffer)); draws += 1
    out = buffer[j]; buffer[j] = buffer.last(); buffer.pop()
    return out`,
          caption: l('Shuffle buffer 伪代码。随机数写成 (seed, epoch, 抽取序号) 的函数，于是 RNG 状态就是一个计数器。', 'Shuffle-buffer pseudocode. The random number is written as a function of (seed, epoch, draw index), so the RNG state is a counter.'),
        },
        {
          t: 'list',
          items: [
            l('**局部性上限**：流中第 $i$ 个样本最早在第 $i-(B-1)$ 个输出位置出现，因为它必须先被读进 buffer。它可以被推迟很久，但不能提前超过 $B-1$。', '**Locality bound**: the sample at stream position $i$ can be emitted no earlier than output position $i-(B-1)$, because it must first be read into the buffer. It may be delayed for long but cannot move forward by more than $B-1$.'),
            l('因此 $B$ 小于一个 shard 时，一个 batch 里的样本大多来自同一个 shard。如果 shard 是按来源或时间写出的，batch 的领域构成会随时间漂移。', 'Hence with $B$ smaller than one shard, the samples of a batch mostly come from the same shard. If shards were written by source or by time, the domain make-up of batches drifts over time.'),
            l('常见的补救：先打乱 shard 的顺序、让多个 worker 交错读不同 shard、或在离线阶段就把数据打乱后再切 shard（把随机访问的成本挪到离线、只付一次）。', 'Common remedies: shuffle the shard order first, interleave several workers reading different shards, or shuffle the data offline before cutting shards (moving the cost of random access offline, paid once).'),
            l('全局 shuffle 没有这个问题，代价是随机读，以及需要稳定的 sample id 与索引。', 'A global shuffle does not have this issue, at the price of random reads and the need for stable sample ids and an index.'),
          ],
        },
      ],
    },
    {
      title: l('5. 分片合同：DP replica、loader worker、epoch 与尾部', '5. The sharding contract: DP replicas, loader workers, epochs and the tail'),
      blocks: [
        {
          t: 'p',
          s: l(
            '设一个 epoch 有 $n$ 个样本、$D$ 个 DP replica。无放回采样时，分给 replica $r$ 的样本集合 $S_r$ 必须满足：',
            'Let an epoch have $n$ samples and $D$ DP replicas. Without replacement, the sample sets $S_r$ given to the replicas must satisfy:',
          ),
        },
        {
          t: 'tex',
          tex: '\\bigcup_{r=0}^{D-1} S_r = \\{0,\\dots,n-1\\} \\setminus \\text{dropped},\\qquad S_r \\cap S_{r\'} = \\varnothing\\ \\ (r \\ne r\')',
          where: [
            l('$S_r$：replica $r$ 在本 epoch 消费的样本 id 集合（不含显式补齐的重复）', '$S_r$: sample ids consumed by replica $r$ this epoch (explicit padded repeats excluded)'),
            l('dropped：按 drop_last 策略显式丢弃的尾部样本', 'dropped: tail samples explicitly dropped by a drop_last policy'),
          ],
        },
        {
          t: 'list',
          items: [
            l('**常见做法**：所有 replica 用**相同的** seed 与 epoch 构造同一个 permutation $\\pi$，replica $r$ 取其中第 $r, r+D, r+2D, \\dots$ 位。两个前提缺一不可：seed 相同（否则各自的 permutation 不同，并集与交集都无法保证），并且每个 replica 确实只取自己的 stride（否则大家读同一份）。', '**A common scheme**: all replicas build one permutation $\\pi$ from the **same** seed and epoch, and replica $r$ takes positions $r, r+D, r+2D, \\dots$. Both conditions are needed: the same seed (otherwise permutations differ and neither union nor intersections are guaranteed) and each replica really taking only its stride (otherwise all read the same data).'),
            l('**Epoch**：permutation 必须随 epoch 变化（把 epoch 混入 seed）。忘记推进 epoch，每个 epoch 的顺序就完全相同。', '**Epoch**: the permutation must change with the epoch (mix the epoch into the seed). Forgetting to advance the epoch gives exactly the same order every epoch.'),
            l('**Loader worker**：同一合同在 replica 内部再应用一次——replica 的样本要在它的 $W$ 个 worker 之间再分一次。对 iterable 数据集，如果每个 worker 都从头迭代整个流，replica 内每个样本会被读 $W$ 遍，而 rank 级检查完全正常。', '**Loader workers**: the same contract applies once more inside the replica — its samples must be split again across its $W$ workers. With an iterable dataset, if every worker iterates the whole stream from the start, each sample is read $W$ times inside the replica while the rank-level check looks perfectly fine.'),
            l('**尾部**：$n \\bmod D \\ne 0$ 时有三种选择。drop：丢掉余数，各 replica 等长，每个 epoch 丢 $n \\bmod D$ 个（下个 epoch 换一批）。pad：重复 $D - (n \\bmod D)$ 个样本补齐，等长但有显式重复。uneven：不丢不补，最后一步有的 replica 没有数据，同步训练需要额外处理。三者都合法，不合法的是不说明用的是哪一种。', '**Tail**: when $n \\bmod D \\ne 0$ there are three choices. drop: discard the remainder; replicas are equal and $n \\bmod D$ samples are lost per epoch (different ones next epoch). pad: repeat $D - (n \\bmod D)$ samples; equal lengths with explicit repeats. uneven: neither; at the last step some replicas have no data and synchronous training needs special handling. All three are legitimate; what is not is leaving the choice unstated.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**分片单位是 DP replica，不是 world rank。** 一个作业的 world size 是 DP × TP × PP（× CP）个进程，但其中只有 DP 这个维度在“复制模型、拆分 batch”。同一个 replica 里的 TP ranks 各持有每一层的一部分，PP ranks 各持有一段层，CP ranks 各持有序列的一段——它们合起来才算完成一份输入的 forward / backward。如果按 world rank 去分片，每个 TP / PP rank 会拿到不同的样本，模型的各个分片就在处理不相干的输入。',
            '**The unit of sharding is the DP replica, not the world rank.** The world size of a job is DP × TP × PP (× CP) processes, but only the DP dimension "replicates the model and splits the batch". Inside one replica the TP ranks each hold part of every layer, the PP ranks each hold a range of layers and the CP ranks each hold a slice of the sequence — together they complete the forward / backward of one input. Sharding by world rank would hand every TP / PP rank different samples, so the pieces of the model would be working on unrelated inputs.',
          ),
        },
        {
          t: 'tex',
          tex: 'N_{global} = b \\cdot a \\cdot D',
          where: [
            l('$N_{global}$：每个 optimizer step 的 global batch，sequences', '$N_{global}$: global batch per optimizer step, sequences'),
            l('$b$：每个 replica 的 micro-batch，sequences；$a$：gradient accumulation 步数', '$b$: micro-batch per replica, sequences; $a$: gradient-accumulation steps'),
            l('$D$：DP replica 数。TP、PP 不出现在式子里', '$D$: number of DP replicas. TP and PP do not appear'),
          ],
        },
        {
          t: 'note',
          s: l(
            '有意的重复（oversampling 一个小领域、多 epoch）与分片错误造成的重复，在 loss 曲线上都只表现为“更平滑”。能区分它们的是标识：有意的重复每次有自己的 occurrence id；分片错误是同一个 occurrence 被多个 replica 或 worker 读到。',
            'Intended repeats (oversampling a small domain, several epochs) and repeats caused by a sharding bug both just make the loss curve "smoother". What separates them is identity: an intended repeat has its own occurrence id each time; a sharding bug is one occurrence read by several replicas or workers.',
          ),
        },
      ],
    },
    {
      title: l('6. Loader 是有状态的：恢复时要存什么', '6. A loader has state: what a resume must save'),
      blocks: [
        {
          t: 'p',
          s: l(
            '模型权重和 optimizer 恢复了，并不等于训练从同一个位置继续。要让数据流“像没断过一样”，loader 的 checkpoint 需要这些量，并且它们必须与模型状态来自**同一个逻辑时刻**（同一个 step）：',
            'Restoring model weights and the optimizer does not mean training continues from the same place. For the data stream to continue "as if nothing happened", a loader checkpoint needs the following, all taken at the **same logical instant** (the same step) as the model state:',
          ),
        },
        {
          t: 'table',
          head: [l('状态', 'State'), l('作用', 'Purpose'), l('漏掉会怎样', 'If it is missing')],
          rows: [
            [l('稳定的 sample id（与数据集版本）', 'Stable sample ids (and dataset version)'), l('让“位置”在重启后仍指向同一个样本', 'Makes a "position" refer to the same sample after a restart'), l('游标指向别的内容；一切计数都失去意义', 'The cursor points at different content; every count becomes meaningless')],
            [l('epoch 与 seed', 'Epoch and seed'), l('重建本 epoch 的 permutation / shard 顺序', 'Rebuilds this epoch\'s permutation or shard order'), l('顺序改变；按位置快进会跳到别的样本上', 'The order changes; fast-forwarding by position lands on other samples')],
            [l('sampler 位置 / 流游标', 'Sampler position / stream cursor'), l('已经从源头读到哪里', 'How far the source has been read'), l('从 epoch 开头重读：大量重复', 'Re-reading from the start of the epoch: many repeats')],
            [l('RNG 状态', 'RNG state'), l('后续随机选择与不中断时一致', 'Later random choices match the uninterrupted run'), l('覆盖仍正确，但顺序不同，run 不再可复现', 'Coverage stays right, but the order differs and the run is no longer reproducible')],
            [l('shuffle buffer 内容', 'Shuffle-buffer contents'), l('已读入但尚未输出的样本', 'Samples read but not yet emitted'), l('这 B 个样本本 epoch 不再出现', 'Those B samples never appear this epoch')],
            [l('已预取未消费的 batch', 'Prefetched, unconsumed batches'), l('已输出但训练步还没用到的样本', 'Samples emitted but not yet used by a training step'), l('队列里的样本随进程消失：静默遗漏', 'The queued samples vanish with the process: silent loss')],
            [l('每个 worker、每个 DP rank 各一份', 'One per worker and per DP rank'), l('上面每一项都是分布式的', 'Each of the above is distributed'), l('部分 rank 恢复到不同位置：replica 之间重叠或留洞', 'Some ranks resume at other positions: overlaps or holes between replicas')],
          ],
        },
        {
          t: 'list',
          items: [
            l('最后两行最容易被忽略：生产者的游标**领先于**消费者。如果 checkpoint 记录的是“shuffler 已经输出到哪里”，那么队列里的东西就被当成已消费。正确的做法是按**消费者位置**记录（或把队列内容一并存下），恢复时把预取的部分重新生产。', 'The last two rows are the easiest to miss: the producer\'s cursor is **ahead of** the consumer. If the checkpoint records "how far the shuffler has emitted", whatever is in the queue counts as consumed. The right approach is to record at the **consumer\'s position** (or save the queue contents too) and to produce the prefetched part again on resume.'),
            l('“只记已消费的样本数，重启后快进”对 map-style + 全局 permutation 是成立的（permutation 由 seed 与 epoch 决定）；对 shuffle buffer 不成立——把计数当作流位置会同时造成重复和遗漏，而总数看起来完全正确。', '"Record only the number of consumed samples and fast-forward after restart" is valid for map-style with a global permutation (the permutation is determined by seed and epoch); it is not valid for a shuffle buffer — using the count as a stream position causes repeats and losses at once while the total looks exactly right.'),
            l('精确恢复不等于 bitwise 相同的训练结果：后者还取决于算子、硬件与并行顺序的确定性。这里的合同只是“数据流的内容与顺序相同”。', 'Exact resume of the data stream is not the same as bitwise-identical training: that also depends on the determinism of operators, hardware and parallel ordering. The contract here is only "same content and order of the data stream".'),
          ],
        },
        {
          t: 'note',
          s: l(
            '工具示例（来源：stateful-dataloader）：TorchData 的 StatefulDataLoader 提供 `state_dict` / `load_state_dict` 用于 epoch 中途的 checkpoint；默认状态是已产出的 batch 数，用于快进 sampler 或 dataset，若 sampler / dataset 自己实现了 `state_dict` 则调用它们；它聚合多进程 worker 的状态，但不跨 rank。该文档没有就“逐位精确恢复”或已预取 batch 的处理方式作出表述，所以这两点需要你自己验证，不能默认成立。',
            'Tool example (source: stateful-dataloader): TorchData\'s StatefulDataLoader offers `state_dict` / `load_state_dict` for mid-epoch checkpoints; its default state is the number of batches yielded, used to fast-forward the sampler or dataset, and if the sampler or dataset implements `state_dict` those are called; it aggregates state across multiprocess workers but not across ranks. That page makes no statement about exact resume or about what happens to prefetched batches, so both points are yours to verify and must not be assumed.',
          ),
        },
      ],
    },
  ],
  tradeoffs: [
    {
      option: l('加 loader workers', 'More loader workers'),
      when: l('worker 上限是最小的那一项：请求、传输、解码三个倍数都 ≈ 1，CPU 与带宽都有余量', 'The worker bound is the smallest: request, transfer and decode factors all ≈ 1, with spare CPU and bandwidth'),
      cost: l('每个 worker 的 host 内存与启动时间；超过 cores / 带宽 / 存储并发后没有收益，还会互相争用', 'Host memory and start-up time per worker; beyond cores / bandwidth / storage concurrency no gain, only contention'),
    },
    {
      option: l('加大 prefetch 队列', 'A larger prefetch queue'),
      when: l('平均供给 ≥ 需求，但 p95 step 时间被延迟长尾拉高', 'Mean supply ≥ demand, but p95 step time is inflated by latency tails'),
      cost: l('排队 batch 占用 host（或 pinned）内存；恢复时更多已预取未消费的状态；对持续不足无效', 'Queued batches use host (or pinned) memory; more prefetched-unconsumed state on resume; useless against sustained under-supply'),
    },
    {
      option: l('更大的 shard / 合并小文件', 'Larger shards / merging small files'),
      when: l('每个 batch 的请求数多、请求延迟占主导、带宽利用率低', 'Many requests per batch, request latency dominant, low bandwidth utilisation'),
      cost: l('要回到离线阶段重写数据；shard 越大，shuffle buffer 需要越大才能跨 shard 混合，单个 shard 的重试成本也越高', 'Data must be rewritten offline; the larger the shard, the larger the shuffle buffer needed to mix across shards and the costlier a retry of one shard'),
    },
    {
      option: l('本地缓存', 'A local cache'),
      when: l('数据会被重复读取（多 epoch、重启、多个作业共享），本地盘容量与寿命允许', 'Data is read repeatedly (epochs, restarts, shared by jobs) and local disks have the capacity and endurance'),
      cost: l('第一遍是冷的；需要与数据集版本绑定的失效策略；节点更换后要重新预热', 'The first pass is cold; needs invalidation tied to the dataset version; must be re-warmed when nodes change'),
    },
    {
      option: l('全局 shuffle（map-style）对比 shuffle buffer（iterable）', 'Global shuffle (map-style) vs shuffle buffer (iterable)'),
      when: l('全局：数据能随机访问且有索引，或已在离线阶段打乱。Buffer：只能顺序读大 shard 的远端语料', 'Global: data is randomly accessible with an index, or was shuffled offline. Buffer: remote corpora that can only be read as large sequential shards'),
      cost: l('全局：随机读的 I/O 成本。Buffer：只有局部混合，且 buffer 内容成为必须保存的恢复状态', 'Global: the I/O cost of random reads. Buffer: only local mixing, and the buffer contents become resume state that must be saved'),
    },
  ],
  bridge: [
    {
      concept: l('有界队列与背压', 'Bounded queues and back-pressure'),
      link: l('与流处理里 source → operator → sink 的背压是同一个机制：下游慢，上游的缓冲被填满，读取被迫放慢。诊断方法也相同：看哪一段的缓冲是满的、哪一段是空的。', 'The same mechanism as back-pressure from source to operator to sink in stream processing: a slow downstream fills upstream buffers and forces reads to slow down. The diagnosis is the same too: look at which buffers are full and which are empty.'),
      boundary: l('流处理通常可以横向扩容消费者来消化积压。这里的消费者是 GPU 的训练步，速率由模型与硬件决定；积压没有价值，目标只是不让它空等。', 'Stream processing can usually scale consumers out to work off a backlog. Here the consumer is the GPU\'s training step, whose rate is set by model and hardware; a backlog has no value and the only goal is that the GPU never idles.'),
    },
    {
      concept: l('分区与 consumer group', 'Partitions and consumer groups'),
      link: l('把样本分给 DP replica，很像把 partition 分给 consumer group 的成员：每条记录恰好被一个成员处理，成员之间不重叠。', 'Assigning samples to DP replicas resembles assigning partitions to the members of a consumer group: each record is processed by exactly one member and members do not overlap.'),
      boundary: l('Consumer group 允许成员进度不同、随时 rebalance。同步的数据并行要求所有 replica 每一步各有一个 batch、长度相同，分配由 (seed, epoch, rank) 确定地算出，没有协调者，也不能中途 rebalance 而不破坏合同。', 'A consumer group allows members to progress at different speeds and to rebalance at any time. Synchronous data parallelism needs one batch per replica at every step and equal lengths; the assignment is computed deterministically from (seed, epoch, rank), there is no coordinator, and rebalancing mid-epoch would break the contract.'),
    },
    {
      concept: l('Offset 提交与 exactly-once', 'Offset commits and exactly-once'),
      link: l('Loader checkpoint 就是 offset 提交：必须按“已被下游确认处理”的位置提交，而不是“已被拉取”的位置；并且要与下游状态（这里是模型与 optimizer）原子地一起提交。', 'A loader checkpoint is an offset commit: commit the position that downstream has confirmed as processed, not the position fetched; and commit it atomically together with the downstream state (here the model and optimizer).'),
      boundary: l('流系统的 offset 是一个单调整数。带 shuffle buffer 的 loader 状态不是一个数：buffer 里是一组乱序的、尚未输出的样本，再加 RNG 位置，每个 worker 和 rank 各有一份。', 'A stream offset is one monotone integer. The state of a loader with a shuffle buffer is not a number: the buffer holds an unordered set of samples not yet emitted, plus an RNG position, one of each per worker and per rank.'),
    },
    {
      concept: l('小文件问题', 'The small-files problem'),
      link: l('与数据湖里的小文件问题同源：每个文件的固定开销（请求往返、元数据、打开关闭）淹没了字节吞吐，解法也是 compaction。', 'The same root as the small-files problem in data lakes: fixed per-file overhead (round trips, metadata, open/close) swamps byte throughput, and the remedy is compaction as well.'),
      boundary: l('批处理里小文件让作业变慢、变贵；这里它让一台昂贵的加速器周期性空转，而且因为训练要随机性，不能简单地“全部顺序扫描”来摊薄开销。', 'In batch processing small files make a job slower and costlier; here they leave an expensive accelerator periodically idle, and because training needs randomness the overhead cannot be amortised by simply scanning everything sequentially.'),
    },
  ],
  transfer: {
    q: l(
      '一个作业 DP = 4，每个 replica 内 TP = 2。监控显示：rank 0–5 的 batch queue 一直是满的，rank 6、7（同属 replica 3）的 queue 一直是空的；所有 8 个 rank 的 GPU 利用率都只有 70% 左右，rank 0–5 的大部分空闲时间记在“等待梯度同步”上。根因最可能在哪里？还需要哪个指标来确认？',
      'A job runs DP = 4 with TP = 2 inside each replica. Monitoring shows: the batch queues of ranks 0–5 are always full, those of ranks 6 and 7 (both in replica 3) are always empty; GPU utilisation of all 8 ranks is only about 70%, and ranks 0–5 book most of their idle time as "waiting for gradient sync". Where is the root cause most likely, and which metric would confirm it?',
    ),
    a: l(
      '最可能在 replica 3 的数据供给。Rank 0–5 的队列是满的，说明它们的 loader 有富余；它们等的是同步点，而同步点在等最慢的 replica。Replica 3 的队列是空的，说明它的 GPU 在等自己的 loader。所以依赖链是：replica 3 的读取 / 解码慢 → 它迟到同步点 → 其他 replica 在同步点等待。把根因标成“网络”或“所有 rank 的 DataLoader”都不对。要确认，需要 replica 3 上每个 batch 在请求、传输、解码三个阶段的实测时间相对标称值的倍数（判断是存储、带宽还是 CPU），以及该节点与其他节点在 CPU 占用、读取带宽、缓存命中率上的差异；同时确认 rank 6、7 的 collective 耗时本身并不比别人长，以排除它那条链路的通信问题。',
      'Most likely in the data supply of replica 3. The queues of ranks 0–5 are full, so their loaders have headroom; they wait at the sync point, and the sync point waits for the slowest replica. The queue of replica 3 is empty, so its GPUs wait for their own loader. The dependency chain is: slow read / decode on replica 3 → it arrives late at the sync point → the other replicas wait there. Labelling the cause "network" or "DataLoader on all ranks" would both be wrong. To confirm, get the measured time per batch on replica 3 in the request, transfer and decode phases relative to nominal (to tell storage, bandwidth and CPU apart) and how that node differs from the others in CPU load, read bandwidth and cache hit rate; also check that the collective itself does not take longer on ranks 6 and 7, to rule out a communication problem on that link.',
    ),
  },
  interview: [
    {
      q: 'GPU utilization on a training job is low and someone suggests increasing the number of DataLoader workers. How do you decide whether that will help?',
      explainZh: '考察能否把“GPU 空闲”这一现象分解成可检验的假设：先判断是生产侧还是消费侧，再判断生产侧卡在哪种资源，而不是凭习惯调参数。也考察是否理解 worker 数只是若干上限之一，以及它的成本。',
      answerEn:
        'First I check whether data is the cause at all, by looking at the batch queue between the loader and the training loop. If it is mostly full and workers are blocked on it, the loader already has headroom and the idle time comes from downstream — compute, communication or a sync point — so more workers cannot help. If it is mostly empty, the producer side is slow and I ask which resource limits it. Production rate is bounded by workers / (fetch + decode time), by cores / decode time, by bandwidth / bytes per batch, and by the storage concurrency limit / request time per batch. Workers only raise the first bound. So I measure, per batch, the time in requests, transfer and decode against their unshared nominal values: if all are near nominal, workers are the limit and adding them helps roughly linearly; if decode time is inflated and CPU is saturated, I need cores or cheaper decode (for instance doing tokenization offline); if transfer time is inflated, I need bandwidth, a cache or fewer bytes; if request time dominates with low bandwidth use, I need fewer round trips, meaning larger shards. I would also separate sustained under-supply from jitter: if the mean rate is fine and only p95 step time is bad, a larger prefetch buffer is the right tool, not workers. Finally, workers cost host memory and start-up time, so I would raise them stepwise and stop when throughput stops rising.',
      followUps: [
        'The queue is empty, CPU is at 30% and bandwidth at 25%. What do you look at next?',
        'How would you tell this apart from a slow gradient all-reduce if you only had per-rank step timings?',
        'Why might doubling workers make an out-of-memory kill more likely on the host?',
      ],
      mistakes: [
        l('把 GPU 利用率低直接等同于 DataLoader 慢，不看队列是空还是满。', 'Equating low GPU utilisation with a slow DataLoader without checking whether the queue is empty or full.'),
        l('认为 worker 越多越快，忽略 CPU cores、带宽、存储并发与 host 内存这些与 worker 数无关的上限。', 'Assuming more workers are always faster, ignoring the bounds that do not depend on the worker count: cores, bandwidth, storage concurrency and host memory.'),
        l('用加大 prefetch 来“修复”平均供给不足。', '"Fixing" insufficient mean supply with a larger prefetch buffer.'),
      ],
    },
    {
      q: 'In distributed training, how do you make sure every sample is seen exactly once per epoch across data-parallel workers, and what can go wrong?',
      explainZh: '考察对分片合同（并集 / 交集）的精确表述，是否知道 seed 与 epoch 在其中的作用，是否区分 DP replica 与 world rank、rank 级与 worker 级，以及尾部策略带来的显式重复或遗漏。',
      answerEn:
        'The contract for sampling without replacement is: the union of the per-replica sample sets is the whole epoch and their pairwise intersections are empty. A common way to get it is for every replica to build the same permutation from a shared seed and the epoch number, and for replica r to take positions r, r+D, r+2D and so on. That needs three things. The seed must be identical on all replicas, otherwise the strides are taken from different permutations. The epoch must be mixed into the seed and advanced, otherwise every epoch has the same order. And the split is by data-parallel replica, not by world rank: tensor- or pipeline-parallel ranks inside one replica work on the same batch and must not each take a share. The same contract then applies a second time inside each replica across loader workers; with an iterable dataset a classic bug is every worker iterating the full stream, so each sample is read W times while the rank-level check looks fine. "Exactly once" also has a caveat at the tail: if D does not divide n, I either drop the remainder, pad by repeating a few samples, or allow uneven lengths; each is acceptable if stated, and padding or dropping means "exactly once" is only approximately true. To verify, I would log sample or occurrence ids per rank and worker for one epoch on a small run and check the union and the intersections directly, and keep intended oversampling distinguishable by giving each intended repeat its own occurrence id.',
      followUps: [
        'The job is restarted mid-epoch with a different number of replicas. What happens to the contract?',
        'How would you distinguish intended oversampling of a small domain from a sharding bug in the logs?',
        'What changes if the dataset is an unbounded stream without a known length?',
      ],
      mistakes: [
        l('按 world rank（DP × TP × PP）分片，把同一 replica 内的模型并行 rank 当成独立的样本消费者。', 'Sharding by world rank (DP × TP × PP), treating model-parallel ranks inside one replica as independent consumers.'),
        l('只检查 rank 级分片，漏掉 worker 级的重复。', 'Checking rank-level sharding only and missing duplication at worker level.'),
        l('不说明尾部策略，或把补齐造成的重复与错误重复混为一谈。', 'Leaving the tail policy unstated, or conflating padded repeats with erroneous ones.'),
      ],
    },
    {
      q: 'A training job crashes mid-epoch and is resumed from a checkpoint. What data-loader state has to be part of that checkpoint for the data stream to continue correctly?',
      explainZh: '考察是否意识到 loader 是有状态的、且状态是分布式的；能否区分“覆盖正确”与“顺序可复现”两个层次；是否理解生产者位置领先于消费者位置。',
      answerEn:
        'It depends on the level of guarantee. For correct coverage — nothing skipped, nothing repeated — I need, taken at the same step as the model and optimizer state: the dataset version with stable sample ids, the epoch and seed, the position of the sampler or the stream cursor, the contents of any shuffle buffer, and the items that were prefetched but not yet consumed by a training step. The last two are the ones usually forgotten. The producer runs ahead of the consumer, so a checkpoint that records how far the loader has read treats everything sitting in the shuffle buffer and the prefetch queue as consumed, and those samples silently disappear. The robust pattern is to record state at the consumer\'s position and regenerate the prefetched part on resume. For a reproducible order I also need the RNG state; without it coverage can still be right but the remaining order differs from the uninterrupted run. All of this exists per loader worker and per data-parallel rank and has to be saved and restored consistently, otherwise ranks resume at different positions and overlap or leave holes. For a map-style dataset with a global permutation the state collapses to seed, epoch and consumed count, because the permutation can be rebuilt; for a streaming dataset with a shuffle buffer a count alone is not enough. I would verify it with a test rather than trust it: run a small epoch straight through, run it again with a forced crash and resume, and compare the sequences of sample ids. Note that an identical data stream still does not imply bitwise-identical training; that also depends on operator and hardware determinism.',
      followUps: [
        'Why does "fast-forward by the number of consumed batches" work for one kind of dataset and not for another?',
        'What breaks if the job is resumed with a different number of loader workers?',
        'How would you make the loader checkpoint and the model checkpoint atomic with respect to each other?',
      ],
      mistakes: [
        l('认为只恢复模型与 optimizer 就够了，loader 从 epoch 开头或任意位置重新开始。', 'Believing that restoring model and optimizer is enough and letting the loader restart from the epoch start or from an arbitrary position.'),
        l('按生产者位置而不是消费者位置记录游标，丢掉 shuffle buffer 与预取队列里的样本。', 'Recording the cursor at the producer\'s position instead of the consumer\'s, losing the samples in the shuffle buffer and the prefetch queue.'),
        l('把“数据流可精确恢复”说成“训练结果 bitwise 可复现”。', 'Presenting "the data stream resumes exactly" as "training is bitwise reproducible".'),
      ],
    },
  ],
  sources: ['stateful-dataloader', 'megatron'],
  assumptions: [
    l('本章的吞吐模型是一个教学用的离散事件模拟：固定的 GPU 单步时间、平分的带宽与 CPU、按完成顺序入队。它解释机制与趋势，不预测任何真实系统的数值；所有参数都是虚构的、可编辑的。', 'The throughput model of this chapter is a teaching discrete-event simulation: fixed GPU step time, equally shared bandwidth and CPU, batches enqueued in completion order. It explains mechanisms and trends and predicts no real system\'s numbers; all parameters are fictional and editable.'),
    l('四个生产上限是硬上限；“估计值”是近似的 mean-value analysis。接近多个上限的交界时，请以模拟值为准。', 'The four production bounds are hard bounds; the "estimate" is approximate mean-value analysis. Near the crossover of several bounds, trust the simulated value.'),
    l('map-style / iterable、pinned memory、drop_last、shuffle buffer 在这里都作为通用概念讲解；具体库的默认行为与参数名请以其文档为准。唯一引用到具体工具行为的地方已注明来源及其未覆盖的内容。', 'Map-style / iterable, pinned memory, drop_last and shuffle buffer are explained here as general concepts; for the default behaviour and parameter names of a specific library, consult its documentation. The one place that cites a specific tool states its source and what that source does not cover.'),
    l('分片模型假设无放回采样、DP replica 数在 epoch 内不变。world size 改变后的恢复是否保持合同，取决于具体实现，本章不作一般性断言。', 'The sharding model assumes sampling without replacement and a constant number of DP replicas within an epoch. Whether a resume with a different world size keeps the contract depends on the implementation; this chapter makes no general claim.'),
    l('本章只模拟单个 replica 内的供给，以及各 replica 相互独立时的进度；同步点上的等待在第 8、10 章与 Lab F 中处理。', 'This chapter simulates supply inside one replica and the progress of replicas taken independently; waiting at sync points is covered in chapters 8 and 10 and in Lab F.'),
  ],
  extensions: [
    {
      title: l('多模态', 'Multimodal'),
      body: l(
        '图像、音频、视频的解码比文本 token 重得多，batch 的字节数也大几个量级：decode-bound 与 H2D 从“通常可忽略”变成主要矛盾，pinned memory 与重叠拷贝的收益也随之变大；有的系统会把解码挪到 GPU 上，这又改变了 CPU 与 GPU 之间的分工。主线的密集 decoder-only 文本预训练通常读的是离线 token 化好的 shard，运行时 CPU 工作很轻。',
        'Decoding images, audio and video is far heavier than text tokens and batches are orders of magnitude larger in bytes: decode-bound supply and H2D go from "usually negligible" to the main concern, and pinned memory with overlapped copies pays off more; some systems move decoding onto the GPU, which changes the division of work between CPU and GPU. The main line — dense decoder-only text pretraining — usually reads shards tokenised offline, with light CPU work at runtime.',
      ),
    },
    {
      title: l('SFT / 微调', 'SFT / fine-tuning'),
      body: l(
        '数据集小得多，常能整个放进内存或本地盘：map-style + 全局 shuffle 是自然选择，供给吞吐很少是瓶颈。多 epoch 是常态，所以“epoch 是否推进、每个 epoch 的顺序是否不同”以及尾部策略对小数据集的相对影响，比预训练更值得检查。',
        'Datasets are far smaller and often fit in memory or on local disk: map-style with a global shuffle is the natural choice and supply throughput is rarely the bottleneck. Several epochs are normal, so whether the epoch advances, whether each epoch has a different order and the relative impact of the tail policy on a small dataset deserve more attention than in pretraining.',
      ),
    },
    {
      title: l('RL', 'RL'),
      body: l(
        '数据不是从静态语料读出，而是由策略与环境交互现场生成：“loader”变成一组 actor 与一个 replay / trajectory 缓冲，生产速率取决于环境步速与推理速度。生产者 / 消费者与背压的框架仍然适用，但“每个样本恰好一次”的 epoch 合同不再适用，取而代之的是采样比例与数据新鲜度。',
        'Data is not read from a static corpus but generated on the fly by the policy interacting with environments: the "loader" becomes a set of actors and a replay / trajectory buffer, and the production rate depends on environment step speed and inference speed. The producer / consumer and back-pressure frame still applies, but the "each sample exactly once" epoch contract does not; sampling ratios and data freshness take its place.',
      ),
    },
    {
      title: l('推理', 'Inference'),
      body: l(
        '在线推理的“数据供给”是请求到达：不可预取、不可 shuffle，队列里的等待直接计入用户延迟。那里的缓冲与 batching 是在延迟与吞吐之间取舍，目标函数与训练不同；离线批量推理则更接近本章的模型。',
        'In online inference "data supply" is request arrival: it cannot be prefetched or shuffled, and time in the queue counts directly as user latency. Buffering and batching there trade latency against throughput, a different objective from training; offline batch inference is closer to the model of this chapter.',
      ),
    },
  ],
};
