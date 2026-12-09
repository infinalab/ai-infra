import { useMemo, useState } from 'react';
import { l, num, pct, useLang, useT } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import { checkTimeline, explainWait, simulateTimeline, TIMELINE_DEFAULTS, type TimelineInput } from '@/engine/timeline';
import { Callout, DataTable, Legend, NumField, Rich, Select, Stat, Stats } from '@/ui/basic';
import { Timeline, type Seg } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';
import { categoryName, causeName, conclusionText, dependencyText, obsLabel, obsText, ruleOutText, segName, segShort, slowCauseName } from './copy';

const SCHEMA = {
  ranks: numF(1, 6, 4, true),
  steps: numF(2, 10, 4, true),
  accum: numF(1, 3, 1, true),
  fwdMs: numF(10, 200, 40),
  bwdMs: numF(20, 400, 80),
  slowCause: enumF(['none', 'data', 'cpu', 'compute', 'network'] as const, 'data'),
  slowRank: numF(0, 5, 2, true),
  slowFactor: numF(1, 6, 3),
  overlap: numF(0, 1, 0.5),
  bandwidthGB: numF(5, 200, 50),
  gradGB: numF(0.5, 8, 2),
  readMs: numF(10, 300, 60),
  decodeMs: numF(5, 200, 40),
  jitter: numF(0, 1, 0.1),
  ckptEvery: numF(0, 5, 0, true),
  ckptMs: numF(0, 500, 120),
  nonPad: numF(0.5, 1, 0.92),
  loss: numF(0.3, 1, 0.9),
  seed: numF(1, 999, 7, true),
};

const c = {
  title: l('Rank 时间线：谁在等谁', 'Rank timeline: who waits for whom'),
  intro: l('R 个 DP replica 各自取数、计算，在梯度同步点汇合。点任何一段等待，Inspector 会回答：在等哪个依赖、属于哪一类、哪些观测支持、还需要哪个指标排除另一种解释。', 'R DP replicas each fetch data and compute, and meet at the gradient synchronisation point. Click any wait and the Inspector answers: which dependency, which category, which observations support it, and which extra metric rules out the alternative.'),
  ranks: l('Ranks（DP replicas）', 'Ranks (DP replicas)'),
  steps: l('Optimizer steps', 'Optimizer steps'),
  accum: l('Accumulation（每 step 的 micro-batch 数）', 'Accumulation (micro-batches per step)'),
  fwd: l('Forward / micro-batch', 'Forward / micro-batch'),
  bwd: l('Backward / micro-batch', 'Backward / micro-batch'),
  slowCause: l('慢 rank 的上游原因', 'Upstream cause of the slow rank'),
  slowRank: l('哪个 rank 变慢', 'Which rank is slow'),
  slowFactor: l('慢倍数', 'Slowdown factor'),
  overlap: l('通信与 backward 的重叠比例', 'Share of communication overlapped with backward'),
  overlapHint: l('允许在 backward 期间发出的梯度 bucket 比例（共 4 个 bucket）', 'Share of gradient buckets that may be sent during backward (4 buckets)'),
  bandwidth: l('链路带宽', 'Link bandwidth'),
  grad: l('每 step 同步的梯度', 'Gradient bytes synchronised per step'),
  read: l('Loader 读取 / batch', 'Loader read / batch'),
  decode: l('Loader CPU decode / batch', 'Loader CPU decode / batch'),
  jitter: l('读取抖动', 'Read jitter'),
  jitterHint: l('每次读取耗时 = 基准 × (1 + 抖动 × u)，u 由 seed 决定', 'each read = base × (1 + jitter × u), u from the seed'),
  ckptEvery: l('每多少 step 做 checkpoint（0 = 不做）', 'Checkpoint every N steps (0 = never)'),
  ckptMs: l('Checkpoint 同步暂停', 'Synchronous checkpoint pause'),
  nonPad: l('non-padding 占 slot 比例', 'Non-padding share of slots'),
  loss: l('loss token 占 slot 比例', 'Loss-token share of slots'),
  seed: l('随机种子', 'Random seed'),
  sP50: l('Optimizer-step time p50', 'Optimizer-step time p50'),
  sP95: l('p95', 'p95'),
  sSerial: l('基准：串行加总', 'Baseline: serial sum'),
  sMax: l('基准：完全重叠 max', 'Baseline: perfect-overlap max'),
  baseNote: l('仅为基准，不是 step time 公式', 'a baseline, not a step-time formula'),
  sTps: l('tokens/s（slots）', 'tokens/s (slots)'),
  sNonPad: l('non-padding tokens/s', 'non-padding tokens/s'),
  sLoss: l('loss tokens/s', 'loss tokens/s'),
  sExposed: l('暴露的通信 / step', 'Exposed communication / step'),
  sExposedNote: l('collective 共 {comm} ms / step', 'collectives total {comm} ms / step'),
  sSync: l('其他 rank 的同步等待 / step', 'Sync wait on the other ranks / step'),
  sNet: l('Collective 实测 ÷ 按带宽推算', 'Collective observed ÷ predicted'),
  sCkpt: l('Checkpoint 暂停合计', 'Checkpoint pause total'),
  aria: l('各 rank 的 GPU 与链路时间线', 'GPU and link timeline per rank'),
  critLane: l('critical path', 'critical path'),
  linkLane: l('link', 'link'),
  legendCrit: l('最上面一行是 critical path：决定结束时刻的依赖链（loader 生产没有自己的 rank 行，只出现在这里）。', 'The top lane is the critical path: the dependency chain that sets the finish time (loader production has no rank lane of its own and appears only here).'),
  legendWait: l('斜线 = 等待，可点击。', 'Hatched = wait; click it.'),
  pos: l('t = {t} ms（事件 {i} / {n}）', 't = {t} ms (event {i} / {n})'),
  none: l('点击时间线上任意一段斜线等待（或 comm / ckpt 段）', 'Click any hatched wait (or a comm / ckpt segment) on the timeline'),
  notWait: l('这一段是 {name}（rank {rank}，{t0}–{t1} ms）：GPU 在工作，不是等待。', 'This segment is {name} (rank {rank}, {t0}–{t1} ms): the GPU is working, not waiting.'),
  critNode: l('Critical path 上的 {name}（{who}，{t0}–{t1} ms）。缩短它会让结束时刻提前，直到另一条链成为 critical path。', '{name} on the critical path ({who}, {t0}–{t1} ms). Shortening it moves the finish earlier until another chain becomes critical.'),
  q1: l('1. 在等哪个依赖？', '1. Which dependency is it waiting for?'),
  q2: l('2. 属于哪一类？', '2. Which category?'),
  q3: l('3. 哪些观测支持？', '3. Which observations support this?'),
  q4: l('4. 还需要什么指标排除另一种解释？', '4. Which extra metric rules out the alternative?'),
  cat: l('类别', 'Category'),
  upstream: l('上游原因', 'Upstream cause'),
  blocker: l('被谁卡住', 'Blocked by'),
  alt: l('需要排除的另一种解释', 'Alternative to rule out'),
  explainTitle: l('Explain this wait', 'Explain this wait'),
  segLabel: l('选中的段', 'Selected segment'),
  hRank: l('Rank', 'Rank'),
  hNow: l('当前', 'Now'),
  hCompute: l('F+B / micro-batch', 'F+B / micro-batch'),
  hData: l('Data wait', 'Data wait'),
  hRead: l('Loader 读取', 'Loader read'),
  hDecode: l('Loader decode', 'Loader decode'),
  hH2d: l('H2D', 'H2D'),
  hSync: l('同步等待', 'Sync wait'),
  hExposed: l('暴露通信', 'Exposed comm'),
  hLink: l('链路带宽', 'Link bandwidth'),
  tableCap: l('每 rank 拆解（整段模拟的合计，ms；loader 列为每 batch 均值）', 'Per-rank breakdown (totals over the run, ms; loader columns are means per batch)'),
  critCap: l('Critical path 构成', 'Critical-path composition'),
  rHealthy: l('没有慢 rank：step p50 = **{p50} ms**，落在两个基准之间（完全重叠 max {max} ms ≤ {p50} ≤ 串行加总 {serial} ms）。collective 共 {comm} ms / step，其中 **{exposed} ms** 暴露在 backward 之外；其余被重叠遮住。', 'No slow rank: step p50 = **{p50} ms**, between the two baselines (perfect-overlap max {max} ms ≤ {p50} ≤ serial sum {serial} ms). Collectives take {comm} ms / step, of which **{exposed} ms** are exposed outside backward; the rest is hidden by overlap.'),
  rSlow: l('rank {slow} 因「{cause}」变慢：step p50 从健康时的 {healthy} ms 变为 **{p50} ms**（tokens/s {tps0} → {tps}）。其他 rank 每 step 在同步点等 **{sync} ms**；rank {slow} 自己几乎不等。', 'Rank {slow} is slow because of "{cause}": step p50 goes from {healthy} ms when healthy to **{p50} ms** (tokens/s {tps0} → {tps}). The other ranks wait **{sync} ms** per step at the synchronisation point; rank {slow} itself hardly waits.'),
  rNetOk: l('网络指标是正常的：collective 实测 ÷ 按带宽推算 = **{ratio}**。反事实验证（同一 seed 重跑）：带宽翻倍 → p50 {bw2} ms（变化 {dbw} ms）；去掉 rank {slow} 的上游原因 → p50 {healthy} ms（变化 {dfix} ms）。等在 collective 上，不代表故障在网络。', 'Network metrics are normal: collective observed ÷ predicted = **{ratio}**. Counterfactuals (re-run with the same seed): doubling bandwidth → p50 {bw2} ms (change {dbw} ms); removing the upstream cause on rank {slow} → p50 {healthy} ms (change {dfix} ms). Waiting at a collective does not mean the fault is in the network.'),
  rNet: l('这次确实是网络：rank {slow} 的链路降速，collective 实测 ÷ 按健康带宽推算 = **{ratio}**，所有 rank 的 collective 一起变长——表现为更长的通信段，而不是同步等待（{sync} ms / step）。反事实：恢复该链路 → p50 {healthy} ms。', 'This time it is the network: the link of rank {slow} is degraded, collective observed ÷ predicted at healthy bandwidth = **{ratio}**, and the collective is longer for every rank — visible as longer communication, not as synchronisation wait ({sync} ms / step). Counterfactual: restoring that link → p50 {healthy} ms.'),
  rCrit: l('Critical path 上占比最大的是 **{top}**（{share}）。', 'The largest share of the critical path is **{top}** ({share}).'),
  rCkpt: l('Checkpoint：{n} 次同步暂停共 {ms} ms，使 p95（{p95} ms）高于 p50（{p50} ms）。', 'Checkpoints: {n} synchronous pauses total {ms} ms and lift p95 ({p95} ms) above p50 ({p50} ms).'),
  inv: l('时间线不变量被破坏', 'Timeline invariant violated'),
  a1: l('离散事件模型：每个活动在其全部前驱结束后开始；loader、GPU、链路各自一次只做一件事。等待是依赖留下的空隙，不是预设的时长。', 'Discrete-event model: an activity starts when all its predecessors have ended; loader, GPU and link each do one thing at a time. Waits are the gaps dependencies leave, not preset durations.'),
  a2: l('梯度同步每个 optimizer step 一次，分 4 个 bucket；collective 以最慢链路的速度进行，耗时按 ring all-reduce 的教学模型估计（每 rank 传输 2(R−1)/R 倍数据量）。', 'Gradients are synchronised once per optimizer step in 4 buckets; a collective moves at the slowest link, with time from a teaching model of ring all-reduce (each rank moves 2(R−1)/R of the data).'),
  a3: l('Loader 预取深度为 1；第一个 batch 假设已预热。Checkpoint 是同步暂停（rank 0 写，其他 rank 等），未建模异步上传与 backlog。', 'Loader prefetch depth is 1; the first batch is assumed pre-warmed. The checkpoint is a synchronous pause (rank 0 writes, the others wait); asynchronous upload and backlog are not modelled.'),
  a4: l('本模型只产生数据、通信、同步、checkpoint 四类等待；内存类（如分配器回收、swap）和资源类（与其他作业争用）等待未建模。', 'This model produces four categories of wait: data, communication, synchronisation and checkpoint. Memory waits (allocator, swap) and resource waits (contention with other jobs) are not modelled.'),
  a5: l('「上游原因」由模拟出的观测（各 rank 的组件耗时与同伴中位数之差）推断，而不是直接读配置；真实系统里同样需要这些逐 rank 指标。', 'The "upstream cause" is inferred from simulated observations (per-rank component times against the peer median), not read from the configuration; a real system needs the same per-rank metrics.'),
  a6: l('tokens/s 以 sequence slot 计，每 rank 每 micro-batch {tok} slots；non-padding 与 loss tokens/s 用可编辑的比例换算。', 'tokens/s counts sequence slots, {tok} slots per rank per micro-batch; non-padding and loss tokens/s use the editable shares.'),
};

const nodeName = { load: l('loader 生产一个 batch', 'loader producing a batch'), take: l('取 batch', 'take batch'), h2d: segName.h2d, fwd: segName.fwd, bwd: segName.bwd, coll: segName.link, opt: segName.opt, ckpt: segName.ckpt };

export default function RankTimeline() {
  const t = useT();
  const { lang } = useLang();
  const lab = useLabConfig('f.timeline', '/labs/f/timeline', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string | null>(null);
  const input: TimelineInput = useMemo(
    () => ({
      ...TIMELINE_DEFAULTS,
      ranks: cfg.ranks,
      steps: cfg.steps,
      accum: cfg.accum,
      fwdMs: cfg.fwdMs,
      bwdMs: cfg.bwdMs,
      slowCause: cfg.ranks === 1 && cfg.slowCause === 'network' ? 'none' : cfg.slowCause,
      slowRank: Math.min(cfg.slowRank, cfg.ranks - 1),
      slowFactor: cfg.slowFactor,
      overlap: cfg.overlap,
      bandwidth: cfg.bandwidthGB * 1e9,
      gradBytes: cfg.gradGB * 1e9,
      readMs: cfg.readMs,
      decodeMs: cfg.decodeMs,
      jitter: cfg.jitter,
      ckptEvery: cfg.ckptEvery,
      ckptMs: cfg.ckptMs,
      nonPadFrac: cfg.nonPad,
      lossFrac: cfg.loss,
      seed: cfg.seed,
    }),
    [cfg],
  );
  const r = useMemo(() => simulateTimeline(input), [input]);
  const healthy = useMemo(() => simulateTimeline({ ...input, slowCause: 'none' }), [input]);
  const bw2 = useMemo(() => simulateTimeline({ ...input, bandwidth: Math.min(input.bandwidth * 2, 1e12) }), [input]);
  const bad = useMemo(() => checkTimeline(r), [r]);
  const events = useMemo(() => [...new Set(r.segs.flatMap((s) => [s.t0, s.t1]).map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b), [r]);
  const pb = usePlayback(events.length, 220);
  const now = events[Math.min(pb.i, events.length - 1)] ?? 0;

  const crit = useMemo(() => r.nodes.filter((n) => n.critical && n.end > n.start), [r]);
  const segs: Seg[] = useMemo(
    () => [
      ...crit.map((n): Seg => ({ id: `crit.${n.i}`, lane: 'crit', t0: n.start, t1: n.end, kind: n.type === 'load' ? 'data' : n.type === 'coll' ? 'comm' : n.type === 'ckpt' ? 'control' : n.type === 'h2d' ? 'data' : 'compute', label: n.type === 'load' ? `load r${n.rank}` : n.type === 'coll' ? `b${n.mb}` : `${n.type === 'fwd' ? 'F' : n.type === 'bwd' ? 'B' : n.type} r${n.rank < 0 ? '*' : n.rank}`, title: `critical: ${n.type} ${n.rank >= 0 ? `rank ${n.rank}` : 'all ranks'} ${num(n.start, 1)}–${num(n.end, 1)} ms` })),
      ...r.segs.map((s): Seg => ({ id: s.id, lane: s.lane, t0: s.t0, t1: s.t1, kind: s.kind, label: s.type === 'link' ? `b${s.bucket}` : segShort[s.type], title: `${t(segName[s.type])} · rank ${s.rank} · step ${s.step} · ${num(s.t0, 1)}–${num(s.t1, 1)} ms${s.critical ? ' · critical path' : ''}` })),
    ],
    [r, crit, t],
  );
  const lanes = [{ id: 'crit', label: t(c.critLane) }, ...r.lanes.map((ln) => ({ id: ln.id, label: ln.link ? `r${ln.rank} ${t(c.linkLane)}` : `rank ${ln.rank} GPU` }))];

  const selSeg = sel ? r.segs.find((s) => s.id === sel) : undefined;
  const selCrit = sel?.startsWith('crit.') ? r.nodes[Number(sel.slice(5))] : undefined;
  const ex = selSeg ? explainWait(r, selSeg.id) : null;

  const slow = input.slowCause !== 'none';
  const ratio = r.commNominalPerStep > 0 ? r.commPerStep / r.commNominalPerStep : 1;
  const critTotal = Object.values(r.criticalByType).reduce((a, b) => a + b, 0);
  const critTop = (Object.entries(r.criticalByType) as [keyof typeof nodeName, number][]).reduce((a, b) => (b[1] > a[1] ? b : a));
  const vars = {
    p50: num(r.p50, 1),
    p95: num(r.p95, 1),
    max: num(r.baselines.overlapMax, 1),
    serial: num(r.baselines.serialSum, 1),
    comm: num(r.commPerStep, 1),
    exposed: num(r.exposedCommPerStep, 1),
    slow: input.slowRank,
    cause: t(slowCauseName[input.slowCause]),
    healthy: num(healthy.p50, 1),
    tps0: num(healthy.tokensPerSec, 0),
    tps: num(r.tokensPerSec, 0),
    sync: num(r.syncWaitPerStep, 1),
    ratio: num(ratio, 2),
    bw2: num(bw2.p50, 1),
    dbw: num(bw2.p50 - r.p50, 1),
    dfix: num(healthy.p50 - r.p50, 1),
    top: t(nodeName[critTop[0]]),
    share: pct(critTotal > 0 ? critTop[1] / critTotal : 0),
    n: r.checkpoints,
    ms: num(r.checkpointPauseTotal, 0),
    tok: num(input.tokensPerMicro, 0),
  };
  const doing = (rank: number) => {
    const s = r.segs.find((x) => x.lane === `r${rank}` && x.t0 <= now + 1e-6 && now < x.t1 - 1e-6);
    return s ? t(segName[s.type]) : '—';
  };
  const causes = (['none', 'data', 'cpu', 'compute', 'network'] as const).map((v) => ({ value: v, label: t(slowCauseName[v]) }));

  return (
    <LabFrame
      id="f.timeline"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4, c.a5, { zh: c.a6.zh.replace('{tok}', vars.tok), en: c.a6.en.replace('{tok}', vars.tok) }]}
      config={lab}
      onReset={() => setSel(null)}
      playback={pb}
      playbackLabel={t(c.pos, { t: num(now, 1), i: pb.i + 1, n: events.length })}
      controls={
        <>
          <Select label={t(c.slowCause)} value={cfg.slowCause} options={causes} onChange={(v) => { set({ slowCause: v }); setSel(null); }} testId="f-tl-cause" />
          {cfg.slowCause !== 'none' && (
            <>
              <NumField label={t(c.slowRank)} value={input.slowRank} min={0} max={cfg.ranks - 1} onChange={(v) => { set({ slowRank: v }); setSel(null); }} testId="f-tl-slowrank" />
              <NumField label={t(c.slowFactor)} value={cfg.slowFactor} min={1} max={6} step={0.5} unit="×" onChange={(v) => { set({ slowFactor: v }); setSel(null); }} testId="f-tl-slowfactor" />
            </>
          )}
          <NumField label={t(c.ranks)} value={cfg.ranks} min={1} max={6} onChange={(v) => { set({ ranks: v }); setSel(null); }} testId="f-tl-ranks" />
          <NumField label={t(c.overlap)} value={cfg.overlap} min={0} max={1} step={0.25} hint={t(c.overlapHint)} onChange={(v) => { set({ overlap: v }); setSel(null); }} testId="f-tl-overlap" />
          <NumField label={t(c.bandwidth)} value={cfg.bandwidthGB} min={5} max={200} step={5} unit="GB/s" onChange={(v) => { set({ bandwidthGB: v }); setSel(null); }} testId="f-tl-bandwidth" />
          <NumField label={t(c.grad)} value={cfg.gradGB} min={0.5} max={8} step={0.5} unit="GB" onChange={(v) => { set({ gradGB: v }); setSel(null); }} />
          <NumField label={t(c.jitter)} value={cfg.jitter} min={0} max={1} step={0.05} hint={t(c.jitterHint)} onChange={(v) => { set({ jitter: v }); setSel(null); }} testId="f-tl-jitter" />
          <NumField label={t(c.read)} value={cfg.readMs} min={10} max={300} step={5} unit="ms" onChange={(v) => { set({ readMs: v }); setSel(null); }} />
          <NumField label={t(c.decode)} value={cfg.decodeMs} min={5} max={200} step={5} unit="ms" onChange={(v) => { set({ decodeMs: v }); setSel(null); }} />
          <NumField label={t(c.fwd)} value={cfg.fwdMs} min={10} max={200} step={5} unit="ms" onChange={(v) => { set({ fwdMs: v }); setSel(null); }} />
          <NumField label={t(c.bwd)} value={cfg.bwdMs} min={20} max={400} step={10} unit="ms" onChange={(v) => { set({ bwdMs: v }); setSel(null); }} />
          <NumField label={t(c.accum)} value={cfg.accum} min={1} max={3} onChange={(v) => { set({ accum: v }); setSel(null); }} testId="f-tl-accum" />
          <NumField label={t(c.steps)} value={cfg.steps} min={2} max={10} onChange={(v) => { set({ steps: v }); setSel(null); }} />
          <NumField label={t(c.ckptEvery)} value={cfg.ckptEvery} min={0} max={5} onChange={(v) => { set({ ckptEvery: v }); setSel(null); }} testId="f-tl-ckpt" />
          {cfg.ckptEvery > 0 && <NumField label={t(c.ckptMs)} value={cfg.ckptMs} min={0} max={500} step={10} unit="ms" onChange={(v) => { set({ ckptMs: v }); setSel(null); }} />}
          <NumField label={t(c.nonPad)} value={cfg.nonPad} min={0.5} max={1} step={0.01} onChange={(v) => set({ nonPad: v })} />
          <NumField label={t(c.loss)} value={cfg.loss} min={0.3} max={1} step={0.01} onChange={(v) => set({ loss: v })} />
          <NumField label={t(c.seed)} value={cfg.seed} min={1} max={999} onChange={(v) => { set({ seed: v }); setSel(null); }} testId="f-tl-seed" />
        </>
      }
      inspector={
        ex && selSeg ? (
          <div data-testid="f-tl-explain">
            <p>
              <strong>{t(c.explainTitle)}</strong>
            </p>
            <KV rows={[[t(c.segLabel), `${t(segName[selSeg.type])} · rank ${selSeg.rank} · step ${selSeg.step} · ${num(selSeg.t0, 1)}–${num(selSeg.t1, 1)} ms`]]} />
            <p>
              <Rich s={conclusionText(ex).s} vars={conclusionText(ex).vars} />
            </p>
            <h5>{t(c.q1)}</h5>
            <p data-testid="f-tl-explain-dep">
              <Rich s={dependencyText(ex).s} vars={dependencyText(ex).vars} />
            </p>
            <h5>{t(c.q2)}</h5>
            <KV
              rows={[
                [t(c.cat), <span data-testid="f-tl-explain-category">{t(categoryName[ex.category])}</span>],
                [t(c.blocker), <span data-testid="f-tl-explain-blocker">{ex.blockerRank >= 0 ? `rank ${ex.blockerRank}` : '—'}</span>],
                [t(c.upstream), <span data-testid="f-tl-explain-upstream">{t(causeName[ex.upstream])}</span>],
              ]}
            />
            <h5>{t(c.q3)}</h5>
            <ul className="small">
              {ex.observations.map((o, i) => (
                <li key={i}>
                  {t(obsLabel[o.key])} — {obsText(o, lang)}
                </li>
              ))}
            </ul>
            <h5>{t(c.q4)}</h5>
            <p className="small">
              {t(c.alt)}: {t(causeName[ex.alternative])}
            </p>
            <p className="small">{t(ruleOutText[ex.ruleOutMetric])}</p>
          </div>
        ) : selSeg ? (
          <p>{t(c.notWait, { name: t(segName[selSeg.type]), rank: selSeg.rank, t0: num(selSeg.t0, 1), t1: num(selSeg.t1, 1) })}</p>
        ) : selCrit ? (
          <p>{t(c.critNode, { name: t(nodeName[selCrit.type]), who: selCrit.rank >= 0 ? `rank ${selCrit.rank}` : 'all ranks', t0: num(selCrit.start, 1), t1: num(selCrit.end, 1) })}</p>
        ) : (
          <p className="muted">{t(c.none)}</p>
        )
      }
      result={
        <div data-testid="f-tl-result">
          <p>
            <Rich s={slow ? c.rSlow : c.rHealthy} vars={vars} />
          </p>
          {slow && (
            <p>
              <Rich s={input.slowCause === 'network' ? c.rNet : c.rNetOk} vars={vars} />
            </p>
          )}
          <p>
            <Rich s={c.rCrit} vars={vars} />
            {r.checkpoints > 0 && (
              <>
                {' '}
                <Rich s={c.rCkpt} vars={vars} />
              </>
            )}
          </p>
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sP50)} value={num(r.p50, 1)} unit="ms" note={`${t(c.sP95)} ${num(r.p95, 1)} ms`} testId="f-tl-p50" />
        <Stat label={t(c.sSerial)} value={num(r.baselines.serialSum, 1)} unit="ms" note={t(c.baseNote)} testId="f-tl-serial" />
        <Stat label={t(c.sMax)} value={num(r.baselines.overlapMax, 1)} unit="ms" note={t(c.baseNote)} testId="f-tl-max" />
        <Stat label={t(c.sTps)} value={num(r.tokensPerSec, 0)} note={`${t(c.sNonPad)} ${num(r.nonPadTokensPerSec, 0)} · ${t(c.sLoss)} ${num(r.lossTokensPerSec, 0)}`} testId="f-tl-tps" />
        <Stat label={t(c.sSync)} value={num(r.syncWaitPerStep, 1)} unit="ms" tone={r.syncWaitPerStep > 0.05 * r.p50 ? 'warn' : undefined} testId="f-tl-sync" />
        <Stat label={t(c.sExposed)} value={num(r.exposedCommPerStep, 1)} unit="ms" note={t(c.sExposedNote, { comm: vars.comm })} testId="f-tl-exposed" />
        <Stat label={t(c.sNet)} value={num(ratio, 2)} tone={ratio > 1.01 ? 'bad' : 'good'} testId="f-tl-netratio" />
        {r.checkpoints > 0 && <Stat label={t(c.sCkpt)} value={num(r.checkpointPauseTotal, 0)} unit="ms" testId="f-tl-ckpt-total" />}
      </Stats>
      {bad.length > 0 && <Callout tone="bad" title={t(c.inv)}>{bad.slice(0, 3).join('; ')}</Callout>}
      <Timeline lanes={lanes} segs={segs} tMax={r.total} unit="ms" cursor={now} selected={sel} onSelect={setSel} testId="f-tl-timeline" ariaLabel={t(c.aria)} />
      <Legend kinds={['data', 'compute', 'comm', 'control', 'wait']} />
      <p className="muted small">
        {t(c.legendCrit)} {t(c.legendWait)}
      </p>
      <DataTable
        compact
        caption={t(c.tableCap)}
        head={[t(c.hRank), t(c.hNow), t(c.hCompute), t(c.hData), t(c.hRead), t(c.hDecode), t(c.hH2d), t(c.hSync), t(c.hExposed), t(c.hLink)]}
        rows={r.perRank.map((p) => [`rank ${p.rank}`, doing(p.rank), num(p.computeMsPerMicro, 1), num(p.dataWait, 1), num(p.loaderReadMs, 1), num(p.loaderDecodeMs, 1), num(p.h2d, 1), num(p.syncWait, 1), num(p.commExposed, 1), `${num(p.linkBandwidth / 1e9, 1)} GB/s`])}
      />
      <DataTable compact caption={t(c.critCap)} head={(Object.keys(r.criticalByType) as (keyof typeof nodeName)[]).filter((k) => k !== 'take').map((k) => t(nodeName[k]))} rows={[(Object.keys(r.criticalByType) as (keyof typeof nodeName)[]).filter((k) => k !== 'take').map((k) => `${num(r.criticalByType[k], 1)} ms`)]} />
    </LabFrame>
  );
}
