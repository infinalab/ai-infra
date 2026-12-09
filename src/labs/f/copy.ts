import { l, num, type L, type Vars } from '@/app/i18n';
import type { Observation, SegType, SlowCause, UpstreamCause, WaitCategory, WaitExplanation } from '@/engine/timeline';

/** Copy shared by the rank-timeline panel and incident i5, so both explain a wait in the same words. */

export const segName: Record<SegType, L> = {
  data_wait: l('等数据（DataLoader wait）', 'Data wait (DataLoader)'),
  h2d: l('H2D 拷贝', 'H2D copy'),
  fwd: l('Forward', 'Forward'),
  bwd: l('Backward', 'Backward'),
  comm_exposed: l('暴露的通信（GPU 空等 collective 完成）', 'Exposed communication (GPU idle until the collective finishes)'),
  sync_wait: l('同步等待（等 collective 开始）', 'Synchronisation wait (collective cannot start yet)'),
  opt: l('Optimizer step', 'Optimizer step'),
  ckpt_barrier: l('等 checkpoint barrier', 'Wait for the checkpoint barrier'),
  ckpt: l('Checkpoint 暂停', 'Checkpoint pause'),
  link: l('Collective 传输（链路）', 'Collective transfer (link)'),
};

export const segShort: Record<SegType, string> = { data_wait: 'data', h2d: 'H2D', fwd: 'F', bwd: 'B', comm_exposed: 'comm', sync_wait: 'sync', opt: 'opt', ckpt_barrier: 'barrier', ckpt: 'ckpt', link: 'b' };

export const categoryName: Record<WaitCategory, L> = {
  data: l('数据', 'Data'),
  memory: l('内存', 'Memory'),
  communication: l('通信', 'Communication'),
  synchronisation: l('同步', 'Synchronisation'),
  resource: l('资源', 'Resource'),
  checkpoint: l('Checkpoint', 'Checkpoint'),
};

export const causeName: Record<UpstreamCause, L> = {
  'data-read': l('该 rank 的存储读取变慢（data stall）', "that rank's storage reads are slow (data stall)"),
  cpu: l('该 rank 的 CPU 侧工作变慢（decode / H2D，被抢占）', "that rank's CPU-side work is slow (decode / H2D, contention)"),
  compute: l('该 rank 的 forward / backward 变慢（如降频）', "that rank's forward / backward is slow (e.g. throttling)"),
  network: l('该 rank 的链路变慢，collective 本身被拖慢', "that rank's link is slow, so the collective itself is slow"),
  'loader-rate': l('loader 产出一个 batch 的时间长于 GPU 循环（各 rank 相同）', 'the loader needs longer per batch than the GPU loop (same on every rank)'),
  'comm-volume': l('网络符合配置；只是这部分传输没有被 backward 遮住', 'the network behaves as configured; this part of the transfer is simply not hidden behind backward'),
  checkpoint: l('正在同步写 checkpoint', 'a synchronous checkpoint is being written'),
  jitter: l('rank 之间的小幅抖动，没有单一组件明显负责', 'small rank-to-rank jitter; no single component stands out'),
};

export const slowCauseName: Record<SlowCause, L> = {
  none: l('无', 'None'),
  data: l('存储读取卡顿', 'Storage read stall'),
  cpu: l('CPU 被抢占', 'CPU contention'),
  compute: l('计算降频', 'Compute throttling'),
  network: l('链路降速', 'Degraded link'),
};

export const obsLabel: Record<Observation['key'], L> = {
  dataWaitMs: l('本 step 的 data wait', 'Data wait in this step'),
  loaderReadMs: l('loader 读取时间', 'Loader read time'),
  loaderDecodeMs: l('loader CPU decode 时间', 'Loader CPU decode time'),
  loaderMs: l('loader 产出一个 batch', 'Loader time per batch'),
  h2dMs: l('H2D 时间', 'H2D time'),
  computeMs: l('forward + backward', 'Forward + backward'),
  lateStartMs: l('本 step 开始时刻', 'Start of this step'),
  collectiveMs: l('该 collective 实际耗时', 'Collective time, observed'),
  collectiveNominalMs: l('该 collective 标称耗时', 'Collective time, nominal'),
  linkBandwidth: l('最慢链路带宽', 'Slowest link bandwidth'),
  gpuLoopMs: l('GPU 循环（H2D + F + B）', 'GPU loop (H2D + F + B)'),
  checkpointMs: l('checkpoint 写入时间', 'Checkpoint write time'),
  optReadyMs: l('optimizer step 完成时刻', 'Optimizer step finished at'),
};

/** Format one observation as "rank 2: 191 ms (peers 62 ms)". */
export function obsText(o: Observation, lang: 'zh' | 'en'): string {
  const unit = o.key === 'linkBandwidth' ? ' GB/s' : ' ms';
  const v = o.key === 'linkBandwidth' ? num(o.value / 1e9, 1) : num(o.value, 1);
  const p = o.peer === undefined ? '' : o.key === 'linkBandwidth' ? num(o.peer / 1e9, 1) : num(o.peer, 1);
  const who = o.rank >= 0 ? `rank ${o.rank}: ` : '';
  const peerWord = o.key === 'collectiveMs' ? (lang === 'zh' ? '按配置带宽应为' : 'configured bandwidth gives') : o.key === 'optReadyMs' ? (lang === 'zh' ? '本 rank' : 'this rank') : lang === 'zh' ? '其他 rank 中位数' : 'peer median';
  return `${who}${v}${unit}${o.peer === undefined ? '' : ` (${peerWord} ${p}${unit})`}`;
}

/** Q1: which dependency is the rank waiting for? */
export function dependencyText(e: WaitExplanation): { s: L; vars: Vars } {
  const vars: Vars = { rank: e.rank, step: e.step, bucket: e.bucket ?? 0, blocker: e.blockerRank };
  switch (e.dependency) {
    case 'loader-batch':
      return { s: l('rank {rank} 的 GPU 已空闲，在等自己的 loader 交出下一个 batch。', 'The GPU of rank {rank} is free and waits for its own loader to hand over the next batch.'), vars };
    case 'collective-start':
      return { s: l('rank {rank} 的梯度 bucket {bucket} 已就绪，但 collective 要等**所有**参与者就绪才能开始；最后就绪的是 **rank {blocker}**。', 'Gradient bucket {bucket} of rank {rank} is ready, but the collective starts only when **every** participant is ready; the last one is **rank {blocker}**.'), vars };
    case 'collective-transfer':
      return { s: l('rank {rank} 的 backward 已结束，optimizer 要等 bucket {bucket} 的 collective 传输完成。', 'Backward on rank {rank} has ended; the optimizer needs the collective for bucket {bucket} to finish.'), vars };
    case 'checkpoint-barrier':
      return { s: l('rank {rank} 已完成 optimizer step，在等所有 rank 到达 checkpoint barrier；最后到达的是 **rank {blocker}**。', 'Rank {rank} has finished its optimizer step and waits for all ranks to reach the checkpoint barrier; the last one is **rank {blocker}**.'), vars };
    default:
      return { s: l('所有 rank 暂停，等 rank {blocker} 把这一逻辑快照写完。', 'All ranks pause until rank {blocker} has written this logical snapshot.'), vars };
  }
}

/** Q4: which extra metric rules out the alternative? */
export const ruleOutText: Record<WaitExplanation['ruleOutMetric'], L> = {
  'link-counters': l('查看每条链路的吞吐、重传与错误计数，以及 collective 的实际耗时与按带宽推算的耗时之比。若该比值为 1 且计数正常，网络不是源头。', 'Look at per-link throughput, retransmit and error counters, and at the ratio of observed collective time to the time the bandwidth predicts. If the ratio is 1 and the counters are clean, the network is not the origin.'),
  'storage-latency-vs-worker-cpu': l('对比该 rank 的存储读延迟（p95）与 loader worker 的 CPU 利用率 / run-queue 长度：读延迟高而 CPU 闲 → 读取；CPU 满而读延迟正常 → CPU。', "Compare that rank's storage read latency (p95) with its loader workers' CPU utilisation / run-queue length: slow reads with idle CPU → reads; saturated CPU with normal reads → CPU."),
  'per-rank-compute-time': l('对比各 rank 的 forward / backward 时间；若相同，则差异来自 step 之前（数据或上一步）。', 'Compare forward / backward time per rank; if they match, the difference comes from before the step (data or the previous step).'),
  'per-rank-data-wait': l('对比各 rank 的 DataLoader wait。', 'Compare DataLoader wait per rank.'),
  'checkpoint-write-throughput': l('查看 checkpoint 写入吞吐与大小；若暂停远长于 大小 ÷ 吞吐，再看存储端排队。', 'Look at checkpoint size and write throughput; if the pause is much longer than size ÷ throughput, look at queueing on the storage side.'),
  'gpu-clock-temperature': l('查看该 rank 的 GPU 时钟频率与温度。', "Look at that rank's GPU clock frequency and temperature."),
};

/** One-sentence conclusion for a wait. */
export function conclusionText(e: WaitExplanation): { s: L; vars: Vars } {
  const vars: Vars = { rank: e.rank, blocker: e.blockerRank, ms: num(e.durationMs, 1) };
  if (e.dependency === 'collective-start')
    return { s: l('这 {ms} ms 是**同步等待**，不是网络慢：链路空闲、collective 尚未开始。要追的是 rank {blocker} 为什么晚到。', 'These {ms} ms are **synchronisation wait**, not a slow network: the link is idle and the collective has not started. The question is why rank {blocker} arrived late.'), vars };
  if (e.dependency === 'collective-transfer' && e.upstream === 'network')
    return { s: l('这 {ms} ms 字节确实在传输，而且比配置带宽应有的更慢：源头在 rank {blocker} 的链路。', 'During these {ms} ms bytes are moving, and more slowly than the configured bandwidth allows: the origin is the link of rank {blocker}.'), vars };
  if (e.dependency === 'collective-transfer') return { s: l('这 {ms} ms 字节在按配置速度传输；它之所以可见，是因为没有与 backward 重叠。', 'During these {ms} ms bytes move at the configured speed; the time is visible because it does not overlap with backward.'), vars };
  if (e.dependency === 'loader-batch') return { s: l('这 {ms} ms GPU 在等输入：loader 产出一个 batch 的时间超过了 GPU 消耗一个 batch 的时间。', 'For these {ms} ms the GPU waits for input: the loader takes longer to produce a batch than the GPU takes to consume one.'), vars };
  return { s: l('这 {ms} ms 属于 checkpoint：训练被同步暂停。', 'These {ms} ms belong to the checkpoint: training is paused synchronously.'), vars };
}
