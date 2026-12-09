import { useMemo, useState } from 'react';
import { l, num, useT, type L } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import { compareSpreadVsWait, defaultScenario, domainOf, FOCUS_JOB, simulate, type WaitReason } from '@/engine/platform';
import { Callout, DataTable, NumField, Rich, Segmented, Stat, Stats, Toggle } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  gpus: numF(2, 16, 8, true),
  topology: enumF(['required', 'preferred', 'none'] as const, 'required'),
  gang: boolF(true),
  slowdown: numF(1, 3, 1.5),
  duration: numF(2, 30, 10, true),
  backfill: boolF(false),
};

const REASON: Record<WaitReason, L> = {
  not_submitted: l('尚未提交', 'not submitted yet'),
  quota: l('超出所在组的 quota', 'group quota would be exceeded'),
  insufficient_total: l('空闲 GPU 总量不足', 'not enough free GPUs in total'),
  topology: l('总量够，但不在同一个 topology domain 内', 'enough in total, but not inside one topology domain'),
  head_of_line: l('排在前面的作业还在等（未开启 backfill）', 'a job ahead of it is still waiting (backfill is off)'),
};

const c = {
  title: l('Quota、gang 与拓扑：空闲 GPU 够，为什么还在排队', 'Quota, gang and topology: enough free GPUs, still queued'),
  intro: l('一个 16 张 Teaching GPU 的小集群，两个 topology domain。焦点作业 `atlas-pretrain` 在 t = 2 提交。播放时间，看它何时、在哪里启动。', 'A small cluster of 16 Teaching GPUs in two topology domains. The focus job `atlas-pretrain` is submitted at t = 2. Play time forward and see when and where it starts.'),
  gpus: l('焦点作业请求的 GPU', 'GPUs requested by the focus job'),
  topology: l('拓扑要求', 'Topology requirement'),
  tReq: l('required：同一 domain', 'required: one domain'),
  tPref: l('preferred：尽量同一 domain', 'preferred: one domain if possible'),
  tNone: l('none', 'none'),
  gang: l('Gang（整组资源，all-or-nothing）', 'Gang (all-or-nothing)'),
  gangHint: l('关闭后作业可以先用部分 GPU 启动，按比例变慢', 'When off, the job may start with part of its GPUs and runs proportionally slower'),
  slowdown: l('跨 domain 通信的教学减速系数', 'Teaching slowdown for cross-domain communication'),
  slowHint: l('可编辑的假设，不是测量值', 'An editable assumption, not a measurement'),
  duration: l('紧凑 placement 下的时长', 'Duration with a compact placement'),
  backfill: l('Backfill（后面的作业放得下就先跑，无预留）', 'Backfill (later jobs start if they fit, no reservation)'),
  grid: l('集群（每格一张 GPU；字母 = 作业，· = 空闲）', 'Cluster (one cell per GPU; letter = job, · = free)'),
  queue: l('作业队列（点击一行查看）', 'Job queue (click a row to inspect)'),
  cmp: l('同一请求的两种选择', 'Two choices for the same request'),
  alt: l('表格视图：每个节点的占用', 'Table view: occupancy per node'),
  sFree: l('空闲 GPU（总计）', 'Free GPUs (total)'),
  sDom: l('各 domain 空闲', 'Free per domain'),
  sState: l('焦点作业状态', 'Focus job state'),
  sStart: l('启动 / 完成', 'Start / finish'),
  sWait: l('排队时长', 'Queued for'),
  min: l('分钟', 'min'),
  pos: l('t = {t} 分钟', 't = {t} min'),
  spread: l('现在跨 domain 运行', 'Run now, spread over domains'),
  wait: l('等待紧凑 placement', 'Wait for a compact placement'),
  never: l('时限内未启动', 'not within the horizon'),
  hStart: l('启动', 'Start'),
  hDom: l('Domains', 'Domains'),
  hEff: l('有效时长', 'Effective duration'),
  hFin: l('完成', 'Finish'),
  hOthers: l('其他作业最晚完成', 'Last other job finishes'),
  job: l('作业', 'Job'),
  group: l('Quota 组', 'Quota group'),
  state: l('状态', 'State'),
  why: l('排队原因', 'Why queued'),
  node: l('节点', 'Node'),
  domain: l('Domain', 'Domain'),
  free: l('空闲', 'free'),
  pick: l('点击队列中的一行', 'Click a row of the queue'),
  rTopo: l('在 t = {t}，集群共有 **{free} 张空闲 GPU**，不少于请求的 {g} 张；但它们分布为 {per}，没有一个 domain 能单独放下。`required` 拓扑 + gang 要求全部 GPU 同时落在一个 domain 内，所以作业保持 **Queued**，原因是 placement，不是容量。', 'At t = {t} the cluster has **{free} free GPUs**, no fewer than the {g} requested; but they are split {per}, and no single domain can hold the job. `required` topology plus gang needs every GPU at once inside one domain, so the job stays **Queued** — because of placement, not capacity.'),
  rCmp: l('两种选择：**跨 domain 立即运行**在 t = {s0} 启动，时长 {d} × {k} = {e0} 分钟，t = {f0} 完成；**等待紧凑 placement**在 t = {s1} 启动，时长 {e1} 分钟，t = {f1} 完成。{verdict}', 'Two choices: **run now across domains** starts at t = {s0}, lasts {d} × {k} = {e0} min and finishes at t = {f0}; **wait for a compact placement** starts at t = {s1}, lasts {e1} min and finishes at t = {f1}. {verdict}'),
  vWait: l('等待反而早 {x} 分钟完成。', 'Waiting finishes {x} min earlier.'),
  vSpread: l('立即运行早 {x} 分钟完成。', 'Running now finishes {x} min earlier.'),
  vTie: l('两者同时完成。', 'Both finish at the same time.'),
  rBreak: l('在本场景中，减速系数约为 **{b}** 时两者打平：低于它立即运行更划算，高于它应当等待。', 'In this scenario the two break even at a slowdown of about **{b}**: below it running now wins, above it waiting wins.'),
  rSame: l('当前配置下两种选择得到相同的 placement（请求能在一个 domain 内立即满足，或永远无法跨域获得更多），没有取舍可言。', 'With this configuration both choices give the same placement (the request fits one domain immediately, or spreading gains nothing), so there is no trade-off to make.'),
  rQuota: l('作业排队的原因是 **quota**：research 组的 quota 是 {q} 张，已占用 {u} 张，再加 {g} 张会超额。此时空闲 GPU 有 {free} 张——空闲不等于可用。', 'The job is queued because of **quota**: group research may use {q} GPUs, {u} are in use, and {g} more would exceed it. {free} GPUs are free at that moment — free is not the same as available to you.'),
  rElastic: l('关闭 gang 后，作业在 t = {s} 以 {a} / {g} 张 GPU 启动，按比例变慢：有效时长 {e} 分钟，t = {f} 完成。对需要固定 world size 的同步训练，这通常不是可选项。', 'With gang off the job starts at t = {s} with {a} of {g} GPUs and runs proportionally slower: {e} min effective, finishing at t = {f}. For synchronous training that needs a fixed world size this is usually not an option.'),
  rNow: l('焦点作业在 t = {s} 启动（{dom} 个 domain，{a} 张 GPU），t = {f} 完成。', 'The focus job starts at t = {s} ({dom} domain(s), {a} GPUs) and finishes at t = {f}.'),
  rBackfill: l('Backfill 开启时，`notebook` 在 t = {n} 先占用了空位；本模型的 backfill 没有为队首作业预留资源，所以焦点作业的紧凑启动被推迟到 t = {s}。', 'With backfill on, `notebook` takes the free slots at t = {n}; this model\'s backfill makes no reservation for the head job, so the focus job\'s compact start slips to t = {s}.'),
  a1: l('调度策略是本站的教学策略：按 priority 降序、提交时间、id 排序；placement 先找能整体放下的、剩余最少的 domain（best fit），放不下且允许时按空闲从多到少跨 domain。它不是 Kueue、Slurm 或任何真实调度器的算法。', 'The scheduling policy is this site\'s teaching policy: order by priority (descending), submit time, id; placement first looks for the fullest domain that still fits the whole job (best fit) and, when allowed, otherwise spreads over domains from most to least free. It is not the algorithm of Kueue, Slurm or any real scheduler.'),
  a2: l('`required` 无法满足时作业继续排队，是本模型的设定。Kueue 文档说明了 required 要求所有 pod 在同一拓扑域、preferred 放不下时可跨域；未说明 required 初次无法满足时的行为。', 'A job whose `required` topology cannot be met keeps waiting — a choice of this model. The Kueue documentation says required puts all pods in one topology domain and preferred may spread when it does not fit; it does not say what happens when required cannot be met at first admission.'),
  a3: l('跨 domain 的减速用一个常数系数表示：有效时长 = 时长 × 系数。真实影响取决于并行策略、collective 的规模与网络，本模型不估计它。', 'Cross-domain slowdown is a single constant: effective duration = duration × factor. The real effect depends on the parallelism strategy, the size of the collectives and the network; this model does not estimate it.'),
  a4: l('没有抢占、没有运行中迁移、没有节点故障；作业启动后分配不再变化。一个 tick 是一个教学分钟。Admitted / Initializing 被合并进启动瞬间。', 'No pre-emption, no migration, no node failures; allocations never change after start. One tick is one teaching minute. Admitted and Initializing are folded into the start instant.'),
};

export default function Placement() {
  const t = useT();
  const lab = useLabConfig('d.placement', '/labs/d/placement', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string>(FOCUS_JOB);
  const scenario = useMemo(() => defaultScenario({ gpus: cfg.gpus, topology: cfg.topology, gang: cfg.gang, duration: cfg.duration, crossDomainSlowdown: cfg.slowdown, backfill: cfg.backfill }), [cfg]);
  const r = useMemo(() => simulate(scenario), [scenario]);
  const cmp = useMemo(() => compareSpreadVsWait(scenario), [scenario]);
  const pb = usePlayback(r.frames.length, 600);
  const f = r.frames[Math.min(pb.i, r.frames.length - 1)];
  const { cluster, jobs } = r.config;
  const letter = new Map(jobs.map((j, i) => [j.id, String.fromCharCode(65 + i)]));
  const idx = new Map(jobs.map((j, i) => [j.id, i]));
  const me = r.runs[FOCUS_JOB];
  const spec = jobs.find((j) => j.id === FOCUS_JOB)!;
  const fin = (x: number | null) => (x === null ? t(c.never) : String(x));
  // First tick at which the focus job waits although enough GPUs are free in total.
  const topoFrame = r.frames.find((x) => x.reason[FOCUS_JOB] === 'topology');
  const quotaFrame = r.frames.find((x) => x.reason[FOCUS_JOB] === 'quota');
  const differs = cmp.spread.start !== cmp.wait.start || cmp.spread.finish !== cmp.wait.finish;
  const delta = cmp.spread.finish !== null && cmp.wait.finish !== null ? Math.abs(cmp.spread.finish - cmp.wait.finish) : 0;
  const selSpec = jobs.find((j) => j.id === sel);
  const selRun = r.runs[sel];
  const othersMax = (o: Record<string, number | null>) => (Object.values(o).some((x) => x === null) ? t(c.never) : String(Math.max(...(Object.values(o) as number[]))));
  return (
    <LabFrame
      id="d.placement"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(FOCUS_JOB)}
      playback={pb}
      playbackLabel={t(c.pos, { t: f.t })}
      controls={
        <>
          <NumField label={t(c.gpus)} value={cfg.gpus} min={2} max={16} step={2} onChange={(v) => set({ gpus: v })} unit="GPU" testId="d-place-gpus" />
          <Segmented label={t(c.topology)} value={cfg.topology} onChange={(v) => set({ topology: v })} testId="d-place-topology" options={[{ value: 'required', label: t(c.tReq) }, { value: 'preferred', label: t(c.tPref) }, { value: 'none', label: t(c.tNone) }]} />
          <Toggle label={t(c.gang)} checked={cfg.gang} onChange={(v) => set({ gang: v })} hint={t(c.gangHint)} testId="d-place-gang" />
          <NumField label={t(c.slowdown)} value={cfg.slowdown} min={1} max={3} step={0.1} onChange={(v) => set({ slowdown: v })} unit="×" hint={t(c.slowHint)} testId="d-place-slowdown" />
          <NumField label={t(c.duration)} value={cfg.duration} min={2} max={30} onChange={(v) => set({ duration: v })} unit={t(c.min)} testId="d-place-duration" />
          <Toggle label={t(c.backfill)} checked={cfg.backfill} onChange={(v) => set({ backfill: v })} testId="d-place-backfill" />
        </>
      }
      inspector={
        selSpec && selRun ? (
          <KV
            rows={[
              [t(c.job), `${letter.get(sel)} · ${sel}`],
              [t(c.group), `${selSpec.group} (quota ${r.config.quota[selSpec.group] ?? '∞'})`],
              ['GPUs', `${selRun.allocated || '—'} / ${selSpec.gpus}`],
              ['priority', String(selSpec.priority)],
              ['topology', selSpec.topology],
              ['gang', String(selSpec.gang)],
              ['submit', `t = ${selSpec.submit}`],
              [t(c.state), `${f.state[sel]} (t = ${f.t})`],
              [t(c.why), f.state[sel] === 'Queued' ? t(REASON[f.reason[sel]]) : '—'],
              [t(c.hStart), fin(selRun.start)],
              [t(c.hFin), fin(selRun.finish)],
              [t(c.hDom), selRun.domains.length ? selRun.domains.map((d) => `D${d}`).join(', ') : '—'],
              [t(c.hEff), selRun.effectiveDuration ? `${selRun.effectiveDuration} ${t(c.min)}` : '—'],
              [t(c.sWait), `${selRun.waited} ${t(c.min)}`],
            ]}
          />
        ) : (
          <p className="muted">{t(c.pick)}</p>
        )
      }
      result={
        <div data-testid="d-place-result">
          {topoFrame && (
            <p>
              <Rich s={c.rTopo} vars={{ t: topoFrame.t, free: topoFrame.freeTotal, g: spec.gpus, per: topoFrame.freePerDomain.map((x, d) => `D${d}: ${x}`).join(' / ') }} />
            </p>
          )}
          {quotaFrame && (
            <p>
              <Rich s={c.rQuota} vars={{ q: r.config.quota[spec.group], u: (quotaFrame.usedPerGroup[spec.group] ?? 0), g: spec.gpus, free: quotaFrame.freeTotal }} />
            </p>
          )}
          {me.start !== null && me.allocated < spec.gpus ? (
            <p>
              <Rich s={c.rElastic} vars={{ s: me.start, a: me.allocated, g: spec.gpus, e: me.effectiveDuration, f: fin(me.finish) }} />
            </p>
          ) : (
            me.start !== null && (
              <p>
                <Rich s={c.rNow} vars={{ s: me.start, dom: me.domains.length, a: me.allocated, f: fin(me.finish) }} />
              </p>
            )
          )}
          {cfg.gang &&
            (differs && cmp.spread.finish !== null && cmp.wait.finish !== null ? (
              <>
                <p>
                  <Rich
                    s={c.rCmp}
                    vars={{ s0: fin(cmp.spread.start), d: spec.duration, k: cmp.spread.domains > 1 ? num(r.config.crossDomainSlowdown, 1) : '1', e0: cmp.spread.effectiveDuration, f0: cmp.spread.finish, s1: fin(cmp.wait.start), e1: cmp.wait.effectiveDuration, f1: cmp.wait.finish, verdict: t(cmp.earlier === 'wait' ? c.vWait : cmp.earlier === 'spread' ? c.vSpread : c.vTie, { x: delta }) }}
                  />
                </p>
                {cmp.breakEvenSlowdown !== null && (
                  <p>
                    <Rich s={c.rBreak} vars={{ b: num(cmp.breakEvenSlowdown, 2) }} />
                  </p>
                )}
              </>
            ) : (
              <p>
                <Rich s={c.rSame} />
              </p>
            ))}
          {cfg.backfill && r.runs.notebook.start !== null && me.start !== null && r.runs.notebook.start < me.start && cfg.topology === 'required' && (
            <p>
              <Rich s={c.rBackfill} vars={{ n: r.runs.notebook.start, s: me.start }} />
            </p>
          )}
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sFree)} value={f.freeTotal} unit="GPU" testId="d-place-free" />
        <Stat label={t(c.sDom)} value={f.freePerDomain.map((x, d) => `D${d}: ${x}`).join(' · ')} testId="d-place-freedom" />
        <Stat label={t(c.sState)} value={f.state[FOCUS_JOB]} tone={f.state[FOCUS_JOB] === 'Queued' ? 'warn' : f.state[FOCUS_JOB] === 'Completed' ? 'good' : undefined} note={f.state[FOCUS_JOB] === 'Queued' ? t(REASON[f.reason[FOCUS_JOB]]) : undefined} testId="d-place-state" />
        <Stat label={t(c.sStart)} value={`${fin(me.start)} / ${fin(me.finish)}`} unit={t(c.min)} testId="d-place-startfinish" />
        <Stat label={t(c.sWait)} value={me.waited} unit={t(c.min)} testId="d-place-waited" />
      </Stats>
      <h4>{t(c.grid)}</h4>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }} role="img" aria-label={`${t(c.grid)}: ${f.freePerDomain.map((x, d) => `D${d} ${x} ${t(c.free)}`).join(', ')}`} data-testid="d-place-grid">
        {Array.from({ length: cluster.domains }, (_, d) => (
          <div key={d} style={{ border: '1px solid var(--lab-line)', borderRadius: 10, padding: 8, background: 'var(--lab-panel)' }}>
            <div style={{ fontSize: '0.8rem', marginBottom: 6 }} className="muted">
              Domain D{d} · {f.freePerDomain[d]} {t(c.free)}
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {Array.from({ length: cluster.nodesPerDomain }, (_, k) => d * cluster.nodesPerDomain + k).map((n) => (
                <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span className="mono muted" style={{ fontSize: '0.76rem', width: 44 }}>
                    node{n}
                  </span>
                  {f.nodes[n].map((id, g) => (
                    <span
                      key={g}
                      className={id ? `tok doc d${(idx.get(id) ?? 0) % 6}` : 'tok pad'}
                      style={{ width: 26, textAlign: 'center', fontWeight: id === FOCUS_JOB ? 800 : 500, outline: id !== null && id === sel ? '2px solid #fff' : undefined, background: id === FOCUS_JOB ? '#2a2233' : undefined }}
                      title={id ?? t(c.free)}
                    >
                      {id ? letter.get(id) : '·'}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {f.state[FOCUS_JOB] === 'Queued' && f.reason[FOCUS_JOB] === 'topology' && (
        <Callout tone="warn" testId="d-place-why">
          {t(l('空闲 {free} ≥ 请求 {g}，但每个 domain 最多只有 {m} 张空闲：作业没有被部分启动，也没有被标成 Running。', 'Free {free} ≥ requested {g}, yet no domain has more than {m} free: the job was neither started partially nor marked Running.'), { free: f.freeTotal, g: spec.gpus, m: Math.max(...f.freePerDomain) })}
        </Callout>
      )}
      <h4>{t(c.queue)}</h4>
      <div className="table-wrap">
        <table className="compact" data-testid="d-place-queue">
          <thead>
            <tr>
              {['', t(c.job), 'GPU', t(c.state), t(c.why), t(c.hStart), t(c.hFin), t(c.group), 'prio', 'topology', 'gang'].map((h, i) => (
                <th key={i} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} onClick={() => setSel(j.id)} style={{ cursor: 'pointer', outline: sel === j.id ? '1px solid #fff' : undefined }}>
                <td>
                  <span className={`tok doc d${(idx.get(j.id) ?? 0) % 6}`}>{letter.get(j.id)}</span>
                </td>
                <td>
                  <button type="button" onClick={() => setSel(j.id)} aria-pressed={sel === j.id} style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', padding: 0, cursor: 'pointer', textDecoration: 'underline', fontWeight: j.id === FOCUS_JOB ? 700 : 400 }} data-testid={`d-place-job-${j.id}`}>
                    {j.id}
                  </button>
                </td>
                <td>{j.gpus}</td>
                <td>{f.state[j.id]}</td>
                <td>{f.state[j.id] === 'Queued' ? t(REASON[f.reason[j.id]]) : '—'}</td>
                <td>{fin(r.runs[j.id].start)}</td>
                <td>{fin(r.runs[j.id].finish)}</td>
                <td>{j.group}</td>
                <td>{j.priority}</td>
                <td>{j.topology}</td>
                <td>{j.gang ? '✓' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{t(c.cmp)}</h4>
      <div data-testid="d-place-compare">
        <DataTable
          compact
          head={['', t(c.hStart), t(c.hDom), 'GPU', t(c.hEff), t(c.hFin), t(c.hOthers)]}
          rows={[
            [t(c.spread), fin(cmp.spread.start), cmp.spread.domains || '—', cmp.spread.allocated || '—', cmp.spread.effectiveDuration || '—', <strong key="a">{fin(cmp.spread.finish)}{cmp.earlier === 'spread' ? ' ▲' : ''}</strong>, othersMax(cmp.spread.others)],
            [t(c.wait), fin(cmp.wait.start), cmp.wait.domains || '—', cmp.wait.allocated || '—', cmp.wait.effectiveDuration || '—', <strong key="b">{fin(cmp.wait.finish)}{cmp.earlier === 'wait' ? ' ▲' : ''}</strong>, othersMax(cmp.wait.others)],
          ]}
        />
      </div>
      <details>
        <summary>{t(c.alt)}</summary>
        <DataTable
          compact
          caption={t(c.pos, { t: f.t })}
          head={[t(c.node), t(c.domain), 'GPU 0…', t(c.free)]}
          rows={f.nodes.map((row, n) => [`node${n}`, `D${domainOf(cluster, n)}`, row.map((id) => id ?? '·').join(' | '), row.filter((x) => x === null).length])}
        />
      </details>
    </LabFrame>
  );
}
