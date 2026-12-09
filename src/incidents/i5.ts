import { l, num, type L } from '@/app/i18n';
import { simulateTimeline, TIMELINE_DEFAULTS, type TimelineInput, type TimelineResult } from '@/engine/timeline';
import type { IncidentDef, Metric, Outcome } from './types';

/** Faulty configuration: storage reads on rank 2 take three times longer; everything else is healthy. */
const FAULT: TimelineInput = { ...TIMELINE_DEFAULTS, ranks: 4, steps: 8, slowCause: 'data', slowRank: 2, slowFactor: 3, jitter: 0.1, overlap: 0.5, seed: 7 };
const SLOW = FAULT.slowRank;
/** Reference run without the fault; the rule compares against it. */
const healthy = () => simulateTimeline({ ...FAULT, slowCause: 'none' });

const ms = (x: number) => `${num(x, 1)} ms`;
const others = (r: TimelineResult) => r.perRank.filter((p) => p.rank !== SLOW);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const ratio = (r: TimelineResult) => (r.commNominalPerStep > 0 ? r.commPerStep / r.commNominalPerStep : 1);

/** Transparent rule over simulated metrics. */
function isResolved(r: TimelineResult, h: TimelineResult): boolean {
  return r.syncWaitPerStep < 0.05 * r.p50 && r.p50 <= 1.1 * h.p50;
}

function outcome(cfg: TimelineInput, note: L): Outcome {
  const r = simulateTimeline(cfg);
  const h = healthy();
  const ok = isResolved(r, h);
  const metrics: Metric[] = [
    { label: l('Optimizer-step time p50', 'Optimizer-step time p50'), value: `${ms(r.p50)} (ref ${ms(h.p50)})`, tone: r.p50 <= 1.1 * h.p50 ? 'good' : 'bad' },
    { label: l('tokens/s（slots）', 'tokens/s (slots)'), value: num(r.tokensPerSec, 0), tone: ok ? 'good' : 'warn' },
    { label: l('rank 0/1/3 的同步等待 / step', 'Sync wait on ranks 0/1/3 per step'), value: ms(r.syncWaitPerStep), tone: r.syncWaitPerStep < 0.05 * r.p50 ? 'good' : 'bad' },
    { label: l(`rank ${SLOW} 的 data wait / step`, `Data wait on rank ${SLOW} per step`), value: ms(r.perRank[SLOW].dataWait / r.stepsRun), tone: r.perRank[SLOW].dataWait / r.stepsRun < 1 ? 'good' : 'bad' },
    { label: l('暴露的通信 / step', 'Exposed communication per step'), value: ms(r.exposedCommPerStep) },
    { label: l('Collective 实测 ÷ 按带宽推算', 'Collective observed ÷ predicted from bandwidth'), value: num(ratio(r), 2), tone: ratio(r) > 1.01 ? 'bad' : 'good' },
  ];
  return { metrics, resolved: ok, note };
}

export const incident: IncidentDef = {
  id: 'i5',
  n: 5,
  title: l('一个 rank 变慢，其他 rank 在同步点等待', 'One rank is slow; the others wait at the synchronisation point'),
  chapters: ['c08', 'c10'],
  panel: 'f.timeline',
  symptom: [
    l('4 个 DP replica 的训练作业，tokens/s 比上周低了约四分之一。没有报错，没有 OOM，loss 曲线正常。', 'A training job with 4 DP replicas runs at about three quarters of last week\'s tokens/s. No errors, no OOM, the loss curve looks normal.'),
    l('Profiler 显示 rank 0、1、3 有相当一部分时间停在梯度 all-reduce 的调用里。有人在频道里说：「卡在 all-reduce 上，肯定是网络，申请升级带宽吧。」', 'The profiler shows ranks 0, 1 and 3 spending a good part of their time inside the gradient all-reduce call. Someone in the channel says: "It is stuck in all-reduce, so it must be the network — let us ask for a bandwidth upgrade."'),
    l('下面的数字全部来自 Rank 时间线的离散事件模型（教学模型，不是真实硬件测量）。', 'All numbers below come from the discrete-event model of the rank timeline (a teaching model, not a measurement of real hardware).'),
  ],
  baseline: () => outcome(FAULT, l(`故障配置：rank ${SLOW} 的存储读取耗时为其他 rank 的 ${FAULT.slowFactor} 倍，其余组件一致。`, `Faulty configuration: storage reads on rank ${SLOW} take ${FAULT.slowFactor}× as long as on the other ranks; everything else is identical.`)),
  evidence: () => {
    const r = simulateTimeline(FAULT);
    const h = healthy();
    const o = others(r);
    const per = (f: (p: TimelineResult['perRank'][number]) => number, digits = 1) => r.perRank.map((p) => `r${p.rank} ${num(f(p), digits)}`).join(' · ');
    return [
      {
        id: 'sync',
        label: l('每 rank 的同步等待（ms / step）', 'Synchronisation wait per rank (ms / step)'),
        value: per((p) => p.syncWait / r.stepsRun),
        key: true,
        supports: l(`等待的是 rank 0/1/3，rank ${SLOW} 自己不等：它是最后到达同步点的参与者。这说明「谁在等」，还没说明「为什么晚到」。`, `Ranks 0/1/3 wait and rank ${SLOW} does not: it is the last participant to reach the synchronisation point. This says who waits, not yet why the late one is late.`),
      },
      {
        id: 'net',
        label: l('Collective 实测耗时 ÷ 按配置带宽推算（及每 step 字节量）', 'Collective time observed ÷ predicted from configured bandwidth (and bytes per step)'),
        value: `${num(ratio(r), 2)} · ${ms(r.commPerStep)} vs ${ms(r.commNominalPerStep)} · ${num(r.input.gradBytes / 1e9, 1)} GB`,
        key: true,
        supports: l('比值为 1：字节一旦开始传，就以配置带宽传完。网络计数器正常，网络不是源头。', 'The ratio is 1: once bytes start moving they move at the configured bandwidth. The network counters are normal; the network is not the origin.'),
      },
      {
        id: 'compute',
        label: l('每 rank 的 forward + backward（ms / micro-batch）', 'Forward + backward per rank (ms / micro-batch)'),
        value: per((p) => p.computeMsPerMicro),
        key: true,
        supports: l(`各 rank 相同：rank ${SLOW} 的 GPU 没有变慢，排除降频一类的计算原因。`, `Identical on every rank: the GPU of rank ${SLOW} is not slow, which rules out throttling and other compute causes.`),
      },
      {
        id: 'datawait',
        label: l('每 rank 的 DataLoader wait（ms / step）', 'DataLoader wait per rank (ms / step)'),
        value: per((p) => p.dataWait / r.stepsRun),
        key: true,
        supports: l(`只有 rank ${SLOW} 的 GPU 在等输入。它每个 step 晚开始的这段时间，在其他 rank 上表现为同步等待加上新暴露出来的通信。`, `Only the GPU of rank ${SLOW} waits for input. The time by which it starts each step late shows up on the other ranks as synchronisation wait plus newly exposed communication.`),
      },
      {
        id: 'loader',
        label: l('每 rank 的 loader 读取 / CPU decode（ms / batch）', 'Loader read / CPU decode per rank (ms / batch)'),
        value: r.perRank.map((p) => `r${p.rank} ${num(p.loaderReadMs, 0)}/${num(p.loaderDecodeMs, 0)}`).join(' · '),
        key: true,
        supports: l(`rank ${SLOW} 的读取时间约为其他 rank 的 ${num(r.perRank[SLOW].loaderReadMs / mean(o.map((p) => p.loaderReadMs)), 1)} 倍，decode 相同：是存储读取，不是 CPU 被抢占。`, `Read time on rank ${SLOW} is about ${num(r.perRank[SLOW].loaderReadMs / mean(o.map((p) => p.loaderReadMs)), 1)}× that of the others while decode is the same: storage reads, not CPU contention.`),
      },
      {
        id: 'exposed',
        label: l('rank 0/1/3 暴露的通信（ms / step）：现在 vs 健康参考', 'Exposed communication on ranks 0/1/3 (ms / step): now vs healthy reference'),
        value: `${ms(mean(o.map((p) => p.commExposed)) / r.stepsRun)} vs ${ms(mean(others(h).map((p) => p.commExposed)) / h.stepsRun)}`,
        key: false,
        supports: l('看起来像「通信变慢了」，其实不是：collective 总时长没变。原本与这些 rank 的 backward 重叠的 bucket，现在要等慢 rank 就绪，落到了它们的 backward 之后，于是由「被遮住」变成「暴露」。', 'It looks like "communication got slower", but it did not: total collective time is unchanged. Buckets that used to overlap with these ranks\' backward now have to wait for the slow rank and land after their backward has ended, so they turn from hidden into exposed.'),
      },
      {
        id: 'busy',
        label: l('rank 0/1/3 在 all-reduce 调用内的时间占比（等待 + 传输）', 'Share of time ranks 0/1/3 spend inside the all-reduce call (wait + transfer)'),
        value: `${num((mean(o.map((p) => p.syncWait + p.commExposed)) / r.total) * 100, 1)}%`,
        key: false,
        supports: l('这就是 profiler 上看到的现象。它把「等别人就绪」和「字节在传」合在一个调用里，无法区分两者，所以不能单凭它下结论。', 'This is what the profiler shows. It lumps "waiting for others to be ready" and "bytes moving" into one call and cannot separate them, so it cannot decide the question alone.'),
      },
    ];
  },
  hypotheses: [
    { id: 'network', label: l('网络带宽不足或链路退化，all-reduce 变慢', 'Insufficient bandwidth or a degraded link makes all-reduce slow'), correct: false, feedback: l('Collective 实测 ÷ 推算 = 1，字节量也没变。时间花在 collective **开始之前**的等待上，而不是传输上。', 'Collective observed ÷ predicted = 1 and the bytes are unchanged. The time is spent waiting **before** the collective starts, not in the transfer.') },
    { id: 'gpu', label: l(`rank ${SLOW} 的 GPU 计算变慢（降频或被干扰）`, `The GPU of rank ${SLOW} computes slowly (throttling or interference)`), correct: false, feedback: l('方向对了一半：源头确实在这个 rank，但它的 forward + backward 时间与其他 rank 相同。', 'Half right: the origin is on this rank, but its forward + backward time equals that of the others.') },
    { id: 'data', label: l(`rank ${SLOW} 的数据读取变慢，它晚到同步点，其他 rank 只是在等它`, `Data reads on rank ${SLOW} are slow; it reaches the synchronisation point late and the others merely wait for it`), correct: true, feedback: l('对。只有它有 DataLoader wait，读取时间约为同伴的三倍，decode 与计算都正常，网络计数器也正常。', 'Correct. It alone has DataLoader wait, its read time is about three times its peers\', decode and compute are normal, and so are the network counters.') },
    { id: 'allloaders', label: l('所有 rank 的 DataLoader 都供给不足，需要整体加 worker', 'Every rank\'s DataLoader is starved; add workers everywhere'), correct: false, feedback: l('rank 0/1/3 的 DataLoader wait 为 0，它们的 loader 跟得上。瓶颈只在一个 rank 的读取路径上。', 'DataLoader wait on ranks 0/1/3 is 0; their loaders keep up. The bottleneck is in one rank\'s read path only.') },
  ],
  fixes: [
    {
      id: 'net',
      label: l('把所有链路带宽升级到 4 倍', 'Upgrade every link to 4× the bandwidth'),
      run: () => outcome({ ...FAULT, bandwidth: FAULT.bandwidth * 4 }, l('Collective 传输确实变短了，但各 rank 仍要等 rank 2 就绪才能开始：同步等待没有消失，step 时间仍由 rank 2 的 loader 决定。', 'Collective transfers do get shorter, but every rank still has to wait for rank 2 before they can start: the synchronisation wait remains and step time is still set by the loader of rank 2.')),
    },
    {
      id: 'overlap',
      label: l('把通信与 backward 的重叠比例调到 100%', 'Raise the share of communication overlapped with backward to 100%'),
      run: () => outcome({ ...FAULT, overlap: 1 }, l('重叠只能遮住「所有参与者都已就绪」之后的传输。慢 rank 的 bucket 没就绪，collective 无从开始，也就无从重叠。', 'Overlap can only hide transfers that happen after every participant is ready. While the slow rank\'s buckets are not ready the collective cannot start, so there is nothing to overlap.')),
    },
    {
      id: 'workers',
      label: l('给所有 rank 加 DataLoader worker（CPU decode 时间减半）', 'Add DataLoader workers on every rank (halve CPU decode time)'),
      run: () => outcome({ ...FAULT, decodeMs: FAULT.decodeMs / 2 }, l('decode 不是 rank 2 慢的那一段。它每个 batch 的生产时间有所缩短，但读取仍是三倍，仍然慢于 GPU 循环；其他 rank 本来就不缺数据。', 'Decode is not the slow part on rank 2. Its time per batch falls somewhat, but reads are still three times longer and still slower than the GPU loop; the other ranks were never short of data.')),
    },
    {
      id: 'read',
      label: l(`修复 rank ${SLOW} 的读取路径（把它的 shard 放回本地缓存，读取时间恢复正常）`, `Repair the read path of rank ${SLOW} (put its shards back on the local cache; read time returns to normal)`),
      run: () => outcome({ ...FAULT, slowFactor: 1 }, l('rank 2 的 loader 重新跑在 GPU 循环之前，它与其他 rank 同时到达同步点；同步等待消失，被挤到 backward 之后的 bucket 也重新被遮住。', 'The loader of rank 2 is again ahead of the GPU loop and the rank reaches the synchronisation point with the others; synchronisation wait disappears, and the buckets that had been pushed past backward are hidden again.')),
    },
  ],
  rule: l('判定为解决，当且仅当模拟结果同时满足：其他 rank 的同步等待 < step p50 的 5%，并且 step p50 ≤ 无故障参考运行的 1.1 倍。', 'Resolved if and only if the simulated run satisfies both: synchronisation wait on the other ranks < 5% of step p50, and step p50 ≤ 1.1 × the fault-free reference run.'),
  explanation: [
    l('同步的 data parallel 中，梯度 collective 需要**所有** rank 的输入。任何一个 rank 晚到，其余 rank 都只能停在 collective 调用里——所以「时间花在 all-reduce 里」描述的是**等待发生的位置**，不是**原因所在的位置**。', 'In synchronous data parallelism the gradient collective needs input from **every** rank. If one is late, the rest can only sit inside the collective call — so "the time is spent in all-reduce" tells you **where the waiting happens**, not **where the cause is**.'),
    l('区分两种情况要看两个量：collective 一旦开始，实际耗时与按字节量 ÷ 带宽推算的是否一致（网络是否正常）；以及每个 rank 到达同步点之前的分段时间（data wait、H2D、forward、backward）谁与同伴不同。', 'Two quantities separate the cases: once a collective has started, does its duration match bytes ÷ bandwidth (is the network normal); and which rank differs from its peers in the segments before the synchronisation point (data wait, H2D, forward, backward).'),
    l('这里 rank 2 的 forward/backward 正常、decode 正常，只有存储读取变慢，于是它的 loader 每个 batch 的生产时间超过了 GPU 循环，GPU 开始等数据；这段 data wait 在其他三个 rank 上表现为同步等待和新暴露的通信。整个作业的吞吐由最慢的那个 loader 决定。', 'Here forward/backward and decode on rank 2 are normal and only storage reads are slow, so its loader needs longer per batch than the GPU loop and the GPU starts waiting for data; that data wait shows up on the other three ranks as synchronisation wait and newly exposed communication. The throughput of the whole job is set by the slowest loader.'),
    l('升级网络并非毫无效果——暴露的通信会变短——但它没有触及 critical path：critical path 绝大部分是 rank 2 的 loader 生产时间。', 'The network upgrade is not without effect — exposed communication does shrink — but it does not touch the critical path, most of which is loader production time on rank 2.'),
  ],
  nextMetric: l('rank 2 所在节点的存储读延迟分位数（p50 / p95）与缓存命中率，对比其 loader worker 的 CPU 利用率：读延迟高而 CPU 空闲 → 读取路径；CPU 饱和而读延迟正常 → CPU 争用。再加上每条链路的重传 / 错误计数，以正面排除网络。', 'Storage read-latency percentiles (p50 / p95) and cache hit rate on the node of rank 2, against the CPU utilisation of its loader workers: slow reads with idle CPU → the read path; saturated CPU with normal reads → CPU contention. Add per-link retransmit / error counters to rule the network out positively.'),
  reference: l('其他 rank 停在 all-reduce 里只说明它们在等，不说明网络有问题。证据链：(1) collective 实测耗时与按带宽推算一致，字节量不变 → 网络正常；(2) 同步等待只出现在 rank 0/1/3，rank 2 不等 → rank 2 是最后到达者；(3) 各 rank forward/backward 相同 → 不是计算；(4) 只有 rank 2 有 DataLoader wait，且读取时间约为同伴三倍而 decode 相同 → 上游原因是该 rank 的存储读取。修复应针对这条读取路径；升级带宽、提高重叠或全体加 worker 都不改变 critical path。', 'Other ranks sitting in all-reduce shows that they wait, not that the network is at fault. Chain of evidence: (1) collective time matches the bandwidth prediction and bytes are unchanged → the network is normal; (2) synchronisation wait appears on ranks 0/1/3 only → rank 2 is the last to arrive; (3) forward/backward is the same on every rank → not compute; (4) only rank 2 has DataLoader wait, with reads about three times its peers\' and equal decode → the upstream cause is that rank\'s storage reads. The fix has to address that read path; more bandwidth, more overlap or more workers everywhere leave the critical path unchanged.'),
};
