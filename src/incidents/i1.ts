import { l, num, pct } from '@/app/i18n';
import { dataWaitMs, simulateLoader, verdict, type LoaderConfig, type LoaderResult, type WaitExplain } from '@/engine/loader';
import type { IncidentDef, Metric, Outcome } from './types';

/**
 * Faulty configuration: every batch is assembled from 32 small objects, the object store serves only
 * 4 concurrent requests at full speed, and latency has a tail. CPU and bandwidth are plentiful.
 */
export const I1_BASE: Partial<LoaderConfig> = {
  requestsPerBatch: 32,
  requestLatencyMs: 15,
  jitter: 0.4,
  bandwidthMBps: 400,
  batchMB: 16,
  decodeMs: 60,
  workers: 4,
  cores: 16,
  contentionLimit: 4,
  capacity: 4,
  pinned: true,
  h2dMs: 10,
  stepMs: 100,
  steps: 120,
  seed: 21,
};

/** Resolved when data waits after start-up are at most 2% of the run and steady steps/s reach 98% of demand. */
export function i1Resolved(r: LoaderResult): boolean {
  return dataWaitMs(r) <= 0.02 * r.tEnd && r.steadyStepsPerSec >= 0.98 * r.capacity.demandPerSec;
}

function metrics(r: LoaderResult): Metric[] {
  const ok = i1Resolved(r);
  return [
    { label: l('稳定步速 / GPU 需求', 'Steady step rate / GPU demand'), value: `${num(r.steadyStepsPerSec)} / ${num(r.capacity.demandPerSec)} steps/s`, tone: ok ? 'good' : 'bad' },
    { label: l('GPU 计算时间占比', 'GPU time spent computing'), value: pct(r.gpuBusyFraction), tone: ok ? 'good' : 'bad' },
    { label: l('启动后等数据的时间', 'Wait for data after start-up'), value: `${num(dataWaitMs(r), 0)} ms (${pct(dataWaitMs(r) / r.tEnd)})`, tone: ok ? 'good' : 'bad' },
    { label: l('等待原因（fetch / decode / burst）', 'Wait by cause (fetch / decode / burst)'), value: `${num(r.waitMsByCause.fetch, 0)} / ${num(r.waitMsByCause.decode, 0)} / ${num(r.waitMsByCause.burst, 0)} ms` },
    { label: l('p95 step 时间', 'p95 step time'), value: `${num(r.p95StepMs, 0)} ms` },
    { label: l('队列峰值 / 容量', 'Peak queue depth / capacity'), value: `${r.peakQueue} / ${r.config.capacity}` },
    { label: l('Host 内存估计', 'Host memory estimate'), value: `${num(r.hostMemMB / 1024, 1)} GiB` },
  ];
}

function outcome(patch: Partial<LoaderConfig>, note: (r: LoaderResult, base: LoaderResult) => Outcome['note']): Outcome {
  const base = simulateLoader(I1_BASE);
  const r = simulateLoader({ ...I1_BASE, ...patch });
  return { metrics: metrics(r), resolved: i1Resolved(r), note: note(r, base) };
}

/** The observations behind the last sustained wait of a run. */
function lastExplain(r: LoaderResult): WaitExplain | undefined {
  return r.gpuSegs.filter((g) => g.explain && g.explain.cause !== 'startup').pop()?.explain;
}

const f = (s: { zh: string; en: string }, v: Record<string, string>) => l(s.zh.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? ''), s.en.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? ''));

export const incident: IncidentDef = {
  id: 'i1',
  n: 1,
  title: l('小文件与远端抖动让 DataLoader 供给不足', 'Small files and remote jitter starve the DataLoader'),
  chapters: ['c04', 'c01'],
  panel: 'c.feed',
  symptom: [
    l('一个 DP replica 的 GPU 利用率曲线呈锯齿状，训练步速明显低于单步计算时间所允许的上限。模型、batch 大小和并行配置最近都没有变化。', 'The GPU-utilisation curve of one DP replica is a sawtooth and the step rate is well below what the per-step compute time allows. Model, batch size and parallel layout have not changed recently.'),
    l('唯一的变化：新数据集版本把每个 batch 所需的数据从少量大 shard 变成了许多小对象。', 'The only change: a new dataset version turned the data for each batch from a few large shards into many small objects.'),
    l('值班同事的第一反应是“再加几个 loader workers”。先看证据。', 'The first reaction on call is "add more loader workers". Look at the evidence first.'),
  ],
  baseline: () => {
    const r = simulateLoader(I1_BASE);
    return {
      metrics: metrics(r),
      resolved: i1Resolved(r),
      note: f(l('GPU 只有 {busy} 的时间在计算；启动之后的等待被模拟器归为 {v}。', 'The GPU computes only {busy} of the time; the simulator attributes the waits after start-up to {v}.'), { busy: pct(r.gpuBusyFraction), v: verdict(r) }),
    };
  },
  evidence: () => {
    const r = simulateLoader(I1_BASE);
    const ex = lastExplain(r);
    const c = r.config;
    return [
      {
        id: 'queue',
        label: l('Batch queue 深度（平均 / 峰值 / 容量）', 'Batch-queue depth (mean / peak / capacity)'),
        value: `${num(r.meanQueue)} / ${r.peakQueue} / ${c.capacity}`,
        key: true,
        supports: l('队列几乎一直是空的、从未被填满：限制在生产一侧。如果是 GPU 或通信慢，队列会被填满、workers 会被背压阻塞。', 'The queue is almost always empty and never fills: the limit is on the producer side. If the GPU or communication were slow the queue would fill and workers would block on back-pressure.'),
      },
      {
        id: 'phase',
        label: l('每个 batch 的平均耗时：请求 / 传输 / 解码', 'Mean time per batch: requests / transfer / decode'),
        value: ex ? `${num(ex.meanRequestMs, 0)} / ${num(ex.meanTransferMs, 0)} / ${num(ex.meanDecodeMs, 0)} ms` : '–',
        key: true,
        supports: l('一个 batch 的时间绝大部分花在等请求返回，而不是传输字节或解码。', 'Nearly all of a batch\'s time goes into waiting for requests to return, not into moving bytes or decoding.'),
      },
      {
        id: 'requests',
        label: l('每个 batch 的请求数 × 单次请求平均延迟', 'Requests per batch × mean latency per request'),
        value: `${c.requestsPerBatch} × ${num(c.requestLatencyMs, 0)} ms = ${num(c.requestsPerBatch * c.requestLatencyMs, 0)} ms`,
        key: true,
        supports: l('小文件把固定的每请求延迟乘以了请求数。字节数没有变，往返次数变了。', 'Small files multiply the fixed per-request latency by the number of requests. The bytes did not change; the number of round trips did.'),
      },
      {
        id: 'potential',
        label: l('workers 从不阻塞时的供给能力 vs GPU 需求', 'Supply if workers never blocked vs GPU demand'),
        value: ex ? `${num(ex.potentialPerSec)} vs ${num(ex.demandPerSec)} batches/s` : '–',
        key: true,
        supports: l('平均供给能力本身低于需求：这是持续不足，不是偶发抖动。缓冲再大也只能推迟饥饿。', 'Mean supply itself is below demand: this is sustained under-supply, not occasional jitter. A larger buffer can only postpone starvation.'),
      },
      {
        id: 'cpu',
        label: l('Loader CPU 利用率（已用 core-time ÷ 可用）', 'Loader CPU utilisation (core-time used ÷ available)'),
        value: `${pct(r.cpuUtil)} · decode ×${num(ex?.decodeSlowdown ?? 1)}`,
        key: false,
        supports: l('CPU 很空闲，解码耗时没有被拉长（倍数 ≈ 1）：不是 decode-bound。', 'CPU is mostly idle and decode time is not stretched (factor ≈ 1): this is not decode-bound.'),
      },
      {
        id: 'link',
        label: l('读取带宽利用率', 'Read-bandwidth utilisation'),
        value: `${pct(r.linkUtil)} · transfer ×${num(ex?.transferSlowdown ?? 1)}`,
        key: false,
        supports: l('带宽远未用满：瓶颈不是字节吞吐，而是请求往返。', 'Bandwidth is far from saturated: the bottleneck is not byte throughput but request round trips.'),
      },
      {
        id: 'tail',
        label: l('落在延迟长尾中的请求', 'Requests that fell in the latency tail'),
        value: `${r.tailRequests} / ${r.batchesStarted * c.requestsPerBatch}`,
        key: false,
        supports: l('长尾确实存在，会让 step 时间参差不齐，但它不改变平均延迟；去掉抖动后供给仍然低于需求。', 'The tail is real and makes step times uneven, but it does not change the mean latency; without jitter supply would still be below demand.'),
      },
      {
        id: 'gpu',
        label: l('GPU 计算时间占比 / 单步计算时间', 'GPU time computing / compute time per step'),
        value: `${pct(r.gpuBusyFraction)} / ${num(c.stepMs, 0)} ms`,
        key: false,
        supports: l('这只说明 GPU 在空等，没有说明在等什么。单步计算时间没有变，问题不在计算。', 'This only says the GPU is idle, not what it is waiting for. Compute time per step is unchanged, so compute is not the problem.'),
      },
    ];
  },
  hypotheses: [
    {
      id: 'fetch',
      label: l('每个 batch 需要太多次远端请求，请求延迟（而非带宽或 CPU）限制了生产速率', 'Each batch needs too many remote requests; request latency (not bandwidth or CPU) limits the production rate'),
      correct: true,
      feedback: l('对。队列常空、请求阶段占主导、CPU 与带宽都有余量，三者合起来才指向请求延迟。', 'Yes. An empty queue, a dominant request phase and spare CPU and bandwidth together point at request latency.'),
    },
    {
      id: 'cpu',
      label: l('解码 / tokenize 的 CPU 不够，workers 在抢 core', 'Decode / tokenize is CPU-bound; workers fight for cores'),
      correct: false,
      feedback: l('CPU 利用率很低，且每个 batch 的解码耗时等于单核标称值，没有被分时拉长。', 'CPU utilisation is low and decode time per batch equals the single-core nominal value; it is not stretched by time-sharing.'),
    },
    {
      id: 'jitter',
      label: l('只是远端偶发抖动，把 prefetch 缓冲调大即可', 'It is only occasional remote jitter; a bigger prefetch buffer will do'),
      correct: false,
      feedback: l('缓冲能吸收短时波动的前提是平均供给 ≥ 需求。这里平均供给就不够，队列根本填不起来。', 'A buffer absorbs short gaps only if mean supply ≥ demand. Here mean supply is too low and the queue never fills at all.'),
    },
    {
      id: 'gpu',
      label: l('GPU 或梯度同步通信变慢了', 'The GPU or gradient-sync communication became slow'),
      correct: false,
      feedback: l('那样的话 loader 会跑在前面：队列被填满、workers 被背压阻塞。观测正好相反。', 'In that case the loader would run ahead: a full queue and workers blocked on back-pressure. The observations show the opposite.'),
    },
  ],
  fixes: [
    {
      id: 'workers',
      label: l('把 loader workers 从 4 加到 8', 'Raise loader workers from 4 to 8'),
      run: () =>
        outcome({ workers: 8 }, (r, b) =>
          f(l('步速从 {a} 变为 {b} steps/s，仍低于需求：存储端只全速服务 {lim} 个并发请求，请求阶段被拉长到 ×{slow}，上限是 {bound} batches/s。Host 内存估计从 {m0} 升到 {m1} GiB。', 'Step rate moves from {a} to {b} steps/s, still below demand: storage serves only {lim} concurrent requests at full speed, the request phase stretches to ×{slow}, and the ceiling is {bound} batches/s. Estimated host memory rises from {m0} to {m1} GiB.'), {
            a: num(b.steadyStepsPerSec),
            b: num(r.steadyStepsPerSec),
            lim: String(r.config.contentionLimit),
            slow: num(lastExplain(r)?.requestSlowdown ?? 1),
            bound: num(r.capacity.bounds.requests),
            m0: num(b.hostMemMB / 1024, 1),
            m1: num(r.hostMemMB / 1024, 1),
          }),
        ),
    },
    {
      id: 'prefetch',
      label: l('把 prefetch 队列容量从 4 调到 32', 'Raise the prefetch queue capacity from 4 to 32'),
      run: () =>
        outcome({ capacity: 32 }, (r, b) =>
          f(l('步速 {b} steps/s，与原来的 {a} 相同；队列峰值只有 {peak} / {cap}。生产速率低于消费速率时，多出来的容量永远用不上。', 'Step rate is {b} steps/s, the same as the original {a}; the queue peaks at only {peak} / {cap}. When production is slower than consumption the extra capacity is never used.'), { a: num(b.steadyStepsPerSec), b: num(r.steadyStepsPerSec), peak: String(r.peakQueue), cap: String(r.config.capacity) }),
        ),
    },
    {
      id: 'shards',
      label: l('把小对象合并成大 shard：每个 batch 的请求数 32 → 2（字节数不变）', 'Merge small objects into large shards: requests per batch 32 → 2 (same bytes)'),
      run: () =>
        outcome({ requestsPerBatch: 2 }, (r, b) =>
          f(l('每个 batch 的请求延迟从 {lat0} ms 降到 {lat} ms，供给能力估计 {est} batches/s，高于需求 {dem}；队列被填满（峰值 {peak}），workers 开始被背压阻塞。', 'Request latency per batch falls from {lat0} ms to {lat} ms, estimated supply is {est} batches/s, above the demand of {dem}; the queue fills (peak {peak}) and workers start to block on back-pressure.'), {
            lat0: num(b.config.requestsPerBatch * b.config.requestLatencyMs, 0),
            lat: num(r.config.requestsPerBatch * r.config.requestLatencyMs, 0),
            est: num(r.capacity.estimatePerSec),
            dem: num(r.capacity.demandPerSec),
            peak: String(r.peakQueue),
          }),
        ),
    },
    {
      id: 'cache',
      label: l('加本地缓存（已预热，命中率 0.9）', 'Add a local cache (warmed, hit rate 0.9)'),
      run: () =>
        outcome({ cacheHitRate: 0.9 }, (r) =>
          f(l('{hits} / {all} 个 batch 从本地读取，不经过远端请求；供给能力估计 {est} batches/s。注意前提：缓存已预热。第一个 epoch 或换数据版本后的冷缓存没有这个效果。', '{hits} / {all} batches are read locally and skip the remote requests; estimated supply is {est} batches/s. Mind the condition: the cache is warm. A cold cache in the first epoch or after a dataset-version change does not give this.'), {
            hits: String(r.cacheHits),
            all: String(r.batchesStarted),
            est: num(r.capacity.estimatePerSec),
          }),
        ),
    },
  ],
  rule: l('判定规则：启动之后 GPU 等数据的时间 ≤ 运行时间的 2%，并且稳定步速 ≥ GPU 需求的 98%。两个数都由模拟器在所选配置下重新计算。', 'Rule: GPU wait for data after start-up ≤ 2% of the run, and steady step rate ≥ 98% of GPU demand. Both numbers are recomputed by the simulator for the chosen configuration.'),
  explanation: [
    l('读取一个对象的时间 ≈ 固定的请求延迟 + 字节数 ÷ 带宽。数据被切成许多小对象后，字节项不变，延迟项乘以对象数，成为每个 batch 的主要成本。', 'Reading one object costs roughly a fixed request latency plus bytes ÷ bandwidth. Once data is cut into many small objects the byte term stays the same while the latency term is multiplied by the object count and becomes the main cost of a batch.'),
    l('加 workers 是在并行化请求延迟，所以起初有效；但它受存储端并发限制约束（本模型里是 4 个全速并发请求），超过后每个请求变慢，总速率不再增加，只多占内存。', 'Adding workers parallelises request latency, so it helps at first; but it is limited by storage-side concurrency (4 full-speed concurrent requests in this model). Beyond that each request slows down, total rate stops growing and only memory use rises.'),
    l('更大的缓冲解决的是另一个问题：平均供给足够时的短时波动。平均供给不足时，队列从不积累，容量无关紧要。', 'A larger buffer solves a different problem: short gaps when mean supply is sufficient. When mean supply is too low the queue never builds up and its capacity is irrelevant.'),
    l('真正改变生产速率的是减少每个 batch 的往返次数（更大的 shard、range read 合并）或让大部分读取不走远端（本地缓存）。这是数据布局问题，根在离线加工阶段的 shard 设计。', 'What changes the production rate is fewer round trips per batch (larger shards, merged range reads) or keeping most reads off the remote store (a local cache). It is a data-layout problem whose root is the shard design of the offline pipeline.'),
  ],
  nextMetric: l('每个 batch 的解码耗时相对单核标称值的倍数（或 loader 进程的 CPU 利用率）。如果它明显 > 1，就该怀疑 decode-bound，而不是请求延迟；同理，传输耗时倍数 > 1 指向带宽。', 'The ratio of decode time per batch to its single-core nominal value (or CPU utilisation of the loader processes). If it is clearly > 1, suspect decode-bound rather than request latency; likewise a transfer-time ratio > 1 points at bandwidth.'),
  reference: l(
    'GPU 空等时先看 batch queue：常空说明生产侧慢，常满说明消费侧（计算 / 通信 / 同步）慢。这里队列常空，每个 batch 的时间主要花在 32 次请求的延迟上，CPU 与带宽都有余量，平均供给低于需求，所以是持续的 fetch-bound，不是抖动。加 workers 受存储并发限制、加缓冲不改变速率；合并成大 shard 或使用预热的本地缓存才把供给提到需求之上。',
    'When the GPU idles, look at the batch queue first: mostly empty means the producer side is slow, mostly full means the consumer side (compute / communication / sync) is slow. Here the queue is empty, a batch spends most of its time in the latency of 32 requests, CPU and bandwidth have headroom and mean supply is below demand — sustained fetch-bound under-supply, not jitter. More workers run into the storage concurrency limit and a larger buffer does not change the rate; merging into large shards or a warm local cache lifts supply above demand.',
  ),
};
