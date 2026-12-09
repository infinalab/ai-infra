import { useMemo, useState } from 'react';
import { l, num, pct, useT, type L } from '@/app/i18n';
import { boolF, numF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import { dataWaitMs, runReplicas, simulateLoader, verdict, type Bound, type GpuSeg, type LoaderConfig, type WaitCause, type WorkerState } from '@/engine/loader';
import { Callout, DataTable, Legend, NumField, Rich, Segmented, Stat, Stats, Toggle } from '@/ui/basic';
import { LineChart, StackBar, Timeline, type Seg } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';
import { ui } from '@/content/common';

const SCHEMA = {
  lat: numF(1, 200, 20),
  req: numF(1, 64, 8, true),
  jitter: numF(0, 1, 0.3),
  bw: numF(10, 2000, 200),
  mb: numF(1, 128, 16),
  limit: numF(1, 64, 16, true),
  hit: numF(0, 1, 0),
  workers: numF(1, 32, 3, true),
  cores: numF(1, 64, 8, true),
  decode: numF(5, 1000, 120),
  cap: numF(1, 64, 4, true),
  pinned: boolF(true),
  h2d: numF(0, 100, 10),
  step: numF(10, 1000, 100),
  steps: numF(20, 200, 40, true),
  replicas: numF(1, 4, 1, true),
  skew: boolF(false),
  replica: numF(0, 3, 0, true),
  seed: numF(1, 9999, 7, true),
};

const MAX_LANES = 6;
const FRAMES = 120;

const c = {
  title: l('Feed the GPUs：从“GPU 在等数据”回溯到上游', 'Feed the GPUs: tracing "the GPU is waiting for data" upstream'),
  intro: l(
    '一个 DP replica 的数据供给：远端读取 → CPU 解码 → 有界 batch queue → host-to-device → GPU。点击 GPU 泳道里任何一段灰色等待，Inspector 会说明它在等什么、依据是什么。',
    'Data supply of one DP replica: remote read → CPU decode → bounded batch queue → host-to-device → GPU. Click any grey wait in the GPU lane and the Inspector explains what it waited for and on what evidence.',
  ),
  gStorage: l('远端存储', 'Remote storage'),
  gCpu: l('Loader workers 与 CPU', 'Loader workers and CPU'),
  gQueue: l('队列、H2D 与 GPU', 'Queue, H2D and GPU'),
  gRun: l('运行', 'Run'),
  lat: l('单次请求延迟（平均）', 'Latency per request (mean)'),
  req: l('每个 batch 的请求数', 'Requests per batch'),
  reqHint: l('小文件 → 请求多；大 shard → 请求少。字节数不变。', 'Small files → many requests; large shards → few. Same bytes.'),
  jitter: l('延迟长尾占比（jitter）', 'Latency tail share (jitter)'),
  jitterHint: l('均值不变，只增大离散程度。', 'The mean is unchanged; only the spread grows.'),
  bw: l('读取带宽（并发共享）', 'Read bandwidth (shared)'),
  mb: l('每个 batch 的存储大小', 'Stored size per batch'),
  limit: l('存储全速服务的并发请求数', 'Concurrent requests served at full speed'),
  hit: l('本地缓存命中率', 'Local cache hit rate'),
  workers: l('Loader workers', 'Loader workers'),
  cores: l('可用 CPU cores', 'CPU cores available'),
  decode: l('每个 batch 的解码 CPU 时间', 'Decode CPU time per batch'),
  cap: l('Batch queue 容量（prefetch）', 'Batch-queue capacity (prefetch)'),
  pinned: l('Pinned memory + H2D 与计算重叠', 'Pinned memory + H2D overlapped with compute'),
  h2d: l('H2D 拷贝时间', 'H2D copy time'),
  step: l('GPU 单步计算时间', 'GPU compute time per step'),
  steps: l('模拟步数', 'Steps to simulate'),
  replicas: l('DP replicas（各自一套 loader）', 'DP replicas (one loader each)'),
  skew: l('最后一个 replica 的请求延迟 ×3', 'Last replica has 3× request latency'),
  replica: l('时间线显示哪个 replica', 'Replica shown in the timeline'),
  sRate: l('稳定步速', 'Steady step rate'),
  sDemand: l('GPU 需求 {d} steps/s', 'GPU demand {d} steps/s'),
  sBusy: l('GPU 计算占比', 'GPU time computing'),
  sProd: l('生产 / 消费', 'Produced / consumed'),
  sStep: l('Step 时间 平均 / p95', 'Step time mean / p95'),
  sQueue: l('队列 平均 / 峰值 / 容量', 'Queue mean / peak / capacity'),
  sMem: l('Host 内存估计', 'Host memory estimate'),
  sHits: l('缓存命中', 'Cache hits'),
  sBound: l('供给上限 / 估计', 'Supply bound / estimate'),
  tl: l('时间线（replica {r}）', 'Timeline (replica {r})'),
  tlAria: l('数据供给时间线：远端读取、loader workers、H2D 拷贝与 GPU', 'Data-supply timeline: remote reads, loader workers, H2D copy and GPU'),
  laneFetch: l('远端读取', 'remote read'),
  laneH2d: l('H2D', 'H2D'),
  laneGpu: l('GPU', 'GPU'),
  moreWorkers: l('只画前 {n} 个 worker；统计包含全部 {w} 个。', 'Only the first {n} workers are drawn; the statistics cover all {w}.'),
  truncated: l('事件数达到上限，模拟提前停止；统计只覆盖已完成的 {n} 步。', 'The event cap was reached and the run stopped early; statistics cover the {n} completed steps.'),
  waitTable: l('GPU 等待列表（时间线的文字版；前 {n} 段，点击行内按钮查看解释）', 'GPU waits (text version of the timeline; first {n}, use the button in a row for the explanation)'),
  waitOpen: l('解释', 'explain'),
  qChart: l('Batch queue 深度', 'Batch-queue depth'),
  qY: l('队列中的 batch', 'batches in queue'),
  qCap: l('容量', 'capacity'),
  gpuTime: l('GPU 时间去向（ms）', 'Where GPU time went (ms)'),
  compute: l('计算', 'compute'),
  h2dWait: l('等 H2D 拷贝', 'waiting for H2D copy'),
  wStartup: l('等待：启动填充', 'wait: start-up fill'),
  wFetch: l('等待：fetch-bound', 'wait: fetch-bound'),
  wDecode: l('等待：decode-bound', 'wait: decode-bound'),
  wBurst: l('等待：短时抖动', 'wait: short burst'),
  pos: l('t = {t} ms · 队列 {q} · GPU {g}', 't = {t} ms · queue {q} · GPU {g}'),
  repTable: l('各 DP replica 的进度（同步训练按最慢的 replica 前进：{s} steps/s）', 'Progress of each DP replica (synchronous training advances at the slowest: {s} steps/s)'),
  repNote: l(
    'Replica {r} 的 loader 最慢。同步的梯度归约要等它，所以其他 replica 的 GPU 会停在同步点——在它们自己的面板上这像“通信等待”，但依赖链的起点是 replica {r} 的数据读取。本面板分别模拟每个 replica，不模拟同步点上的等待（见 Lab F）。',
    'Replica {r} has the slowest loader. The synchronous gradient reduction waits for it, so the GPUs of the other replicas stall at the sync point — on their own dashboards this looks like "communication wait", yet the dependency chain starts at replica {r}\'s data read. This panel simulates each replica separately and does not simulate the wait at the sync point (see Lab F).',
  ),
  inspNone: l('点击时间线上的一段。GPU 泳道的灰色段是等待。', 'Click a segment in the timeline. Grey segments in the GPU lane are waits.'),
  explainTitle: l('Explain this wait', 'Explain this wait'),
  kWhen: l('时间段', 'Interval'),
  kDep: l('在等哪个依赖', 'Waiting on'),
  kCat: l('类别', 'Category'),
  catData: l('数据（不是内存、通信、同步、资源或 checkpoint）', 'Data (not memory, communication, sync, resources or checkpoint)'),
  kObs: l('支持这个结论的观测', 'Observations that support it'),
  kRule: l('排除另一种解释还需要', 'To rule out another explanation'),
  obsQueue: l('等待开始时队列深度 {q}，没有已拷到 device 的 batch。', 'Queue depth {q} when the wait began; no batch staged on the device.'),
  obsWorkers: l('此刻 workers：{a} 个在请求，{b} 个在传输，{d} 个在解码，{e} 个被背压阻塞。', 'Workers at that moment: {a} in requests, {b} transferring, {d} decoding, {e} blocked by back-pressure.'),
  obsPhase: l('到此为止 {n} 个 batch 的平均耗时：请求 {a} ms（×{sa}），传输 {b} ms（×{sb}），解码 {d} ms（×{sd}）。倍数 = 实测 ÷ 不共享资源时的标称值。', 'Mean time of the {n} batches so far: requests {a} ms (×{sa}), transfer {b} ms (×{sb}), decode {d} ms (×{sd}). Factor = observed ÷ nominal time without sharing.'),
  obsPotential: l('workers 从不阻塞时的供给能力 {p} batches/s，GPU 需求 {dem} batches/s。', 'Supply if workers never blocked: {p} batches/s; GPU demand: {dem} batches/s.'),
  depStartup: l('第一个 batch：流水线还在填充，任何 batch 都尚未走完读取 → 解码。', 'The first batch: the pipeline is still filling and no batch has yet passed fetch → decode.'),
  depFetch: l('远端读取：平均供给低于需求，且一个 batch 的时间主要花在请求与传输上。', 'Remote reads: mean supply is below demand and a batch spends most of its time in requests and transfer.'),
  depDecode: l('CPU 解码：平均供给低于需求，且一个 batch 的时间主要花在解码上。', 'CPU decode: mean supply is below demand and a batch spends most of its time decoding.'),
  depBurst: l('一次短时供给缺口：平均供给能力高于需求，但缓冲在这次延迟长尾到来前已被取空。', 'A short supply gap: mean supply exceeds demand, but the buffer had been drained when this latency tail arrived.'),
  ruleStartup: l('启动后是否仍有等待。只有启动等待时，看首个 batch 延迟即可；它不说明稳态供给不足。', 'Whether waits continue after start-up. With start-up waits only, time-to-first-batch is the number to watch; it says nothing about steady-state supply.'),
  ruleFetch: l('解码倍数与 CPU 利用率（若解码倍数明显 > 1，实际是 CPU 不够）；再用请求倍数与传输倍数区分“请求往返 / 并发限制”与“带宽”。本次：请求 ×{sa}，传输 ×{sb}，解码 ×{sd}。', 'The decode factor and CPU utilisation (a decode factor clearly > 1 means CPU is short); then the request and transfer factors separate "round trips / concurrency limit" from "bandwidth". Here: requests ×{sa}, transfer ×{sb}, decode ×{sd}.'),
  ruleDecode: l('解码倍数：≈ 1 说明 core 够用、只是 workers 太少；明显 > 1 说明 workers 多于 cores、在分时。再确认请求与传输倍数 ≈ 1，排除存储。本次：解码 ×{sd}，请求 ×{sa}，传输 ×{sb}。', 'The decode factor: ≈ 1 means cores suffice and there are just too few workers; clearly > 1 means more workers than cores, time-sharing. Then confirm request and transfer factors ≈ 1 to rule out storage. Here: decode ×{sd}, requests ×{sa}, transfer ×{sb}.'),
  ruleBurst: l('更长窗口内的生产速率与请求延迟分布（p50 / p99）。如果平均供给长期低于需求，这就不是抖动，而是持续不足。', 'The production rate and the request-latency distribution (p50 / p99) over a longer window. If mean supply stays below demand, this is not jitter but sustained under-supply.'),
  depH2d: l('Host-to-device 拷贝：batch 已经在 host 上，GPU 在等它被拷到 device。', 'The host-to-device copy: the batch is on the host and the GPU waits for it to reach the device.'),
  obsH2d: l('Pinned + 重叠：{p}。拷贝耗时 {h} ms。关闭重叠时每一步都要串行付出这段时间；开启时只在 GPU 先于拷贝空下来时才可见。', 'Pinned + overlap: {p}. The copy takes {h} ms. Without overlap every step pays it serially; with overlap it is visible only when the GPU frees up before the copy is done.'),
  ruleH2d: l('打开 / 关闭 pinned 重叠后对比 step 时间。若差值 ≈ H2D 时间，这段等待就是拷贝本身，而不是数据供给。', 'Compare step time with pinned overlap on and off. If the difference ≈ the H2D time, this wait is the copy itself, not data supply.'),
  notWait: l('这一段不是等待。', 'This segment is not a wait.'),
  segWorker: l('Worker {w} · {s} · batch {b}', 'Worker {w} · {s} · batch {b}'),
  dur: l('时长', 'Duration'),
  rFetch: l(
    '**Fetch-bound。** GPU 只有 {busy} 的时间在计算，稳定步速 {sps} steps/s，低于需求 {dem}。启动后等数据 {wait} ms。一个 batch 平均：请求 {a} ms + 传输 {b} ms，解码 {d} ms。',
    '**Fetch-bound.** The GPU computes only {busy} of the time; the steady rate is {sps} steps/s against a demand of {dem}. It waits {wait} ms for data after start-up. A batch takes on average {a} ms of requests + {b} ms of transfer, and {d} ms of decode.',
  ),
  rDecode: l(
    '**Decode-bound。** GPU 只有 {busy} 的时间在计算，稳定步速 {sps} steps/s，低于需求 {dem}。启动后等数据 {wait} ms。一个 batch 平均解码 {d} ms（标称的 ×{sd}），请求 + 传输 {ab} ms；CPU 利用率 {cpu}。',
    '**Decode-bound.** The GPU computes only {busy} of the time; the steady rate is {sps} steps/s against a demand of {dem}. It waits {wait} ms for data after start-up. A batch decodes for {d} ms on average (×{sd} of nominal) and spends {ab} ms on requests + transfer; CPU utilisation is {cpu}.',
  ),
  rBurst: l(
    '**短时抖动。** 平均供给够用（估计 {est} batches/s ≥ 需求 {dem}），但延迟长尾让 GPU 在启动后空等了 {wait} ms，p95 step 时间 {p95} ms（平均 {mean} ms）。',
    '**Short bursts.** Mean supply is sufficient (estimated {est} batches/s ≥ demand {dem}), but latency tails made the GPU wait {wait} ms after start-up; p95 step time is {p95} ms (mean {mean} ms).',
  ),
  rOk: l(
    '**Loader 不是瓶颈。** 启动之后 GPU 没有等过数据，步速等于需求 {dem} steps/s。队列平均深度 {q} / {cap}，workers 有 {blocked} 的时间被背压阻塞。如果作业仍然慢，原因在下游——计算、通信或同步点——不应再把根因标成 DataLoader。',
    '**The loader is not the bottleneck.** After start-up the GPU never waited for data and the step rate equals the demand of {dem} steps/s. Mean queue depth is {q} / {cap} and workers spend {blocked} of their time blocked by back-pressure. If the job is still slow the cause is downstream — compute, communication or a sync point — and should not be labelled DataLoader.',
  ),
  wHelp: l(
    '**加 workers 有用：** {w} → {w2} 个 workers 时步速 {sps} → {sps2} steps/s。当前限制是 worker 数本身（上限 $W/(t_{fetch}+t_{decode})$ = {bw} batches/s），其他资源的上限更高。',
    '**More workers help:** going from {w} to {w2} workers moves the rate from {sps} to {sps2} steps/s. The current limit is the worker count itself (bound $W/(t_{fetch}+t_{decode})$ = {bw} batches/s) and the bounds of the other resources are higher.',
  ),
  wNoNeed: l(
    '**加 workers 没有用：** {w} → {w2} 个 workers 时步速仍是 {sps2} steps/s。GPU 已经吃不下更多；多出的 workers 只会停在满队列前，并让 host 内存估计从 {m} 升到 {m2} GiB。',
    '**More workers do not help:** with {w2} instead of {w} workers the rate is still {sps2} steps/s. The GPU cannot take more; extra workers only block on the full queue and raise the host-memory estimate from {m} to {m2} GiB.',
  ),
  wNoHelp: l(
    '**加 workers 基本没用：** {w} → {w2} 个 workers 时步速只从 {sps} 变到 {sps2} steps/s。限制来自{why}（上限 {b} batches/s），worker 再多也越不过它，只会让 host 内存估计从 {m} 升到 {m2} GiB。',
    '**More workers barely help:** going from {w} to {w2} workers only moves the rate from {sps} to {sps2} steps/s. The limit is {why} (bound {b} batches/s); no number of workers gets past it, and the host-memory estimate rises from {m} to {m2} GiB.',
  ),
  wMax: l('Workers 已在本面板的上限。', 'Workers are already at this panel\'s maximum.'),
  bSame: l(
    '**更大的缓冲不改变结果：** 容量 {cap} → {cap2} 时步速 {sps} → {sps3} steps/s，队列峰值只有 {peak}。生产速率低于消费速率时，缓冲只能推迟饥饿。',
    '**A larger buffer changes nothing:** with capacity {cap2} instead of {cap} the rate goes {sps} → {sps3} steps/s and the queue peaks at only {peak}. When production is slower than consumption a buffer can only postpone starvation.',
  ),
  bAbsorb: l(
    '**更大的缓冲吸收了抖动：** 容量 {cap} → {cap2} 时启动后的等待从 {wait} ms 变为 {wait3} ms。前提是平均供给高于需求。',
    '**A larger buffer absorbs the jitter:** with capacity {cap2} instead of {cap} the wait after start-up goes from {wait} ms to {wait3} ms. This works because mean supply exceeds demand.',
  ),
  why: {
    workers: l('worker 数', 'the worker count'),
    cpu: l('CPU cores（cores ÷ 解码时间）', 'CPU cores (cores ÷ decode time)'),
    bandwidth: l('读取带宽（带宽 ÷ 每 batch 字节数）', 'read bandwidth (bandwidth ÷ bytes per batch)'),
    requests: l('存储端的并发请求限制', 'the storage-side limit on concurrent requests'),
  } as Record<Bound, L>,
  a1: l('教学模型，不是任何具体 DataLoader 实现：每个 worker 顺序发出一个 batch 所需的全部请求，batch 按完成顺序入队。', 'A teaching model, not any particular DataLoader implementation: a worker issues the requests of one batch sequentially, and batches enter the queue in completion order.'),
  a2: l('资源共享规则：并发传输平分带宽；解码的 workers 多于 cores 时平分 core 时间（不计上下文切换开销）；请求中的 workers 多于存储并发上限时按比例变慢。', 'Sharing rules: concurrent transfers split the bandwidth equally; with more decoding workers than cores they split core time equally (no context-switch cost); with more requesting workers than the storage concurrency limit they slow down proportionally.'),
  a3: l('延迟长尾：每个请求有 1/20 的概率落入长尾，耗时为长尾份额的 20 倍，使平均延迟保持不变。缓存命中按 batch 独立抽样，代表已预热的缓存。', 'Latency tail: each request falls in the tail with probability 1/20 and then costs 20× the tail share, which keeps the mean latency unchanged. Cache hits are sampled independently per batch and stand for a warm cache.'),
  a4: l('GPU 单步计算时间固定；不模拟 forward / backward、通信与同步。等待原因由等待开始时的模拟状态判定：启动 / 平均供给是否覆盖需求 / 一个 batch 的时间主要花在哪个阶段。', 'GPU compute time per step is fixed; forward / backward, communication and synchronisation are not simulated. The cause of a wait is decided from the simulation state when it begins: start-up / whether mean supply covers demand / which phase takes most of a batch\'s time.'),
  a5: l('“供给估计”来自近似 mean-value analysis，假设 workers 不同步；无抖动时所有 workers 同时抢带宽，实测会低于估计。Host 内存是按 worker 数、batch 大小与队列容量给出的粗略估计。', 'The "supply estimate" comes from approximate mean-value analysis and assumes workers are not synchronised; with no jitter all workers hit the link together and the simulated rate is below the estimate. Host memory is a rough estimate from worker count, batch size and queue capacity.'),
};

const WS_LABEL: Record<WorkerState, string> = { request: 'req', transfer: 'xfer', cache_read: 'cache', decode: 'dec', blocked: 'blocked' };
const WS_KIND = { request: 'data', transfer: 'data', cache_read: 'data', decode: 'compute', blocked: 'wait' } as const;
const CAUSE_DEP: Record<WaitCause, L> = { startup: c.depStartup, fetch: c.depFetch, decode: c.depDecode, burst: c.depBurst };
const CAUSE_RULE: Record<WaitCause, L> = { startup: c.ruleStartup, fetch: c.ruleFetch, decode: c.ruleDecode, burst: c.ruleBurst };

export default function Feed() {
  const t = useT();
  const lab = useLabConfig('c.feed', '/labs/c/feed', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string | null>(null);
  const pb = usePlayback(FRAMES + 1, 120);

  const base: Partial<LoaderConfig> = useMemo(
    () => ({ requestLatencyMs: cfg.lat, requestsPerBatch: cfg.req, jitter: cfg.jitter, bandwidthMBps: cfg.bw, batchMB: cfg.mb, contentionLimit: cfg.limit, cacheHitRate: cfg.hit, workers: cfg.workers, cores: cfg.cores, decodeMs: cfg.decode, capacity: cfg.cap, pinned: cfg.pinned, h2dMs: cfg.h2d, stepMs: cfg.step, steps: cfg.steps, seed: cfg.seed }),
    [cfg.lat, cfg.req, cfg.jitter, cfg.bw, cfg.mb, cfg.limit, cfg.hit, cfg.workers, cfg.cores, cfg.decode, cfg.cap, cfg.pinned, cfg.h2d, cfg.step, cfg.steps, cfg.seed],
  );
  const rr = useMemo(() => runReplicas(base, cfg.replicas, cfg.skew && cfg.replicas > 1 ? Array.from({ length: cfg.replicas }, (_, i) => (i === cfg.replicas - 1 ? { requestLatencyMs: Math.min(500, cfg.lat * 3) } : {})) : []), [base, cfg.replicas, cfg.skew, cfg.lat]);
  const ri = Math.min(cfg.replica, cfg.replicas - 1);
  const r = rr.replicas[ri].result;
  const rc = r.config;
  // What-if runs for the written result: twice the workers, four times the buffer. Same seed, same engine.
  const w2 = Math.min(32, cfg.workers * 2);
  const cap2 = Math.min(64, cfg.cap * 4);
  const moreWorkers = useMemo(() => simulateLoader({ ...rc, workers: w2 }), [rc, w2]);
  const moreBuffer = useMemo(() => simulateLoader({ ...rc, capacity: cap2 }), [rc, cap2]);

  const shown = Math.min(rc.workers, MAX_LANES);
  const { segs, lanes } = useMemo(() => {
    const out: Seg[] = [];
    // Remote-read lane: intervals in which at least one worker is requesting or transferring.
    const marks = r.workerSegs.filter((s) => s.state === 'request' || s.state === 'transfer').flatMap((s) => [[s.t0, 1], [s.t1, -1]] as [number, number][]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let n = 0;
    let start = 0;
    let k = 0;
    for (const [tt, d] of marks) {
      if (n === 0 && d > 0) start = tt;
      n += d;
      if (n === 0 && tt - start > 1e-6) out.push({ id: `f${k++}`, lane: 'fetch', t0: start, t1: tt, kind: 'data' });
    }
    r.workerSegs.forEach((s, i) => {
      if (s.worker < shown) out.push({ id: `w${i}`, lane: `w${s.worker}`, t0: s.t0, t1: s.t1, kind: WS_KIND[s.state], label: WS_LABEL[s.state], title: `worker ${s.worker} ${WS_LABEL[s.state]} batch ${s.batch}: ${num(s.t0, 0)}–${num(s.t1, 0)} ms` });
    });
    r.h2dSegs.forEach((s, i) => out.push({ id: `h${i}`, lane: 'h2d', t0: s.t0, t1: s.t1, kind: 'data', title: `H2D batch ${s.batch}: ${num(s.t0, 0)}–${num(s.t1, 0)} ms` }));
    r.gpuSegs.forEach((s, i) =>
      out.push({ id: `g${i}`, lane: 'gpu', t0: s.t0, t1: s.t1, kind: s.state === 'compute' ? 'compute' : 'wait', label: s.state === 'compute' ? String(s.step) : s.state === 'h2d' ? 'h2d' : s.explain?.cause, title: `GPU ${s.state}${s.explain ? ` (${s.explain.cause})` : ''} step ${s.step}: ${num(s.t0, 0)}–${num(s.t1, 0)} ms` }),
    );
    const ls = [{ id: 'fetch', label: t(c.laneFetch) }, ...Array.from({ length: shown }, (_, i) => ({ id: `w${i}`, label: `worker ${i}` })), { id: 'h2d', label: t(c.laneH2d) }, { id: 'gpu', label: t(c.laneGpu) }];
    return { segs: out, lanes: ls };
  }, [r, shown, t]);

  const cursor = (pb.i / FRAMES) * r.tEnd;
  const qAt = useMemo(() => {
    let d = 0;
    for (const [tt, v] of r.queue) {
      if (tt > cursor) break;
      d = v;
    }
    return d;
  }, [r, cursor]);
  const gAt = r.gpuSegs.find((s) => cursor >= s.t0 && cursor < s.t1) ?? r.gpuSegs[r.gpuSegs.length - 1];

  const v = verdict(r);
  const wait = dataWaitMs(r);
  const lastEx = r.gpuSegs.filter((s) => s.explain && s.explain.cause !== 'startup').pop()?.explain ?? r.gpuSegs.find((s) => s.explain)?.explain;
  const workerTotal = Object.values(r.workerMs).reduce((a, b) => a + b, 0);
  const vars = {
    busy: pct(r.gpuBusyFraction),
    sps: num(r.steadyStepsPerSec),
    dem: num(r.capacity.demandPerSec),
    wait: num(wait, 0),
    a: num(lastEx?.meanRequestMs ?? 0, 0),
    b: num(lastEx?.meanTransferMs ?? 0, 0),
    d: num(lastEx?.meanDecodeMs ?? 0, 0),
    ab: num((lastEx?.meanRequestMs ?? 0) + (lastEx?.meanTransferMs ?? 0) + (lastEx?.meanCacheMs ?? 0), 0),
    sd: num(lastEx?.decodeSlowdown ?? 1),
    cpu: pct(r.cpuUtil),
    est: num(r.capacity.estimatePerSec),
    p95: num(r.p95StepMs, 0),
    mean: num(r.meanStepMs, 0),
    q: num(r.meanQueue, 1),
    cap: rc.capacity,
    cap2,
    blocked: pct(workerTotal > 0 ? r.workerMs.blocked / workerTotal : 0),
    w: rc.workers,
    w2,
    sps2: num(moreWorkers.steadyStepsPerSec),
    sps3: num(moreBuffer.steadyStepsPerSec),
    wait3: num(dataWaitMs(moreBuffer), 0),
    peak: moreBuffer.peakQueue,
    m: num(r.hostMemMB / 1024, 1),
    m2: num(moreWorkers.hostMemMB / 1024, 1),
    bw: num(r.capacity.bounds.workers),
    b2: num(moreWorkers.capacity.boundPerSec),
  };
  const starving = v === 'fetch' || v === 'decode' || v === 'burst';
  const gain = r.steadyStepsPerSec > 0 ? moreWorkers.steadyStepsPerSec / r.steadyStepsPerSec - 1 : 0;
  const limitAfter = moreWorkers.capacity.binding;

  const selSeg = sel?.startsWith('g') ? r.gpuSegs[Number(sel.slice(1))] : undefined;
  const selWorker = sel?.startsWith('w') ? r.workerSegs[Number(sel.slice(1))] : undefined;
  const inspector = (() => {
    if (selSeg) return <WaitInspector seg={selSeg} pinned={rc.pinned} h2d={rc.h2dMs} />;
    if (selWorker) return <KV rows={[[t(c.segWorker, { w: selWorker.worker, s: WS_LABEL[selWorker.state], b: selWorker.batch }), `${num(selWorker.t0, 0)}–${num(selWorker.t1, 0)} ms`], [t(c.dur), `${num(selWorker.t1 - selWorker.t0, 1)} ms`]]} />;
    return <p className="muted">{t(c.inspNone)}</p>;
  })();

  return (
    <LabFrame
      id="c.feed"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4, c.a5]}
      config={lab}
      onReset={() => setSel(null)}
      playback={pb}
      playbackLabel={t(c.pos, { t: num(cursor, 0), q: qAt, g: gAt ? (gAt.state === 'wait_data' ? `wait (${gAt.explain?.cause ?? ''})` : gAt.state) : '–' })}
      controls={
        <>
          <h4>{t(c.gStorage)}</h4>
          <NumField label={t(c.lat)} value={cfg.lat} min={1} max={200} unit="ms" onChange={(x) => set({ lat: x })} testId="fd-lat" />
          <NumField label={t(c.req)} value={cfg.req} min={1} max={64} onChange={(x) => set({ req: x })} hint={t(c.reqHint)} testId="fd-req" />
          <NumField label={t(c.jitter)} value={cfg.jitter} min={0} max={1} step={0.05} onChange={(x) => set({ jitter: x })} hint={t(c.jitterHint)} testId="fd-jitter" />
          <NumField label={t(c.bw)} value={cfg.bw} min={10} max={2000} step={10} unit="MB/s" onChange={(x) => set({ bw: x })} testId="fd-bw" />
          <NumField label={t(c.mb)} value={cfg.mb} min={1} max={128} unit="MB" onChange={(x) => set({ mb: x })} />
          <NumField label={t(c.limit)} value={cfg.limit} min={1} max={64} onChange={(x) => set({ limit: x })} testId="fd-limit" />
          <NumField label={t(c.hit)} value={cfg.hit} min={0} max={1} step={0.05} onChange={(x) => set({ hit: x })} testId="fd-hit" />
          <h4>{t(c.gCpu)}</h4>
          <NumField label={t(c.workers)} value={cfg.workers} min={1} max={32} onChange={(x) => set({ workers: x })} testId="fd-workers" />
          <NumField label={t(c.cores)} value={cfg.cores} min={1} max={64} onChange={(x) => set({ cores: x })} testId="fd-cores" />
          <NumField label={t(c.decode)} value={cfg.decode} min={5} max={1000} step={5} unit="ms" onChange={(x) => set({ decode: x })} testId="fd-decode" />
          <h4>{t(c.gQueue)}</h4>
          <NumField label={t(c.cap)} value={cfg.cap} min={1} max={64} onChange={(x) => set({ cap: x })} testId="fd-cap" />
          <Toggle label={t(c.pinned)} checked={cfg.pinned} onChange={(x) => set({ pinned: x })} testId="fd-pinned" />
          <NumField label={t(c.h2d)} value={cfg.h2d} min={0} max={100} unit="ms" onChange={(x) => set({ h2d: x })} testId="fd-h2d" />
          <NumField label={t(c.step)} value={cfg.step} min={10} max={1000} step={10} unit="ms" onChange={(x) => set({ step: x })} testId="fd-step" />
          <h4>{t(c.gRun)}</h4>
          <NumField label={t(c.steps)} value={cfg.steps} min={20} max={200} step={10} onChange={(x) => set({ steps: x })} />
          <NumField label={t(c.replicas)} value={cfg.replicas} min={1} max={4} onChange={(x) => set({ replicas: x, replica: 0 })} testId="fd-replicas" />
          {cfg.replicas > 1 && (
            <>
              <Toggle label={t(c.skew)} checked={cfg.skew} onChange={(x) => set({ skew: x })} testId="fd-skew" />
              <Segmented label={t(c.replica)} value={ri} onChange={(x) => { set({ replica: x }); setSel(null); }} options={rr.replicas.map((x) => ({ value: x.replica, label: `r${x.replica}` }))} testId="fd-replica" />
            </>
          )}
          <NumField label={t(ui.seed)} value={cfg.seed} min={1} max={9999} onChange={(x) => set({ seed: x })} testId="fd-seed" />
        </>
      }
      inspector={inspector}
      result={
        <div data-testid="fd-result">
          <p data-testid="fd-verdict" data-verdict={v}>
            <Rich s={v === 'fetch' ? c.rFetch : v === 'decode' ? c.rDecode : v === 'burst' ? c.rBurst : c.rOk} vars={vars} />
          </p>
          <p data-testid="fd-workers-whatif">
            {w2 === rc.workers ? (
              <Rich s={c.wMax} />
            ) : !starving ? (
              <Rich s={c.wNoNeed} vars={vars} />
            ) : gain > 0.05 ? (
              <Rich s={c.wHelp} vars={vars} />
            ) : (
              <Rich s={c.wNoHelp} vars={{ ...vars, why: t(c.why[limitAfter]), b: vars.b2 }} />
            )}
          </p>
          {starving && cap2 !== rc.capacity && (
            <p data-testid="fd-buffer-whatif">
              <Rich s={dataWaitMs(moreBuffer) < wait * 0.5 ? c.bAbsorb : c.bSame} vars={vars} />
            </p>
          )}
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sRate)} value={num(r.steadyStepsPerSec)} unit="steps/s" note={t(c.sDemand, { d: num(r.capacity.demandPerSec) })} tone={starving ? 'bad' : 'good'} testId="fd-rate" />
        <Stat label={t(c.sBusy)} value={pct(r.gpuBusyFraction)} tone={r.gpuBusyFraction < 0.9 ? 'warn' : 'good'} testId="fd-busy" />
        <Stat label={t(c.sBound)} value={`${num(r.capacity.boundPerSec)} / ${num(r.capacity.estimatePerSec)}`} unit="batches/s" note={t(c.why[r.capacity.binding])} testId="fd-bound" />
        <Stat label={t(c.sProd)} value={`${num(r.producedPerSec)} / ${num(r.consumedPerSec)}`} unit="batches/s" testId="fd-prod" />
        <Stat label={t(c.sStep)} value={`${num(r.meanStepMs, 0)} / ${num(r.p95StepMs, 0)}`} unit="ms" testId="fd-steptime" />
        <Stat label={t(c.sQueue)} value={`${num(r.meanQueue, 1)} / ${r.peakQueue} / ${rc.capacity}`} testId="fd-queue" />
        <Stat label={t(c.sMem)} value={num(r.hostMemMB / 1024, 1)} unit="GiB" testId="fd-mem" />
        <Stat label={t(c.sHits)} value={`${r.cacheHits} / ${r.batchesStarted}`} testId="fd-hits" />
      </Stats>
      {r.truncated && <Callout tone="warn">{t(c.truncated, { n: r.stepsCompleted })}</Callout>}
      <h4>{t(c.tl, { r: ri })}</h4>
      <Legend kinds={['data', 'compute', 'wait']} />
      <Timeline lanes={lanes} segs={segs} tMax={r.tEnd} unit="ms" cursor={cursor} selected={sel} onSelect={setSel} testId="fd-timeline" ariaLabel={t(c.tlAria)} />
      {rc.workers > shown && <p className="muted">{t(c.moreWorkers, { n: shown, w: rc.workers })}</p>}
      {(() => {
        const waits = r.gpuSegs.map((g, i) => ({ g, i })).filter((x) => x.g.state !== 'compute').slice(0, 8);
        return waits.length > 0 ? (
          <div data-testid="fd-waits">
            <DataTable
              compact
              caption={t(c.waitTable, { n: waits.length })}
              head={['t0 (ms)', 'ms', 'step', 'cause', '']}
              rows={waits.map(({ g, i }) => [
                num(g.t0, 0),
                num(g.t1 - g.t0, 1),
                g.step,
                g.state === 'h2d' ? 'h2d' : (g.explain?.cause ?? ''),
                <button key={i} type="button" className="btn" onClick={() => setSel(`g${i}`)} aria-pressed={sel === `g${i}`} data-testid={`fd-wait-${i}`}>
                  {t(c.waitOpen)}
                </button>,
              ])}
            />
          </div>
        ) : null;
      })()}
      <h4>{t(c.qChart)}</h4>
      <LineChart series={[{ name: t(c.qChart), points: r.queue, kind: 'data', step: true }]} xLabel="ms" yLabel={t(c.qY)} cursorX={cursor} yMax={Math.max(rc.capacity, 1) * 1.1} hLines={[{ y: rc.capacity, label: t(c.qCap) }]} height={180} testId="fd-qchart" ariaLabel={t(c.qChart)} />
      <h4>{t(c.gpuTime)}</h4>
      <StackBar
        testId="fd-gputime"
        format={(x) => num(x, 0)}
        parts={[
          { label: t(c.compute), value: r.gpuBusyFraction * r.tEnd, kind: 'compute' },
          { label: t(c.h2dWait), value: r.gpuH2dMs, kind: 'data' },
          { label: t(c.wStartup), value: r.waitMsByCause.startup, kind: 'wait', hatch: true },
          { label: t(c.wFetch), value: r.waitMsByCause.fetch, kind: 'wait', hatch: true },
          { label: t(c.wDecode), value: r.waitMsByCause.decode, kind: 'wait', hatch: true },
          { label: t(c.wBurst), value: r.waitMsByCause.burst, kind: 'wait', hatch: true },
        ]}
      />
      {cfg.replicas > 1 && (
        <>
          <DataTable
            compact
            caption={t(c.repTable, { s: num(rr.syncStepsPerSec) })}
            head={['replica', 'steps/s', t(c.sBusy), `${t(c.wFetch)} / ${t(c.wDecode)} / ${t(c.wBurst)} (ms)`, 'verdict']}
            rows={rr.replicas.map((x) => [`r${x.replica}${x.replica === rr.slowest ? ' ◂' : ''}`, num(x.result.steadyStepsPerSec), pct(x.result.gpuBusyFraction), `${num(x.result.waitMsByCause.fetch, 0)} / ${num(x.result.waitMsByCause.decode, 0)} / ${num(x.result.waitMsByCause.burst, 0)}`, verdict(x.result)])}
          />
          <Callout tone="info" testId="fd-replica-note">
            <Rich s={c.repNote} vars={{ r: rr.slowest }} />
          </Callout>
        </>
      )}
    </LabFrame>
  );
}

function WaitInspector({ seg, pinned, h2d }: { seg: GpuSeg; pinned: boolean; h2d: number }) {
  const t = useT();
  const when = `${num(seg.t0, 0)}–${num(seg.t1, 0)} ms (${num(seg.t1 - seg.t0, 1)} ms) · step ${seg.step}`;
  if (seg.state === 'compute') return <KV rows={[[t(c.kWhen), when], ['GPU', t(c.notWait)]]} />;
  if (seg.state === 'h2d')
    return (
      <div data-testid="fd-explain" data-cause="h2d">
        <strong>{t(c.explainTitle)}</strong>
        <KV rows={[[t(c.kWhen), when], [t(c.kDep), t(c.depH2d)], [t(c.kCat), t(c.catData)], [t(c.kObs), t(c.obsH2d, { p: pinned ? 'on' : 'off', h: num(h2d, 0) })], [t(c.kRule), t(c.ruleH2d)]]} />
      </div>
    );
  const e = seg.explain!;
  const sv = { sa: num(e.requestSlowdown), sb: num(e.transferSlowdown), sd: num(e.decodeSlowdown) };
  return (
    <div data-testid="fd-explain" data-cause={e.cause}>
      <strong>{t(c.explainTitle)}</strong>
      <KV
        rows={[
          [t(c.kWhen), when],
          [t(c.kDep), t(CAUSE_DEP[e.cause])],
          [t(c.kCat), t(c.catData)],
          [
            t(c.kObs),
            <ul key="o" style={{ margin: 0, paddingLeft: '1.1em' }}>
              <li>{t(c.obsQueue, { q: e.queueDepth })}</li>
              <li>{t(c.obsWorkers, { a: e.workersNow.request, b: e.workersNow.transfer, d: e.workersNow.decode, e: e.workersNow.blocked })}</li>
              {e.observedBatches > 0 && <li>{t(c.obsPhase, { n: e.observedBatches, a: num(e.meanRequestMs, 0), b: num(e.meanTransferMs, 0), d: num(e.meanDecodeMs, 0), ...sv })}</li>}
              {e.observedBatches > 0 && <li>{t(c.obsPotential, { p: num(e.potentialPerSec), dem: num(e.demandPerSec) })}</li>}
            </ul>,
          ],
          [t(c.kRule), t(CAUSE_RULE[e.cause], sv)],
        ]}
      />
    </div>
  );
}
