import { useMemo, useState, type CSSProperties } from 'react';
import { l, num, useT } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import {
  accumulateGradients,
  accumulationTime,
  allGather,
  allReduce,
  bucketSchedule,
  gradientScale,
  reduceScatter,
  ringAllReduce,
  ringTimeEstimate,
  runCollective,
  seededArrays,
  unevenTokenLoss,
  type CollectiveCall,
  type ParamSpec,
} from '@/engine/collectives';
import { Callout, DataTable, Kind, Legend, NumField, Rich, Segmented, Stat, Stats, Toggle } from '@/ui/basic';
import { Timeline, type Seg } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';

const RANKS = 4;
const N = 4;
const DEF = seededArrays(7, RANKS, N);
const cell = (r: number, i: number) => numF(-99, 99, DEF[r][i], true);

const SCHEMA = {
  view: enumF(['values', 'ring', 'grad', 'late', 'buckets'] as const, 'values'),
  kind: enumF(['all_reduce', 'all_gather', 'reduce_scatter'] as const, 'all_reduce'),
  op: enumF(['sum', 'min', 'max'] as const, 'sum'),
  seed: numF(1, 9999, 7, true),
  x00: cell(0, 0), x01: cell(0, 1), x02: cell(0, 2), x03: cell(0, 3),
  x10: cell(1, 0), x11: cell(1, 1), x12: cell(1, 2), x13: cell(1, 3),
  x20: cell(2, 0), x21: cell(2, 1), x22: cell(2, 2), x23: cell(2, 3),
  x30: cell(3, 0), x31: cell(3, 1), x32: cell(3, 2), x33: cell(3, 3),
  // ring time estimate
  estRanks: numF(2, 64, 8, true),
  alphaUs: numF(0, 2000, 50, true),
  msgMB: numF(1, 4000, 400, true),
  betaGBs: numF(1, 100, 10, true),
  // gradient semantics
  sync: enumF(['mean', 'sum'] as const, 'mean'),
  lossRed: enumF(['mean', 'sum'] as const, 'mean'),
  localBatch: numF(1, 64, 2, true),
  tok0: numF(1, 8192, 4000, true),
  tok1: numF(1, 8192, 3900, true),
  tok2: numF(1, 8192, 4100, true),
  tok3: numF(1, 8192, 400, true),
  m0: numF(0, 10, 2.1),
  m1: numF(0, 10, 2.0),
  m2: numF(0, 10, 2.2),
  m3: numF(0, 10, 3.6),
  // late rank
  fault: enumF(['none', 'late', 'failed'] as const, 'late'),
  lateS: numF(0, 120, 45, true),
  timeoutS: numF(5, 120, 30, true),
  // buckets and accumulation
  capMB: numF(30, 600, 180, true),
  rateGBs: numF(0.5, 20, 2),
  overlap: boolF(true),
  accum: numF(1, 16, 4, true),
  noSync: boolF(true),
};
type XKey = `x${0 | 1 | 2 | 3}${0 | 1 | 2 | 3}`;
const xk = (r: number, i: number) => `x${r}${i}` as XKey;

/** Teaching parameter list in registration order; sizes are gradient bytes of a fictional small model. */
const PARAMS: ParamSpec[] = [
  { name: 'embed', bytes: 120e6 },
  { name: 'block0', bytes: 90e6 },
  { name: 'block1', bytes: 90e6 },
  { name: 'block2', bytes: 90e6 },
  { name: 'block3', bytes: 90e6 },
  { name: 'head', bytes: 60e6 },
];
const BACKWARD_MS_PER_BYTE = 0.5e-6; // 0.5 ms per MB of gradient: a teaching constant
const ALPHA_MS = 1;

const c = {
  title: l('Collectives：四个 rank 上的小数组', 'Collectives: small arrays on four ranks'),
  intro: l('先看数值：每个 rank 贡献什么、得到什么。再看通信过程：ring 的每一步都真的在数组上执行，最终状态必须等于直接归约的结果。', 'Numbers first: what each rank contributes and receives. Then the communication: every ring step is executed on the arrays, and the final state must equal the direct reduction.'),
  view: l('视图', 'View'),
  vValues: l('数值语义', 'Numeric semantics'),
  vRing: l('Ring 步骤', 'Ring steps'),
  vGrad: l('梯度与 loss 口径', 'Gradient and loss scale'),
  vLate: l('rank 2 迟到', 'Rank 2 is late'),
  vBuckets: l('Bucket 与 overlap', 'Buckets and overlap'),
  kind: l('Collective', 'Collective'),
  op: l('归约操作', 'Reduce operation'),
  seed: l('随机种子（重新生成数组）', 'Random seed (regenerates the arrays)'),
  inputs: l('输入：每个 rank 的本地数组（可编辑）', 'Inputs: each rank\'s local array (editable)'),
  outputs: l('输出：每个 rank 得到的数组', 'Outputs: the array each rank receives'),
  rank: l('rank', 'rank'),
  identity: l('恒等式检查', 'Identity check'),
  idHolds: l('成立', 'holds'),
  idFails: l('不成立', 'does not hold'),
  idText: l('`AllGather(ReduceScatter(x)) == AllReduce(x)`（{op}）：{ok}', '`AllGather(ReduceScatter(x)) == AllReduce(x)` ({op}): {ok}'),
  meanRow: l('÷ {d}（mean）', '÷ {d} (mean)'),
  resAR: l('**AllReduce（{op}）**：每个 rank 提供 {n} 个值，每个 rank 都得到同样的 {n} 个归约值 `[{out}]`。SUM 之后是否再除以 rank 数，是调用方的归一化，不是 collective 的一部分。', '**AllReduce ({op})**: each rank provides {n} values and every rank receives the same {n} reduced values `[{out}]`. Dividing a SUM by the number of ranks afterwards is the caller\'s normalisation, not part of the collective.'),
  resAG: l('**AllGather**：每个 rank 提供 {n} 个值，每个 rank 得到 {kn} 个值，按 rank 序拼接。没有任何归约：输出变大了 {k} 倍，这就是分片参数在计算前被“取回”的方式。', '**AllGather**: each rank provides {n} values and every rank receives {kn} values concatenated in rank order. Nothing is reduced: the output is {k}× larger, which is how sharded parameters are fetched before computation.'),
  resRS: l('**ReduceScatter（{op}）**：每个 rank 提供 {n} 个值（= {k} 块 × {b}），逐元素归约后 rank i 只拿到第 i 块：`{out}`。每个 rank 只留下结果的 1/{k}——完整梯度就是这样变回分片梯度的。', '**ReduceScatter ({op})**: each rank provides {n} values (= {k} blocks × {b}); after the element-wise reduction rank i keeps only block i: `{out}`. Each rank is left with 1/{k} of the result — this is how a full gradient becomes a sharded gradient again.'),
  ringTitle: l('每个 rank 的 buffer（列 = chunk；✓ = 已归约全部 {d} 个 rank；k/{d} = 只含 k 个 rank 的贡献）', 'Buffer of each rank (column = chunk; ✓ = reduced over all {d} ranks; k/{d} = holds k ranks\' contributions)'),
  ringSends: l('这一步的传输（点击查看）', 'Transfers of this step (click to inspect)'),
  ringInit: l('初始状态：每个 rank 只有自己的数组。按“单步”开始。', 'Initial state: each rank holds only its own array. Press Step to begin.'),
  phaseInit: l('初始', 'initial'),
  phaseRS: l('reduce-scatter 阶段', 'reduce-scatter phase'),
  phaseAG: l('all-gather 阶段', 'all-gather phase'),
  ringPos: l('{phase} · 第 {s} / {t} 步', '{phase} · step {s} / {t}'),
  ringCheck: l('执行完全部 {steps} 步后的 buffer 与 AllReduce 的结果逐元素比较：{ok}', 'Buffers after all {steps} steps compared element by element with AllReduce: {ok}'),
  resRing: l('Ring：{d} 个 rank，数组切成 {d} 块。前 {h} 步每个 rank 把一块传给下家并累加（结束时 rank r 持有归约完成的第 r 块，正是 ReduceScatter 的结果）；后 {h} 步把完成的块转一圈（AllGather）。每个 rank 共发送 {sent} 个元素 = 2({d}−1)/{d} × {n}。最终状态 `[{out}]` 来自逐步执行，与直接 AllReduce 相同。', 'Ring: {d} ranks, the array cut into {d} chunks. In the first {h} steps every rank passes one chunk to its neighbour, which accumulates it (at the end rank r holds the finished chunk r — exactly ReduceScatter); in the last {h} steps the finished chunks travel round the ring (AllGather). Each rank sends {sent} elements = 2({d}−1)/{d} × {n}. The final state `[{out}]` comes from executing the steps and equals the direct AllReduce.'),
  estTitle: l('Ring 时间估算（均衡、无争用的简化条件）', 'Ring time estimate (balanced, uncontended simplification)'),
  estRanks: l('参与 rank 数 D', 'Participants D'),
  alpha: l('每轮延迟 α', 'Latency per round α'),
  msg: l('每 rank 消息大小 S', 'Message size per rank S'),
  beta: l('假设的有效速率 β', 'Assumed effective rate β'),
  estLat: l('延迟项 2(D−1)α', 'Latency term 2(D−1)α'),
  estXfer: l('传输项 2(D−1)/D·S/β', 'Transfer term 2(D−1)/D·S/β'),
  estTotal: l('t_ring', 't_ring'),
  estNote: l('这只是 ring 这一种算法在理想条件下的估算。真实通信库会按硬件和消息选择算法；链路拥塞和 overlap 也会改变时间。它不是 NCCL collective 的性能预测。', 'This estimates one algorithm, the ring, under ideal conditions. Real libraries choose algorithms by hardware and message; congestion and overlap also change timings. It is not a performance prediction for NCCL collectives.'),
  sync: l('同步后的归一化', 'Normalisation after sync'),
  syncMean: l('SUM 再 ÷ D（mean）', 'SUM then ÷ D (mean)'),
  syncSum: l('只 SUM', 'SUM only'),
  lossRed: l('本地 loss reduction', 'Local loss reduction'),
  lrMean: l('对样本取 mean', 'mean over samples'),
  lrSum: l('对样本取 sum', 'sum over samples'),
  localBatch: l('每个 rank 的本地样本数 b', 'Local samples per rank b'),
  gradTitle: l('把上面的数组当作四个 rank 的本地梯度', 'Treat the arrays above as the local gradients of four ranks'),
  gLocal: l('本地梯度 rank {r}', 'local gradient, rank {r}'),
  gSum: l('SUM AllReduce', 'SUM AllReduce'),
  gApplied: l('每个副本实际使用的梯度', 'Gradient every replica applies'),
  gScale: l('相对“全局平均 loss 的梯度”的倍数', 'Scale vs gradient of the global mean loss'),
  tokTitle: l('各 rank 有效 token 数不同时的 loss', 'Loss when ranks have different numbers of valid tokens'),
  tokens: l('rank {r} 有效 token', 'rank {r} valid tokens'),
  meanLoss: l('rank {r} 平均 loss', 'rank {r} mean loss'),
  sMoM: l('各 rank 平均 loss 的简单平均', 'Plain average of rank means'),
  sGlobal: l('全局按 token 加权的平均', 'Global token-weighted mean'),
  sGap: l('差值', 'Gap'),
  tTokens: l('有效 token', 'valid tokens'),
  tMean: l('平均 loss', 'mean loss'),
  tSum: l('loss 之和', 'loss sum'),
  tW: l('单个 token 的权重（简单平均）', 'weight of one token (plain average)'),
  tWg: l('单个 token 的权重（全局）', 'weight of one token (global)'),
  tCorr: l('修正系数 D·n_r/Σn', 'correction D·n_r/Σn'),
  resGrad: l('同步方式 **{sync}** + 本地 loss **{lr}**（b = {b}，D = {d}）：每个副本使用的梯度是“全局平均 loss 的梯度”的 **{scale}×**。SUM 还是 mean、loss 怎么 reduce、之后除不除，三者一起决定梯度尺度；倍数不为 1 时，等效 learning rate 也跟着变了。', 'Sync **{sync}** + local loss **{lr}** (b = {b}, D = {d}): every replica applies **{scale}×** the gradient of the global mean loss. SUM or mean, how the loss is reduced, and whether anything is divided afterwards decide the gradient scale together; when the factor is not 1 the effective learning rate changes with it.'),
  resTok: l('不等 token：简单平均各 rank 的平均 loss 得到 **{mom}**，全局按 token 加权是 **{glob}**，相差 {gap}。原因：rank {small} 只有 {nsmall} 个有效 token，简单平均却让它的每个 token 权重是 rank {big} 的 {ratio}×。正确做法：用一次 SUM AllReduce 汇总 `[loss_sum, token_count]`（Σloss = {tl}，Σtoken = {tt}）再相除，或等价地给每个 rank 的 loss 乘以 D·n_r/Σn。', 'Uneven tokens: averaging the per-rank mean loss gives **{mom}**, the global token-weighted mean is **{glob}**, a gap of {gap}. Why: rank {small} has only {nsmall} valid tokens, yet the plain average gives each of its tokens {ratio}× the weight of a token on rank {big}. The correct recipe: one SUM AllReduce over `[loss_sum, token_count]` (Σloss = {tl}, Σtokens = {tt}) and a division, or equivalently scale each rank\'s loss by D·n_r/Σn.'),
  fault: l('rank 2 的状态', 'State of rank 2'),
  fNone: l('正常', 'on time'),
  fLate: l('迟到', 'late'),
  fFailed: l('已失败（永不进入）', 'failed (never enters)'),
  lateS: l('rank 2 迟到时长', 'Rank 2 delay'),
  timeoutS: l('collective 超时阈值', 'Collective timeout'),
  lateTl: l('四个 rank 在同一个 AllReduce 上的时间线', 'Timeline of four ranks at the same AllReduce'),
  sStatus: l('结果', 'Outcome'),
  sOrigin: l('起因 rank', 'Origin rank'),
  sFirst: l('最先报错的 rank', 'First rank to report'),
  sFirstAt: l('最先报错时刻', 'First report at'),
  sWaited: l('其他 rank 最长等待', 'Longest wait of the others'),
  stOk: l('完成', 'completed'),
  stTimeout: l('超时中止', 'timeout, aborted'),
  stContract: l('契约不符', 'contract mismatch'),
  segCompute: l('本地计算（尚未进入 collective）', 'local work (not yet in the collective)'),
  segWait: l('已进入 collective，等待所有参与者', 'inside the collective, waiting for all participants'),
  segComm: l('数据交换', 'exchange'),
  segTimeout: l('报告 timeout', 'reports a timeout'),
  segAbort: l('到达时 group 已中止', 'arrives after the abort'),
  resLateOk: l('rank 2 晚了 {late} s，但没超过 {to} s 的阈值：collective 在 {done} s 完成，数值正确 `[{out}]`。代价是另外三个 rank 各空等约 {wait} s——日志里没有错误，只有一个变慢的 step。', 'Rank 2 was {late} s late but within the {to} s limit: the collective completed at {done} s with the correct values `[{out}]`. The cost is that the other three ranks each sat idle for about {wait} s — no error in any log, just a slow step.'),
  resLateTo: l('rank 2 {how}。rank {first} 最早进入 collective，所以它最先在 {at} s 报 timeout；rank 2 自己{self}。**最先报 timeout 的 rank 是等得最久的那个，不是出问题的那个**：这个超时只说明“有参与者没到”，既不能证明网络有故障，也不能指出是谁。要找起因，得比较各 rank 进入 collective 的时刻和它们之前在做什么。', 'Rank 2 {how}. Rank {first} entered the collective first, so it is the first to report a timeout, at {at} s; rank 2 itself {self}. **The first rank to report a timeout is the one that waited longest, not the one that went wrong**: the timeout only says that a participant did not show up. It neither proves a network fault nor names the culprit. To find the origin, compare when each rank entered the collective and what it was doing before.'),
  howLate: l('晚了 {late} s，超过 {to} s 的阈值', 'was {late} s late, beyond the {to} s limit'),
  howFailed: l('已经失败，永远不会进入 collective', 'has failed and never enters the collective'),
  selfLate: l('到达时 group 已被中止', 'arrives to find the group already aborted'),
  selfFailed: l('在这个 collective 上不会留下任何日志', 'logs nothing about this collective'),
  cap: l('Bucket 大小上限', 'Bucket size cap'),
  rate: l('假设的通信速率', 'Assumed communication rate'),
  overlap: l('bucket 就绪即开始 allreduce（与 backward 重叠）', 'Start allreduce as soon as a bucket is ready (overlap with backward)'),
  accum: l('Gradient accumulation 步数 A', 'Gradient accumulation steps A'),
  noSync: l('非最后一个 micro-batch 跳过同步（no_sync 思路）', 'Skip sync on non-final micro-batches (no_sync idea)'),
  bkTl: l('一次 backward 与各 bucket 的 allreduce', 'One backward pass and the allreduce of each bucket'),
  laneBw: l('backward', 'backward'),
  laneComm: l('allreduce', 'allreduce'),
  sBuckets: l('Bucket 数', 'Buckets'),
  sComm: l('通信总时间', 'Total communication'),
  sOver: l('被 backward 遮住的部分', 'Hidden behind backward'),
  sExposed: l('暴露的通信时间', 'Exposed communication'),
  sColl: l('每个 optimizer step 的同步次数', 'Syncs per optimizer step'),
  sStep: l('Optimizer step 时间', 'Optimizer step time'),
  accSame: l('两种方式累积出的梯度逐元素相同：{ok}（SUM 是线性的）', 'Both ways accumulate the same gradient element by element: {ok} (SUM is linear)'),
  resBk: l('{nb} 个 bucket（上限 {cap} MB，按注册顺序的逆序装入）。通信总共 {comm} ms，其中 {over} ms 发生在 backward 还在计算时，暴露出来的只有 **{exp} ms**。{ovNote} A = {a} 时每个 optimizer step 同步 {coll} 次，step 时间约 {step} ms{accNote}。', '{nb} buckets (cap {cap} MB, filled in reverse registration order). Communication totals {comm} ms, of which {over} ms happens while backward is still computing; only **{exp} ms** is exposed. {ovNote} With A = {a} there are {coll} syncs per optimizer step and the step takes about {step} ms{accNote}.'),
  ovOn: l('最后一个 bucket 要等 backward 结束才就绪，所以总有一段通信无法被遮住。', 'The last bucket is ready only when backward ends, so some communication can never be hidden.'),
  ovOff: l('没有 overlap 时所有通信都排在 backward 之后。', 'Without overlap all communication queues up after backward.'),
  accOn: l('；非最后的 micro-batch 只在本地累加梯度，不通信', '; non-final micro-batches only accumulate locally and do not communicate'),
  accOff: l('；每个 micro-batch 都同步一次，数值相同但多付了 {extra} 次通信', '; every micro-batch is synchronised, which gives the same numbers but pays for {extra} extra syncs'),
  hEntered: l('进入时刻 (s)', 'entered at (s)'),
  hWaited: l('等待 (s)', 'waited (s)'),
  hState: l('状态', 'state'),
  hReported: l('报告时刻 (s)', 'reported at (s)'),
  hParams: l('参数（按就绪顺序）', 'parameters (in ready order)'),
  hReady: l('就绪 (ms)', 'ready (ms)'),
  hShape: l('shape', 'shape'),
  rsCompleted: l('完成', 'completed'),
  rsTimedOut: l('timeout', 'timed out'),
  rsAbsent: l('未进入（已失败）', 'absent (failed)'),
  rsAfter: l('中止后才到达', 'arrived after abort'),
  tWork: l('rank {r}：本地计算到 {a} s', 'rank {r}: local work until {a} s'),
  tFailed: l('rank {r}：已失败，永不进入 collective', 'rank {r}: failed, never enters the collective'),
  tWait: l('rank {r}：在 collective 内等待 {w} s', 'rank {r}: waits {w} s inside the collective'),
  tComm: l('rank {r}：数据交换 0.4 s', 'rank {r}: exchange, 0.4 s'),
  tTimeout: l('rank {r}：{at} s 报告 timeout', 'rank {r}: reports a timeout at {at} s'),
  tAbort: l('rank {r}：{at} s 到达时 group 已中止', 'rank {r}: arrives at {at} s, after the abort'),
  recvNow: l('本步收到', 'received in this step'),
  insNone: l('点击时间线上的片段或一条传输查看细节。', 'Click a timeline segment or a transfer for details.'),
  insEvent: l('当前通信事件', 'Current communication event'),
  a1: l('四个 rank、每个 4 个整数：小到可以手算。AllReduce / AllGather / ReduceScatter 的输入输出语义依据 NCCL collectives 文档；整数求和与顺序无关，浮点求和在不同归约顺序下末位可能不同。', 'Four ranks with four integers each: small enough to check by hand. The input / output semantics of AllReduce, AllGather and ReduceScatter follow the NCCL collectives page; integer sums do not depend on order, while floating-point sums can differ in the last bits under a different reduction order.'),
  a2: l('Ring 是一种教科书算法，用来让“通信步骤”可见。NCCL 文档没有说明它使用哪种算法；不要把这里的步数或时间公式当作任何真实库的行为。', 'The ring is a textbook algorithm used to make communication steps visible. The NCCL page does not state which algorithm it uses; do not read the step count or the time formula as the behaviour of any real library.'),
  a3: l('迟到模型：collective 要等所有参与者进入才能推进；等待超过阈值的 rank 报 timeout 并中止作业。真实系统的超时机制、报错文字和先后顺序各不相同。', 'Late-rank model: a collective cannot progress until every participant has entered; a rank that waits longer than the limit reports a timeout and the job aborts. Real systems differ in watchdogs, messages and ordering.'),
  a4: l('Bucket 模型：按注册顺序的逆序装桶、单通道串行通信、通信不拖慢 backward、每 MB 梯度的 backward 时间为常数。这些是教学假设；DDP 设计说明记录的是 bucket、就绪后异步 allreduce 和求均值这三点。', 'Bucket model: buckets filled in reverse registration order, one serial channel, communication does not slow backward down, constant backward time per MB of gradient. These are teaching assumptions; what the DDP design note records is bucketing, an asynchronous allreduce once a bucket is ready, and averaging.'),
};

const mono: CSSProperties = { fontFamily: 'var(--mono)', fontVariantNumeric: 'tabular-nums' };
const fmtArr = (a: number[]) => a.map((v) => num(v, 3)).join(', ');
const same = (a: number[][], b: number[][]) => a.length === b.length && a.every((row, r) => row.length === b[r].length && row.every((v, i) => v === b[r][i]));

export default function Collectives() {
  const t = useT();
  const lab = useLabConfig('e.collectives', '/labs/e/collectives', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string | null>(null);

  const x = useMemo(() => Array.from({ length: RANKS }, (_, r) => Array.from({ length: N }, (_, i) => cfg[xk(r, i)])), [cfg]);
  const reseed = (seed: number) => {
    const a = seededArrays(seed, RANKS, N);
    const patch: Partial<Record<XKey, number>> = {};
    a.forEach((row, r) => row.forEach((v, i) => (patch[xk(r, i)] = v)));
    set({ seed, ...patch });
  };

  // --- numeric semantics
  const ar = useMemo(() => allReduce(x, cfg.op), [x, cfg.op]);
  const outputs = useMemo(() => (cfg.kind === 'all_reduce' ? ar : cfg.kind === 'all_gather' ? allGather(x) : reduceScatter(x, cfg.op)), [x, cfg.kind, cfg.op, ar]);
  const identityOk = useMemo(() => same(allGather(reduceScatter(x, cfg.op)), ar), [x, cfg.op, ar]);

  // --- ring
  const ring = useMemo(() => ringAllReduce(x, cfg.op, 4), [x, cfg.op]);
  const pb = usePlayback(ring.frames.length, 900);
  const frame = ring.frames[Math.min(pb.i, ring.frames.length - 1)];
  const ringOk = same(ring.result, ar);
  const est = useMemo(() => ringTimeEstimate({ ranks: cfg.estRanks, alphaS: cfg.alphaUs * 1e-6, messageBytes: cfg.msgMB * 1e6, betaBytesPerS: cfg.betaGBs * 1e9 }), [cfg.estRanks, cfg.alphaUs, cfg.msgMB, cfg.betaGBs]);

  // --- gradient and loss scale
  const summed = useMemo(() => allReduce(x, 'sum')[0], [x]);
  const applied = cfg.sync === 'mean' ? summed.map((v) => v / RANKS) : summed;
  const scale = gradientScale({ lossReduction: cfg.lossRed, sync: cfg.sync, world: RANKS, localBatch: cfg.localBatch });
  const toks = [cfg.tok0, cfg.tok1, cfg.tok2, cfg.tok3];
  const means = [cfg.m0, cfg.m1, cfg.m2, cfg.m3];
  const uneven = useMemo(() => unevenTokenLoss(toks.map((n, i) => ({ tokens: n, meanLoss: means[i] }))), [cfg.tok0, cfg.tok1, cfg.tok2, cfg.tok3, cfg.m0, cfg.m1, cfg.m2, cfg.m3]); // eslint-disable-line react-hooks/exhaustive-deps
  const small = toks.indexOf(Math.min(...toks));
  const big = toks.indexOf(Math.max(...toks));

  // --- late rank
  const late = useMemo(() => {
    const base = [1000, 1200, 1100, 1100];
    const arrivals: (number | null)[] = base.map((a, r) => (r !== 2 ? a : cfg.fault === 'failed' ? null : cfg.fault === 'late' ? a + cfg.lateS * 1000 : a));
    const calls: CollectiveCall[] = x.map((row, rank) => ({ rank, kind: 'all_reduce', op: 'sum', count: row.length, dtype: 'float32', tag: 'bucket 0' }));
    return { arrivals, out: runCollective({ calls, inputs: x, arrivalsMs: arrivals, timeoutMs: cfg.timeoutS * 1000, commMs: 400 }) };
  }, [x, cfg.fault, cfg.lateS, cfg.timeoutS]);
  const lateView = useMemo(() => {
    const o = late.out;
    const segs: Seg[] = [];
    if (o.status === 'contract_error') return { segs, tMax: 1 };
    const end = o.status === 'ok' ? o.completedAtMs : Math.max(...o.perRank.map((r) => r.reportedAtMs ?? 0));
    const tMax = (end / 1000) * 1.08;
    for (const r of o.perRank) {
      const lane = `r${r.rank}`;
      const a = r.arrivedAtMs;
      segs.push({ id: `${lane}-work`, lane, t0: 0, t1: (a ?? end) / 1000, kind: r.state === 'absent' ? 'fault' : 'compute', label: r.state === 'absent' ? '✕' : '', title: r.state === 'absent' ? t(c.tFailed, { r: r.rank }) : t(c.tWork, { r: r.rank, a: num((a ?? 0) / 1000) }) });
      if (a === null) continue;
      if (o.status === 'ok') {
        if (r.waitedMs > 0) segs.push({ id: `${lane}-wait`, lane, t0: a / 1000, t1: (a + r.waitedMs) / 1000, kind: 'wait', label: 'wait', title: t(c.tWait, { r: r.rank, w: num(r.waitedMs / 1000) }) });
        segs.push({ id: `${lane}-comm`, lane, t0: (o.completedAtMs - 400) / 1000, t1: o.completedAtMs / 1000, kind: 'comm', label: 'allreduce', title: t(c.tComm, { r: r.rank }) });
      } else {
        const rep = r.reportedAtMs ?? a;
        if (rep > a) segs.push({ id: `${lane}-wait`, lane, t0: a / 1000, t1: rep / 1000, kind: 'wait', label: 'wait', title: t(c.tWait, { r: r.rank, w: num((rep - a) / 1000) }) });
        segs.push({ id: `${lane}-fault`, lane, t0: rep / 1000, t1: rep / 1000 + tMax * 0.03, kind: 'fault', label: '✕', title: t(r.state === 'timed_out' ? c.tTimeout : c.tAbort, { r: r.rank, at: num(rep / 1000) }) });
      }
    }
    return { segs, tMax };
  }, [late, t]);

  // --- buckets
  const sched = useMemo(() => bucketSchedule({ params: PARAMS, capBytes: cfg.capMB * 1e6, backwardMsPerByte: BACKWARD_MS_PER_BYTE, alphaMs: ALPHA_MS, bytesPerMs: cfg.rateGBs * 1e6, overlap: cfg.overlap }), [cfg.capMB, cfg.rateGBs, cfg.overlap]);
  const acc = useMemo(() => {
    const grads = Array.from({ length: cfg.accum }, (_, m) => seededArrays(cfg.seed * 31 + m, RANKS, N));
    const a = accumulateGradients(grads, cfg.noSync);
    const b = accumulateGradients(grads, !cfg.noSync);
    // forward ≈ half of backward in this teaching model; the step waits only for exposed communication
    const time = accumulationTime({ accumulation: cfg.accum, noSync: cfg.noSync, microMs: sched.backwardEndMs * 1.5, commMs: sched.exposedMs });
    return { a, equal: same(a.summed, b.summed), time };
  }, [cfg.accum, cfg.noSync, cfg.seed, sched]);

  const outShort = fmtArr(ar[0]);
  const selTransfer = cfg.view === 'ring' && sel?.startsWith('x') ? frame.transfers[Number(sel.slice(1))] : undefined;
  const selSeg = cfg.view === 'late' ? lateView.segs.find((s) => s.id === sel) : undefined;
  const selEvent = cfg.view === 'buckets' ? sched.events.find((e) => e.id === sel) : undefined;

  const phaseName = frame.phase === 'init' ? c.phaseInit : frame.phase === 'reduce_scatter' ? c.phaseRS : c.phaseAG;
  const inputN = N;
  const eventKV: [string, string][] = [
    ['process group', `DP group {0, 1, 2, 3}`],
    ['collective', cfg.view === 'values' ? cfg.kind : 'all_reduce'],
    ['reduce op', cfg.view === 'values' && cfg.kind === 'all_gather' ? '—' : cfg.view === 'values' ? cfg.op : cfg.view === 'ring' ? cfg.op : 'sum'],
    ['input shape / rank', `[${inputN}]`],
    ['dtype', 'float32'],
    ['element size', '4 bytes'],
    ['input bytes / rank', `${inputN * 4} bytes`],
    ['output shape / rank', cfg.view === 'values' ? `[${outputs[0].length}]` : `[${N}]`],
  ];

  const editor = (
    <div className="table-wrap">
      <table className="compact" data-testid="col-inputs">
        <caption>{t(c.inputs)}</caption>
        <thead>
          <tr>
            <th scope="col">{t(c.rank)}</th>
            {Array.from({ length: N }, (_, i) => (
              <th key={i} scope="col">{`x[${i}]`}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {x.map((row, r) => (
            <tr key={r}>
              <th scope="row">{`rank ${r}`}</th>
              {row.map((v, i) => (
                <td key={i}>
                  <input type="number" className="num" style={{ width: 64, ...mono, background: '#0f141b', color: 'var(--lab-ink)', border: '1px solid var(--lab-line)', borderRadius: 6, padding: '3px 6px' }} min={-99} max={99} step={1} value={v} aria-label={`rank ${r} x[${i}]`} data-testid={`col-x-${r}-${i}`} onChange={(e) => e.target.value !== '' && set({ [xk(r, i)]: Math.round(Number(e.target.value)) } as Partial<Record<XKey, number>>)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <LabFrame
      id="e.collectives"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(null)}
      playback={cfg.view === 'ring' ? pb : undefined}
      playbackLabel={cfg.view === 'ring' ? t(c.ringPos, { phase: t(phaseName), s: frame.index, t: ring.frames.length - 1 }) : undefined}
      controls={
        <>
          <Segmented
            label={t(c.view)}
            value={cfg.view}
            onChange={(v) => {
              set({ view: v });
              setSel(null);
            }}
            testId="col-view"
            options={[
              { value: 'values', label: t(c.vValues) },
              { value: 'ring', label: t(c.vRing) },
              { value: 'grad', label: t(c.vGrad) },
              { value: 'late', label: t(c.vLate) },
              { value: 'buckets', label: t(c.vBuckets) },
            ]}
          />
          {cfg.view === 'values' && <Segmented label={t(c.kind)} value={cfg.kind} onChange={(v) => set({ kind: v })} testId="col-kind" options={[{ value: 'all_reduce', label: 'AllReduce' }, { value: 'all_gather', label: 'AllGather' }, { value: 'reduce_scatter', label: 'ReduceScatter' }]} />}
          {(cfg.view === 'values' || cfg.view === 'ring') && <Segmented label={t(c.op)} value={cfg.op} onChange={(v) => set({ op: v })} testId="col-op" options={[{ value: 'sum', label: 'sum' }, { value: 'min', label: 'min' }, { value: 'max', label: 'max' }]} />}
          {cfg.view !== 'buckets' && <NumField label={t(c.seed)} value={cfg.seed} min={1} max={9999} onChange={reseed} testId="col-seed" />}
          {cfg.view === 'ring' && (
            <>
              <NumField label={t(c.estRanks)} value={cfg.estRanks} min={2} max={64} onChange={(v) => set({ estRanks: v })} testId="col-est-ranks" />
              <NumField label={t(c.alpha)} value={cfg.alphaUs} min={0} max={2000} step={10} unit="µs" onChange={(v) => set({ alphaUs: v })} />
              <NumField label={t(c.msg)} value={cfg.msgMB} min={1} max={4000} unit="MB" onChange={(v) => set({ msgMB: v })} />
              <NumField label={t(c.beta)} value={cfg.betaGBs} min={1} max={100} unit="GB/s" onChange={(v) => set({ betaGBs: v })} />
            </>
          )}
          {cfg.view === 'grad' && (
            <>
              <Segmented label={t(c.sync)} value={cfg.sync} onChange={(v) => set({ sync: v })} testId="col-sync" options={[{ value: 'mean', label: t(c.syncMean) }, { value: 'sum', label: t(c.syncSum) }]} />
              <Segmented label={t(c.lossRed)} value={cfg.lossRed} onChange={(v) => set({ lossRed: v })} testId="col-lossred" options={[{ value: 'mean', label: t(c.lrMean) }, { value: 'sum', label: t(c.lrSum) }]} />
              <NumField label={t(c.localBatch)} value={cfg.localBatch} min={1} max={64} onChange={(v) => set({ localBatch: v })} />
              {toks.map((n, r) => (
                <NumField key={`t${r}`} label={t(c.tokens, { r })} value={n} min={1} max={8192} onChange={(v) => set({ [`tok${r}`]: v } as Partial<Record<'tok0', number>>)} testId={`col-tok-${r}`} />
              ))}
              {means.map((m, r) => (
                <NumField key={`m${r}`} label={t(c.meanLoss, { r })} value={m} min={0} max={10} step={0.1} onChange={(v) => set({ [`m${r}`]: v } as Partial<Record<'m0', number>>)} testId={`col-mean-${r}`} />
              ))}
            </>
          )}
          {cfg.view === 'late' && (
            <>
              <Segmented label={t(c.fault)} value={cfg.fault} onChange={(v) => set({ fault: v })} testId="col-fault" options={[{ value: 'none', label: t(c.fNone) }, { value: 'late', label: t(c.fLate) }, { value: 'failed', label: t(c.fFailed) }]} />
              <NumField label={t(c.lateS)} value={cfg.lateS} min={0} max={120} unit="s" onChange={(v) => set({ lateS: v })} testId="col-late" />
              <NumField label={t(c.timeoutS)} value={cfg.timeoutS} min={5} max={120} unit="s" onChange={(v) => set({ timeoutS: v })} testId="col-timeout" />
            </>
          )}
          {cfg.view === 'buckets' && (
            <>
              <NumField label={t(c.cap)} value={cfg.capMB} min={30} max={600} step={30} unit="MB" onChange={(v) => set({ capMB: v })} testId="col-cap" />
              <NumField label={t(c.rate)} value={cfg.rateGBs} min={0.5} max={20} step={0.5} unit="GB/s" onChange={(v) => set({ rateGBs: v })} testId="col-rate" />
              <Toggle label={t(c.overlap)} checked={cfg.overlap} onChange={(v) => set({ overlap: v })} testId="col-overlap" />
              <NumField label={t(c.accum)} value={cfg.accum} min={1} max={16} onChange={(v) => set({ accum: v })} testId="col-accum" />
              <Toggle label={t(c.noSync)} checked={cfg.noSync} onChange={(v) => set({ noSync: v })} testId="col-nosync" />
            </>
          )}
        </>
      }
      inspector={
        selTransfer ? (
          <KV
            rows={[
              ['process group', 'DP group {0, 1, 2, 3}'],
              ['phase', frame.phase],
              ['from → to', `rank ${selTransfer.from} → rank ${selTransfer.to}`],
              ['chunk', `${selTransfer.chunk} = x[${selTransfer.lo}:${selTransfer.hi}]`],
              ['values on the wire', `[${fmtArr(selTransfer.values)}]`],
              ['bytes', `${selTransfer.bytes}`],
              ['receiver does', frame.phase === 'reduce_scatter' ? `${cfg.op} into its own copy` : 'overwrite its copy'],
              ['receiver chunk after', `[${fmtArr(frame.buffers[selTransfer.to].slice(selTransfer.lo, selTransfer.hi))}]`],
            ]}
          />
        ) : selSeg ? (
          <KV rows={[['segment', selSeg.title ?? selSeg.id], ['kind', selSeg.kind], ['t0', `${num(selSeg.t0)} s`], ['t1', `${num(selSeg.t1)} s`]]} />
        ) : selEvent ? (
          <KV
            rows={[
              ['event', selEvent.label],
              ['bucket', `b${selEvent.bucket}: ${sched.buckets[selEvent.bucket].params.join(', ')}`],
              ['bytes', `${num(selEvent.bytes / 1e6, 0)} MB`],
              ['t0', `${num(selEvent.t0)} ms`],
              ['t1', `${num(selEvent.t1)} ms`],
              ['process group', selEvent.lane === 'comm' ? 'DP group' : '—'],
              ['reduce op', selEvent.lane === 'comm' ? 'sum, then ÷ D' : '—'],
            ]}
          />
        ) : cfg.view === 'buckets' || cfg.view === 'late' ? (
          <p className="muted">{t(c.insNone)}</p>
        ) : (
          <>
            <p className="muted">{t(c.insEvent)}</p>
            <KV rows={eventKV} />
          </>
        )
      }
      result={
        cfg.view === 'values' ? (
          <>
            <p>
              <Rich
                s={cfg.kind === 'all_reduce' ? c.resAR : cfg.kind === 'all_gather' ? c.resAG : c.resRS}
                vars={{ op: cfg.op, n: N, k: RANKS, kn: RANKS * N, b: N / RANKS, out: cfg.kind === 'reduce_scatter' ? outputs.map((o) => `[${fmtArr(o)}]`).join(' ') : outShort }}
              />
            </p>
            <p data-testid="col-identity">
              <Rich s={c.idText} vars={{ op: cfg.op, ok: t(identityOk ? c.idHolds : c.idFails) }} />
            </p>
          </>
        ) : cfg.view === 'ring' ? (
          <p>
            <Rich s={c.resRing} vars={{ d: RANKS, h: RANKS - 1, n: N, sent: ring.bytesSentPerRank[0] / ring.elemBytes, out: fmtArr(ring.result[0]) }} />
          </p>
        ) : cfg.view === 'grad' ? (
          <>
            <p>
              <Rich s={c.resGrad} vars={{ sync: cfg.sync, lr: cfg.lossRed, b: cfg.localBatch, d: RANKS, scale: num(scale, 0) }} />
            </p>
            <p>
              <Rich
                s={c.resTok}
                vars={{
                  mom: num(uneven.meanOfRankMeans, 4),
                  glob: num(uneven.globalTokenMean, 4),
                  gap: num(uneven.gap, 4),
                  small,
                  big,
                  nsmall: toks[small],
                  ratio: num(uneven.tokenWeightUnweighted[small] / uneven.tokenWeightUnweighted[big], 2),
                  tl: num(uneven.totalLoss, 1),
                  tt: num(uneven.totalTokens, 0),
                }}
              />
            </p>
          </>
        ) : cfg.view === 'late' ? (
          <p>
            {late.out.status === 'ok' ? (
              <Rich s={c.resLateOk} vars={{ late: cfg.fault === 'late' ? cfg.lateS : 0, to: cfg.timeoutS, done: num(late.out.completedAtMs / 1000), out: fmtArr(late.out.outputs[0]), wait: num(Math.max(...late.out.perRank.map((r) => r.waitedMs)) / 1000) }} />
            ) : late.out.status === 'timeout' ? (
              <Rich
                s={c.resLateTo}
                vars={{
                  how: cfg.fault === 'failed' ? t(c.howFailed) : t(c.howLate, { late: cfg.lateS, to: cfg.timeoutS }),
                  first: late.out.firstReporter,
                  at: num(late.out.firstReportAtMs / 1000),
                  self: cfg.fault === 'failed' ? t(c.selfFailed) : t(c.selfLate),
                }}
              />
            ) : (
              t(c.stContract)
            )}
          </p>
        ) : (
          <p>
            <Rich
              s={c.resBk}
              vars={{
                nb: sched.buckets.length,
                cap: cfg.capMB,
                comm: num(sched.commTotalMs, 0),
                over: num(sched.overlappedMs, 0),
                exp: num(sched.exposedMs, 0),
                ovNote: t(cfg.overlap ? c.ovOn : c.ovOff),
                a: cfg.accum,
                coll: acc.time.collectives,
                step: num(acc.time.stepMs, 0),
                accNote: cfg.accum === 1 ? '' : t(cfg.noSync ? c.accOn : c.accOff, { extra: cfg.accum - 1 }),
              }}
            />
          </p>
        )
      }
    >
      {cfg.view !== 'buckets' && editor}

      {cfg.view === 'values' && (
        <>
          <DataTable
            compact
            caption={t(c.outputs)}
            head={[t(c.rank), `${cfg.kind}${cfg.kind === 'all_gather' ? '' : ` (${cfg.op})`}`, t(c.hShape)]}
            rows={[
              ...outputs.map((o, r) => [`rank ${r}`, <span key={r} style={mono} data-testid={`col-out-${r}`}>{`[${fmtArr(o)}]`}</span>, `[${o.length}]`]),
              ...(cfg.kind === 'all_reduce' && cfg.op === 'sum' ? [[t(c.meanRow, { d: RANKS }), <span key="m" style={mono} data-testid="col-mean">{`[${fmtArr(ar[0].map((v) => v / RANKS))}]`}</span>, `[${N}]`]] : []),
            ]}
          />
          <Callout tone={identityOk ? 'good' : 'bad'}>
            <Rich s={c.idText} vars={{ op: cfg.op, ok: t(identityOk ? c.idHolds : c.idFails) }} />
          </Callout>
        </>
      )}

      {cfg.view === 'ring' && (
        <>
          <div className="table-wrap">
            <table className="compact" data-testid="col-ring">
              <caption>{t(c.ringTitle, { d: RANKS })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t(c.rank)}</th>
                  {ring.chunks.map(([lo, hi], ch) => (
                    <th key={ch} scope="col">{`c${ch} · x[${lo}:${hi}]`}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {frame.buffers.map((buf, r) => (
                  <tr key={r}>
                    <th scope="row">{`rank ${r}`}</th>
                    {ring.chunks.map(([lo, hi], ch) => {
                      const done = frame.contributions[r][ch] === RANKS;
                      const got = frame.transfers.some((tr) => tr.to === r && tr.chunk === ch);
                      return (
                        <td key={ch} style={{ ...mono, borderLeft: `3px ${done ? 'solid' : 'dashed'} var(${done ? '--k-control' : '--lab-line'})`, background: got ? 'rgba(183,155,255,0.16)' : undefined }}>
                          {got && <span aria-label={t(c.recvNow)} style={{ color: 'var(--k-comm)' }}>◆ </span>}
                          {`[${fmtArr(buf.slice(lo, hi))}] `}
                          <span className="muted">{done ? '✓' : `${frame.contributions[r][ch]}/${RANKS}`}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h4>{t(c.ringSends)}</h4>
          {frame.transfers.length === 0 ? (
            <p className="muted">{t(c.ringInit)}</p>
          ) : (
            <div className="tokstrip" data-testid="col-transfers">
              {frame.transfers.map((tr, i) => (
                <button key={i} type="button" className={`tok${sel === `x${i}` ? ' sel' : ''}`} aria-pressed={sel === `x${i}`} onClick={() => setSel(`x${i}`)}>
                  <span style={{ color: 'var(--k-comm)' }} aria-hidden="true">◆ </span>
                  {`rank ${tr.from} → rank ${tr.to}: chunk ${tr.chunk} [${fmtArr(tr.values)}]`}
                </button>
              ))}
            </div>
          )}
          <Callout tone={ringOk ? 'good' : 'bad'} testId="col-ring-check">
            <Rich s={c.ringCheck} vars={{ steps: ring.frames.length - 1, ok: t(ringOk ? c.idHolds : c.idFails) }} />
          </Callout>
          <h4>{t(c.estTitle)}</h4>
          <Stats>
            <Stat label={t(c.estLat)} value={num(est.latencyS * 1e3, 3)} unit="ms" />
            <Stat label={t(c.estXfer)} value={num(est.transferS * 1e3, 2)} unit="ms" />
            <Stat label={t(c.estTotal)} value={num(est.totalS * 1e3, 2)} unit="ms" testId="col-est-total" />
          </Stats>
          <p className="muted" style={{ fontSize: '0.86rem' }}>{t(c.estNote)}</p>
        </>
      )}

      {cfg.view === 'grad' && (
        <>
          <DataTable
            compact
            caption={t(c.gradTitle)}
            head={['', 'g[0..3]']}
            rows={[
              ...x.map((row, r) => [t(c.gLocal, { r }), <span key={r} style={mono}>{`[${fmtArr(row)}]`}</span>]),
              [t(c.gSum), <span key="s" style={mono}>{`[${fmtArr(summed)}]`}</span>],
              [t(c.gApplied), <span key="a" style={mono} data-testid="col-applied">{`[${fmtArr(applied)}]`}</span>],
            ]}
          />
          <Stats>
            <Stat label={t(c.gScale)} value={`${num(scale, 0)}×`} tone={scale === 1 ? 'good' : 'warn'} testId="col-scale" />
          </Stats>
          <h4>{t(c.tokTitle)}</h4>
          <Stats>
            <Stat label={t(c.sMoM)} value={num(uneven.meanOfRankMeans, 4)} testId="col-mom" />
            <Stat label={t(c.sGlobal)} value={num(uneven.globalTokenMean, 4)} tone="good" testId="col-global" />
            <Stat label={t(c.sGap)} value={num(uneven.gap, 4)} tone={Math.abs(uneven.gap) > 1e-9 ? 'warn' : 'good'} testId="col-gap" />
          </Stats>
          <DataTable
            compact
            head={[t(c.rank), t(c.tTokens), t(c.tMean), t(c.tSum), t(c.tW), t(c.tWg), t(c.tCorr)]}
            rows={toks.map((n, r) => [`rank ${r}`, num(n, 0), num(means[r], 2), num(n * means[r], 1), uneven.tokenWeightUnweighted[r].toExponential(2), uneven.tokenWeightGlobal.toExponential(2), num(uneven.correction[r], 3)])}
          />
        </>
      )}

      {cfg.view === 'late' && late.out.status !== 'contract_error' && (
        <>
          <Stats>
            <Stat label={t(c.sStatus)} value={t(late.out.status === 'ok' ? c.stOk : c.stTimeout)} tone={late.out.status === 'ok' ? 'good' : 'bad'} testId="col-status" />
            {late.out.status === 'timeout' ? (
              <>
                <Stat label={t(c.sOrigin)} value={late.out.originRanks.join(', ')} testId="col-origin" />
                <Stat label={t(c.sFirst)} value={late.out.firstReporter} tone="warn" testId="col-first" />
                <Stat label={t(c.sFirstAt)} value={num(late.out.firstReportAtMs / 1000)} unit="s" />
              </>
            ) : (
              <Stat label={t(c.sWaited)} value={num(Math.max(...late.out.perRank.map((r) => r.waitedMs)) / 1000)} unit="s" tone={late.out.perRank.some((r) => r.waitedMs > 1000) ? 'warn' : undefined} testId="col-waited" />
            )}
          </Stats>
          <Timeline
            lanes={[0, 1, 2, 3].map((r) => ({ id: `r${r}`, label: `rank ${r}` }))}
            segs={lateView.segs}
            tMax={lateView.tMax}
            unit="s"
            selected={sel}
            onSelect={setSel}
            testId="col-late-tl"
            ariaLabel={t(c.lateTl)}
          />
          <Legend
            kinds={['compute', 'wait', 'comm', 'fault']}
            extra={
              <span className="muted" style={{ fontSize: '0.84rem' }}>
                {`● ${t(c.segCompute)} · ▨ ${t(c.segWait)} · ◆ ${t(c.segComm)} · ✕ ${t(c.segTimeout)} / ${t(c.segAbort)}`}
              </span>
            }
          />
          <DataTable
            compact
            head={[t(c.rank), t(c.hEntered), t(c.hWaited), t(c.hState), t(c.hReported)]}
            rows={late.out.perRank.map((r) => [`rank ${r.rank}`, r.arrivedAtMs === null ? '—' : num(r.arrivedAtMs / 1000), num(r.waitedMs / 1000), t(r.state === 'completed' ? c.rsCompleted : r.state === 'timed_out' ? c.rsTimedOut : r.state === 'absent' ? c.rsAbsent : c.rsAfter), r.reportedAtMs === null ? '—' : num(r.reportedAtMs / 1000)])}
          />
        </>
      )}

      {cfg.view === 'buckets' && (
        <>
          <Stats>
            <Stat label={t(c.sBuckets)} value={sched.buckets.length} testId="col-buckets" />
            <Stat label={t(c.sComm)} value={num(sched.commTotalMs, 0)} unit="ms" />
            <Stat label={t(c.sOver)} value={num(sched.overlappedMs, 0)} unit="ms" tone="good" testId="col-overlapped" />
            <Stat label={t(c.sExposed)} value={num(sched.exposedMs, 0)} unit="ms" tone="warn" testId="col-exposed" />
            <Stat label={t(c.sColl)} value={acc.time.collectives} testId="col-syncs" />
            <Stat label={t(c.sStep)} value={num(acc.time.stepMs, 0)} unit="ms" testId="col-step" />
          </Stats>
          <Timeline
            lanes={[{ id: 'backward', label: t(c.laneBw) }, { id: 'comm', label: t(c.laneComm) }]}
            segs={sched.events.map((e) => ({ id: e.id, lane: e.lane, t0: e.t0, t1: e.t1, kind: e.kind, label: `b${e.bucket}`, title: `${e.label}: ${num(e.t0)}–${num(e.t1)} ms, ${num(e.bytes / 1e6, 0)} MB` }))}
            tMax={Math.max(sched.stepEndMs, 1) * 1.02}
            unit="ms"
            cursor={sched.backwardEndMs}
            selected={sel}
            onSelect={setSel}
            testId="col-bucket-tl"
            ariaLabel={t(c.bkTl)}
          />
          <Legend kinds={['compute', 'comm']} />
          <DataTable compact head={['bucket', t(c.hParams), 'MB', t(c.hReady), 'allreduce (ms)']} rows={sched.buckets.map((b) => {
            const bw = sched.events.find((e) => e.id === `bw${b.index}`)!;
            const cm = sched.events.find((e) => e.id === `ar${b.index}`)!;
            return [`b${b.index}`, b.params.join(', '), num(b.bytes / 1e6, 0), num(bw.t1, 0), `${num(cm.t0, 0)}–${num(cm.t1, 0)}`];
          })} />
          <Callout tone={acc.equal ? 'good' : 'bad'} testId="col-acc-equal">
            <Rich s={c.accSame} vars={{ ok: t(acc.equal ? c.idHolds : c.idFails) }} />
          </Callout>
        </>
      )}
      {cfg.view !== 'late' && cfg.view !== 'buckets' && <Legend kinds={['comm']} extra={<Kind k="control">{t(l('✓ 已对全部 rank 归约', '✓ reduced over all ranks'))}</Kind>} />}
    </LabFrame>
  );
}
