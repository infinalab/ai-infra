import { useMemo, useState } from 'react';
import { l, num, pct, useT } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import { checkSchedule, idealBubbleFraction, idealUtilization, simulateSchedule, type Idle, type Task } from '@/engine/schedule';
import { Callout, DataTable, Legend, NumField, Rich, Segmented, Stat, Stats } from '@/ui/basic';
import { Timeline, type Seg } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  kind: enumF(['gpipe', '1f1b'] as const, 'gpipe'),
  stages: numF(1, 8, 4, true),
  micro: numF(1, 32, 8, true),
  fwd: numF(0.5, 4, 1),
  bwd: numF(0.5, 4, 2),
  transfer: numF(0, 2, 0),
  slowStage: numF(0, 7, 0, true),
  slowFactor: numF(1, 3, 1),
  hold: enumF(['mbsize', 'batch'] as const, 'mbsize'),
  mbSeqs: numF(1, 16, 4, true),
  repBatch: numF(8, 128, 32, true),
  dp: numF(1, 8, 2, true),
};

const c = {
  title: l('Pipeline schedule：micro-batch、bubble 与 in-flight activations', 'Pipeline schedule: micro-batches, bubble and in-flight activations'),
  intro: l('把模型切成 p 个 stage，把一个 optimizer step 的数据切成 m 个 micro-batch。每个 stage 一次只能做一件事；空闲时间（bubble）从任务图的时间线里量出来，再与公式对照。', 'Cut the model into p stages and the data of one optimizer step into m micro-batches. A stage does one thing at a time; idle time (the bubble) is measured from the timeline of the task graph and then compared with the formula.'),
  kind: l('Schedule', 'Schedule'),
  gpipe: l('GPipe 式（先全部 forward，再全部 backward）', 'GPipe-style (all forward, then all backward)'),
  f1b: l('1F1B（forward 与 backward 交替）', '1F1B (alternate forward and backward)'),
  stages: l('Pipeline stages p', 'Pipeline stages p'),
  micro: l('Micro-batches m', 'Micro-batches m'),
  fwd: l('Forward 时长（每 stage 每 micro-batch）', 'Forward time (per stage per micro-batch)'),
  bwd: l('Backward 时长', 'Backward time'),
  transfer: l('Stage 间传输时间', 'Inter-stage transfer time'),
  slowStage: l('较慢的 stage', 'Slow stage'),
  slowFactor: l('该 stage 的慢倍数', 'Slow-stage factor'),
  slowHint: l('1 = 各 stage 均衡', '1 = balanced stages'),
  hold: l('增加 m 时保持不变的是', 'When m grows, hold fixed'),
  holdMb: l('micro-batch 大小', 'micro-batch size'),
  holdBatch: l('每 replica 的 batch', 'batch per replica'),
  mbSeqs: l('Micro-batch 大小', 'Micro-batch size'),
  repBatch: l('每 DP replica 每 step 的 batch', 'Batch per DP replica per step'),
  dp: l('DP replicas', 'DP replicas'),
  seqs: l('sequences', 'sequences'),
  tu: l('时间单位 (tu)', 'time units (tu)'),
  sTotal: l('一个 step 的总时长', 'Time for one step'),
  sUtil: l('利用率（实测）', 'Utilisation (measured)'),
  sBubble: l('Bubble 占总时间（实测）', 'Bubble share of total (measured)'),
  sBubbleIdeal: l('Bubble ÷ 理想时间（实测）', 'Bubble ÷ ideal time (measured)'),
  sFormula: l('公式值（均衡、无传输）', 'Formula (balanced, no transfer)'),
  sInflight: l('In-flight activations 峰值', 'Peak in-flight activations'),
  sGlobal: l('Global batch', 'Global batch'),
  perStage: l('每个 stage', 'per stage'),
  mbUnit: l('个 micro-batch', 'micro-batches'),
  lane: l('stage', 'stage'),
  aria: l('各 stage 的任务时间线', 'Task timeline per stage'),
  fill: l('fill', 'fill'),
  steady: l('steady', 'steady'),
  drain: l('drain', 'drain'),
  legendTask: l('F/B + 序号 = forward / backward 第几个 micro-batch', 'F/B + index = forward / backward of that micro-batch'),
  legendIdle: l('空闲：fill（首个任务到达前）· steady（两个任务之间）· drain（最后一个任务之后）', 'Idle: fill (before the first task) · steady (between two tasks) · drain (after the last task)'),
  pos: l('t = {t} tu（事件 {i} / {n}）', 't = {t} tu (event {i} / {n})'),
  nowTable: l('当前时刻各 stage 在做什么', 'What each stage is doing now'),
  hStage: l('Stage', 'Stage'),
  hNow: l('当前', 'Now'),
  hIdle: l('空闲合计', 'Idle total'),
  hInflight: l('In-flight 峰值', 'In-flight peak'),
  hActs: l('对应激活', 'Activations held'),
  none: l('点击时间线上的任务或空闲段', 'Click a task or an idle segment on the timeline'),
  iTask: l('任务', 'Task'),
  iIdle: l('空闲段', 'Idle segment'),
  iKind: l('类型', 'Kind'),
  iWhen: l('起止', 'From–to'),
  iDeps: l('依赖', 'Depends on'),
  iWaits: l('在等', 'Waiting for'),
  iWhy: l('原因', 'Why'),
  noDeps: l('无（第一个 stage 的 forward）', 'none (forward on the first stage)'),
  whyFill: l('第一个 micro-batch 还没从上游 stage 传到这里。', 'The first micro-batch has not reached this stage from upstream yet.'),
  whySteady: l('下一个任务的依赖 {dep} 在 t = {t} 才完成（含传输）。', 'The dependency {dep} of the next task is done only at t = {t} (transfer included).'),
  whyDrain: l('本 stage 的任务已全部完成，其他 stage 仍在收尾。', 'This stage has finished all its tasks; other stages are still finishing.'),
  check: l('时间线不变量（依赖、独占、任务数、busy + idle = p × 总时长）', 'Timeline invariants (dependencies, exclusivity, task count, busy + idle = p × total)'),
  ok: l('全部成立', 'all hold'),
  rMatch: l('{kindName}，p = {p}，m = {m}：实测利用率 **{util}**、bubble **{bubble}**，与公式 $m/(m+p-1)$ = {fu}、$(p-1)/(m+p-1)$ = {fb} **一致**。条件成立：各 stage 时长相同、传输时间为 0。', '{kindName}, p = {p}, m = {m}: measured utilisation **{util}** and bubble **{bubble}** **equal** the formulas $m/(m+p-1)$ = {fu} and $(p-1)/(m+p-1)$ = {fb}. The conditions hold: equal stage durations and zero transfer time.'),
  rDiffer: l('{kindName}，p = {p}，m = {m}：实测利用率 **{util}**、bubble **{bubble}**；公式给出 {fu} / {fb}，**不再适用**，因为{why}。时间线才是依据。', '{kindName}, p = {p}, m = {m}: measured utilisation **{util}** and bubble **{bubble}**; the formulas give {fu} / {fb} and **no longer apply**, because {why}. The timeline is the reference.'),
  whyTransfer: l('传输时间不为 0', 'transfer time is not zero'),
  whySlow: l('stage 不均衡', 'the stages are not balanced'),
  whyBoth: l('传输时间不为 0 且 stage 不均衡', 'transfer time is not zero and the stages are not balanced'),
  r1f1b: l('1F1B 的数值来自它自己的任务顺序。在本模型里它的 bubble 与 GPipe 式相同时，改善的是**激活内存**：stage 0 同时持有 **{inf}** 个 micro-batch 的激活，GPipe 式是 **{m}** 个。', '1F1B numbers come from its own task order. Where its bubble equals the GPipe-style one in this model, what improves is **activation memory**: stage 0 holds activations of **{inf}** micro-batches at once, against **{m}** for GPipe-style.'),
  rGpipe: l('GPipe 式要等全部 forward 完成才开始 backward，所以每个 stage 同时持有全部 **{m}** 个 micro-batch 的激活（随 m 增长）。切到 1F1B 看这个数如何变化。', 'GPipe-style starts backward only after all forwards, so every stage holds the activations of all **{m}** micro-batches at once (it grows with m). Switch to 1F1B to see that number change.'),
  rMb: l('增加 m 的两种含义：**保持 micro-batch 大小**（现在 {mb} sequences）→ 每 replica 每 step 处理 m × {mb} = {rep} sequences，global batch = {rep} × {dp} DP replicas = **{global}** sequences；m 个 micro-batch 的梯度累加后才做一次 optimizer step，这就是 accumulation。PP stage 数不乘进 global batch。', 'Raising m can mean two things. **Holding micro-batch size** (now {mb} sequences) → each replica processes m × {mb} = {rep} sequences per step and the global batch is {rep} × {dp} DP replicas = **{global}** sequences; gradients of the m micro-batches are accumulated before one optimizer step — that is accumulation. The number of PP stages does not multiply the global batch.'),
  rBatch: l('**保持每 replica 的 batch**（{rep} sequences）→ micro-batch 缩到 {rep}/m = {mb} sequences，global batch 仍是 **{global}**；bubble 变小，单个 micro-batch 的激活也变小。此面板不随 micro-batch 大小重算任务时长。', '**Holding the batch per replica** ({rep} sequences) → the micro-batch shrinks to {rep}/m = {mb} sequences and the global batch stays **{global}**; the bubble shrinks and so does the activation of one micro-batch. This panel does not rescale task durations with micro-batch size.'),
  rAct: l('Stage 0 的激活峰值 ≈ {inf} 个 micro-batch × {mb} sequences = **{act}** sequences 的激活。', 'Peak activations on stage 0 ≈ {inf} micro-batches × {mb} sequences = activations of **{act}** sequences.'),
  a1: l('任务图：F(s, j) 依赖 F(s−1, j)；B(s, j) 依赖 F(s, j) 与 B(s+1, j)。每个 stage 按固定顺序、一次执行一个任务；传输只延迟依赖到达，不占用 stage。', 'Task graph: F(s, j) depends on F(s−1, j); B(s, j) depends on F(s, j) and B(s+1, j). Each stage runs one task at a time in a fixed order; transfer only delays a dependency and does not occupy a stage.'),
  a2: l('公式 $m/(m+p-1)$ 与 $(p-1)/(m+p-1)$ 只对均衡 stage、零传输的 fill/drain 模型成立；不是所有 1F1B / interleaved schedule 的通式。这里 1F1B 的数值由它自己的时间线量出。', 'The formulas $m/(m+p-1)$ and $(p-1)/(m+p-1)$ hold for the fill/drain model with balanced stages and zero transfer only; they are not a general law for every 1F1B / interleaved schedule. The 1F1B numbers here are measured from its own timeline.'),
  a3: l('两种 bubble 口径是同一段空闲时间除以不同分母：占总时间 (p−1)/(m+p−1)，或相对理想时间 (p−1)/m。', 'The two bubble conventions are the same idle time over different denominators: (p−1)/(m+p−1) of total time, or (p−1)/m relative to ideal time.'),
  a4: l('只模拟一个 optimizer step 内的 pipeline；optimizer 更新、DP 梯度同步、interleaved（虚拟 stage）调度未建模。In-flight activations 只计个数，不换算成字节。', 'Only the pipeline inside one optimizer step is simulated; the optimizer update, DP gradient sync and interleaved (virtual-stage) schedules are not modelled. In-flight activations are counted, not converted to bytes.'),
};

export default function Pipeline() {
  const t = useT();
  const lab = useLabConfig('f.pipeline', '/labs/f/pipeline', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string | null>(null);
  const slowStage = Math.min(cfg.slowStage, cfg.stages - 1);
  const r = useMemo(() => simulateSchedule({ stages: cfg.stages, micro: cfg.micro, fwd: cfg.fwd, bwd: cfg.bwd, transfer: cfg.transfer, kind: cfg.kind, slowStage, slowFactor: cfg.slowFactor }), [cfg, slowStage]);
  const pb = usePlayback(r.events.length, 350);
  const now = r.events[Math.min(pb.i, r.events.length - 1)] ?? 0;
  const bad = useMemo(() => checkSchedule(r), [r]);
  const tasks = useMemo(() => new Map(r.stages.flat().map((x) => [x.id, x])), [r]);
  const idleLabel = { fill: t(c.fill), steady: t(c.steady), drain: t(c.drain) };
  const segs: Seg[] = useMemo(
    () => [
      ...r.stages.flat().map((x): Seg => ({ id: x.id, lane: `s${x.stage}`, t0: x.start, t1: x.end, kind: 'compute', label: `${x.phase}${x.mb}`, title: `${x.phase}${x.mb} @ stage ${x.stage}: ${num(x.start)}–${num(x.end)} tu` })),
      ...r.idle.map((g): Seg => ({ id: g.id, lane: `s${g.stage}`, t0: g.start, t1: g.end, kind: 'wait', label: idleLabel[g.kind], title: `idle (${g.kind}) @ stage ${g.stage}: ${num(g.start)}–${num(g.end)} tu` })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [r, idleLabel.fill, idleLabel.steady, idleLabel.drain],
  );
  const selTask: Task | undefined = sel ? tasks.get(sel) : undefined;
  const selIdle: Idle | undefined = sel ? r.idle.find((g) => g.id === sel) : undefined;

  const fu = idealUtilization(r.input.stages, r.input.micro);
  const fb = idealBubbleFraction(r.input.stages, r.input.micro);
  const balanced = r.input.transfer === 0 && (r.input.slowFactor === 1 || r.input.stages === 1);
  const matches = Math.abs(r.utilization - fu) < 1e-9;
  const mb = cfg.hold === 'mbsize' ? cfg.mbSeqs : cfg.repBatch / cfg.micro;
  const rep = cfg.hold === 'mbsize' ? cfg.mbSeqs * cfg.micro : cfg.repBatch;
  const vars = {
    kindName: cfg.kind === 'gpipe' ? 'GPipe-style' : '1F1B',
    p: r.input.stages,
    m: r.input.micro,
    util: pct(r.utilization),
    bubble: pct(r.bubbleFraction),
    fu: pct(fu),
    fb: pct(fb),
    why: t(r.input.transfer > 0 && !(r.input.slowFactor === 1) ? c.whyBoth : r.input.transfer > 0 ? c.whyTransfer : c.whySlow),
    inf: r.inflightPeak[0],
    mb: num(mb, 2),
    rep,
    dp: cfg.dp,
    global: rep * cfg.dp,
    act: num(r.inflightPeak[0] * mb, 1),
  };
  const doing = (s: number) => {
    const task = r.stages[s].find((x) => x.start <= now + 1e-9 && now < x.end - 1e-9);
    if (task) return `${task.phase}${task.mb}`;
    const g = r.idle.find((x) => x.stage === s && x.start <= now + 1e-9 && now < x.end - 1e-9);
    return g ? `idle · ${idleLabel[g.kind]}` : now >= r.total - 1e-9 ? '—' : 'idle';
  };
  const lastDep = (g: Idle) => {
    const next = g.waitsFor ? tasks.get(g.waitsFor) : undefined;
    if (!next || next.deps.length === 0) return null;
    const deps = next.deps.map((d) => tasks.get(d)!).map((d) => ({ d, at: d.end + (d.stage !== next.stage ? r.input.transfer : 0) }));
    return deps.reduce((a, b) => (b.at > a.at ? b : a));
  };

  return (
    <LabFrame
      id="f.pipeline"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(null)}
      playback={pb}
      playbackLabel={t(c.pos, { t: num(now), i: pb.i + 1, n: r.events.length })}
      controls={
        <>
          <Segmented label={t(c.kind)} value={cfg.kind} onChange={(v) => { set({ kind: v }); setSel(null); }} testId="f-pipe-kind" options={[{ value: 'gpipe', label: t(c.gpipe) }, { value: '1f1b', label: t(c.f1b) }]} />
          <NumField label={t(c.stages)} value={cfg.stages} min={1} max={8} onChange={(v) => { set({ stages: v }); setSel(null); }} testId="f-pipe-stages" />
          <NumField label={t(c.micro)} value={cfg.micro} min={1} max={32} onChange={(v) => { set({ micro: v }); setSel(null); }} testId="f-pipe-micro" />
          <NumField label={t(c.fwd)} value={cfg.fwd} min={0.5} max={4} step={0.5} unit="tu" onChange={(v) => set({ fwd: v })} testId="f-pipe-fwd" />
          <NumField label={t(c.bwd)} value={cfg.bwd} min={0.5} max={4} step={0.5} unit="tu" onChange={(v) => set({ bwd: v })} testId="f-pipe-bwd" />
          <NumField label={t(c.transfer)} value={cfg.transfer} min={0} max={2} step={0.25} unit="tu" onChange={(v) => set({ transfer: v })} testId="f-pipe-transfer" />
          <NumField label={t(c.slowFactor)} value={cfg.slowFactor} min={1} max={3} step={0.25} unit="×" hint={t(c.slowHint)} onChange={(v) => set({ slowFactor: v })} testId="f-pipe-slowfactor" />
          {cfg.slowFactor > 1 && <NumField label={t(c.slowStage)} value={slowStage} min={0} max={cfg.stages - 1} onChange={(v) => set({ slowStage: v })} />}
          <Segmented label={t(c.hold)} value={cfg.hold} onChange={(v) => set({ hold: v })} testId="f-pipe-hold" options={[{ value: 'mbsize', label: t(c.holdMb) }, { value: 'batch', label: t(c.holdBatch) }]} />
          {cfg.hold === 'mbsize' ? <NumField label={t(c.mbSeqs)} value={cfg.mbSeqs} min={1} max={16} unit={t(c.seqs)} onChange={(v) => set({ mbSeqs: v })} /> : <NumField label={t(c.repBatch)} value={cfg.repBatch} min={8} max={128} step={8} unit={t(c.seqs)} onChange={(v) => set({ repBatch: v })} />}
          <NumField label={t(c.dp)} value={cfg.dp} min={1} max={8} onChange={(v) => set({ dp: v })} />
        </>
      }
      inspector={
        selTask ? (
          <KV
            rows={[
              [t(c.iTask), `${selTask.phase}${selTask.mb} @ stage ${selTask.stage}`],
              [t(c.iKind), selTask.phase === 'F' ? 'forward' : 'backward'],
              [t(c.iWhen), `${num(selTask.start)}–${num(selTask.end)} tu`],
              [t(c.iDeps), selTask.deps.length ? selTask.deps.map((d) => `${d} (${num(tasks.get(d)!.end)})`).join(', ') : t(c.noDeps)],
            ]}
          />
        ) : selIdle ? (
          <div data-testid="f-pipe-idle-explain">
            <KV
              rows={[
                [t(c.iIdle), `stage ${selIdle.stage}`],
                [t(c.iKind), idleLabel[selIdle.kind]],
                [t(c.iWhen), `${num(selIdle.start)}–${num(selIdle.end)} tu`],
                [t(c.iWaits), selIdle.waitsFor ?? '—'],
              ]}
            />
            <p>
              {(() => {
                const d = lastDep(selIdle);
                return selIdle.kind === 'drain' ? t(c.whyDrain) : d ? t(c.whySteady, { dep: d.d.id, t: num(d.at) }) : t(c.whyFill);
              })()}
            </p>
          </div>
        ) : (
          <p className="muted">{t(c.none)}</p>
        )
      }
      result={
        <>
          <p data-testid="f-pipe-result">
            <Rich s={matches ? c.rMatch : c.rDiffer} vars={vars} />
          </p>
          <p>
            <Rich s={cfg.kind === '1f1b' ? c.r1f1b : c.rGpipe} vars={vars} />
          </p>
          <p>
            <Rich s={cfg.hold === 'mbsize' ? c.rMb : c.rBatch} vars={vars} /> <Rich s={c.rAct} vars={vars} />
          </p>
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sTotal)} value={num(r.total)} unit="tu" testId="f-pipe-total" />
        <Stat label={t(c.sUtil)} value={pct(r.utilization)} note={`${t(c.sFormula)}: ${pct(fu)}`} tone={matches ? 'good' : 'warn'} testId="f-pipe-util" />
        <Stat label={t(c.sBubble)} value={pct(r.bubbleFraction)} note={`${t(c.sFormula)}: ${pct(fb)}`} tone={matches ? 'good' : 'warn'} testId="f-pipe-bubble" />
        <Stat label={t(c.sBubbleIdeal)} value={pct(r.bubbleOverIdeal)} note={`(p−1)/m = ${pct((r.input.stages - 1) / r.input.micro)}`} testId="f-pipe-bubble-ideal" />
        <Stat label={t(c.sInflight)} value={r.inflightPeak.join(' / ')} note={`${t(c.mbUnit)}, ${t(c.perStage)}`} testId="f-pipe-inflight" />
        <Stat label={t(c.sGlobal)} value={num(rep * cfg.dp, 0)} unit={t(c.seqs)} testId="f-pipe-global" />
      </Stats>
      <Timeline lanes={r.stages.map((_, s) => ({ id: `s${s}`, label: `${t(c.lane)} ${s}` }))} segs={segs} tMax={r.total} unit={t(c.tu)} cursor={now} selected={sel} onSelect={setSel} testId="f-pipe-timeline" ariaLabel={t(c.aria)} />
      <Legend kinds={['compute', 'wait']} />
      <p className="muted small">
        {t(c.legendTask)} · {t(c.legendIdle)}
      </p>
      {!balanced && !matches && <Callout tone="warn"><Rich s={c.a2} /></Callout>}
      <DataTable
        compact
        caption={`${t(c.nowTable)} · ${t(c.check)}: ${bad.length === 0 ? t(c.ok) : bad.slice(0, 3).join('; ')}`}
        head={[t(c.hStage), t(c.hNow), t(c.hIdle), t(c.hInflight), t(c.hActs)]}
        rows={r.stages.map((_, s) => [
          s,
          doing(s),
          `${num(r.idle.filter((g) => g.stage === s).reduce((a, g) => a + g.end - g.start, 0))} tu`,
          r.inflightPeak[s],
          `${num(r.inflightPeak[s] * mb, 1)} ${t(c.seqs)}`,
        ])}
      />
    </LabFrame>
  );
}
