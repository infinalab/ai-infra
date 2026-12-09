import { l, num, type L } from '@/app/i18n';
import { defaultScenario, FOCUS_JOB, simulate, type SchedConfig, type SchedResult } from '@/engine/platform';
import type { IncidentDef, Metric, Outcome } from './types';

/**
 * Faulty situation: the focus job asks for 8 GPUs as a gang with `required` topology while the 8 free GPUs
 * are split 4 + 4 over two domains. The cross-domain slowdown of this job is 1.2 in this incident (a teaching assumption).
 */
export const I3_BASE: SchedConfig = defaultScenario({ gpus: 8, topology: 'required', gang: true, duration: 10, crossDomainSlowdown: 1.2, backfill: false });

const patchFocus = (p: Partial<SchedConfig['jobs'][number]>, cfg: SchedConfig = I3_BASE): SchedConfig => ({ ...cfg, jobs: cfg.jobs.map((j) => (j.id === FOCUS_JOB ? { ...j, ...p } : j)) });
const fmt = (x: number | null) => (x === null ? 'never (within horizon)' : `t = ${x} min`);
const fill = (s: L, v: Record<string, string | number>): L => l(s.zh.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? '')), s.en.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? '')));

/** Resolved: the job finishes earlier than in the baseline, with every requested GPU, and no scheduler invariant is violated. */
export function i3Resolved(r: SchedResult, base: SchedResult = simulate(I3_BASE)): boolean {
  const me = r.runs[FOCUS_JOB];
  const b = base.runs[FOCUS_JOB];
  const want = r.config.jobs.find((j) => j.id === FOCUS_JOB)!.gpus;
  return r.violations.length === 0 && me.finish !== null && b.finish !== null && me.finish < b.finish && me.allocated === want;
}

function metrics(r: SchedResult): Metric[] {
  const me = r.runs[FOCUS_JOB];
  const base = simulate(I3_BASE).runs[FOCUS_JOB];
  const want = r.config.jobs.find((j) => j.id === FOCUS_JOB)!.gpus;
  const others = r.config.jobs.filter((j) => j.id !== FOCUS_JOB).map((j) => r.runs[j.id].finish);
  const better = me.finish !== null && base.finish !== null && me.finish < base.finish;
  return [
    { label: l('atlas-pretrain 排队时长', 'atlas-pretrain time in queue'), value: `${me.waited} min`, tone: me.waited < base.waited ? 'good' : me.waited > base.waited ? 'bad' : 'warn' },
    { label: l('atlas-pretrain 启动 / 完成', 'atlas-pretrain start / finish'), value: `${fmt(me.start)} / ${fmt(me.finish)}`, tone: better ? 'good' : 'bad' },
    { label: l('实际分配 / 请求的 GPU', 'GPUs allocated / requested'), value: `${me.allocated} / ${want}`, tone: me.allocated === want ? 'good' : 'bad' },
    { label: l('占用的 topology domain 数', 'Topology domains used'), value: String(me.domains.length), tone: me.domains.length > 1 ? 'warn' : undefined },
    { label: l('有效运行时长', 'Effective run time'), value: `${me.effectiveDuration} min` },
    { label: l('其他作业最晚完成时间', 'Latest finish among the other jobs'), value: others.some((x) => x === null) ? 'never' : `t = ${Math.max(...(others as number[]))} min` },
    { label: l('调度不变量违例', 'Scheduler invariant violations'), value: String(r.violations.length), tone: r.violations.length === 0 ? 'good' : 'bad' },
  ];
}

const run = (cfg: SchedConfig, note: (r: SchedResult) => L): Outcome => {
  const r = simulate(cfg);
  return { metrics: metrics(r), resolved: i3Resolved(r), note: note(r) };
};

export const incident: IncidentDef = {
  id: 'i3',
  n: 3,
  title: l('GPU 总量充足，作业却因拓扑 / 整组资源约束而排队', 'Enough GPUs in total, yet the job queues on a topology / gang constraint'),
  chapters: ['c05', 'c09'],
  panel: 'd.placement',
  symptom: [
    l('`atlas-pretrain` 在 t = 2 分钟提交，请求 8 张 Teaching GPU。集群看板显示此刻有 8 张空闲 GPU，作业却一直停在 Queued。', '`atlas-pretrain` is submitted at t = 2 min and asks for 8 Teaching GPUs. The cluster dashboard shows 8 free GPUs at that moment, yet the job stays Queued.'),
    l('提交者在频道里说：“资源明明够，调度器是不是卡住了？”有人建议提高 quota，有人建议调高优先级。', 'The submitter writes in the channel: "The resources are clearly there — is the scheduler stuck?" One person suggests raising the quota, another raising the priority.'),
    l('没有任何组件报错；其他小作业在正常启动和结束。', 'No component reports an error; other small jobs start and finish normally.'),
  ],
  baseline: () =>
    run(I3_BASE, (r) => {
      const f = r.frames[2];
      return fill(l('t = 2 时空闲 {free} 张（各 domain：{per}），请求 {g} 张；作业直到 {start} 才启动。等待期间它没有占用任何 GPU，也没有被部分启动。', 'At t = 2, {free} GPUs are free (per domain: {per}) and {g} are requested; the job does not start until {start}. While waiting it holds no GPU and is never started partially.'), { free: f.freeTotal, per: f.freePerDomain.join(' / '), g: 8, start: fmt(r.runs[FOCUS_JOB].start) });
    }),
  evidence: () => {
    const r = simulate(I3_BASE);
    const f = r.frames[2];
    const me = r.runs[FOCUS_JOB];
    const spec = r.config.jobs.find((j) => j.id === FOCUS_JOB)!;
    const reasons = [...new Set(me.waitReasons.map((w) => w.reason))].join(', ');
    const queuedOrder = r.config.jobs.filter((j) => f.state[j.id] === 'Queued').sort((a, b) => b.priority - a.priority).map((j) => `${j.id} (prio ${j.priority})`).join(' > ');
    const releasers = r.config.jobs.filter((j) => j.id !== FOCUS_JOB && r.runs[j.id].finish === me.start);
    const before = me.start !== null && me.start > 0 ? r.frames[me.start - 1] : f;
    return [
      { id: 'total', label: l('t = 2：空闲 GPU 总数 vs 请求', 't = 2: free GPUs in total vs requested'), value: `${f.freeTotal} vs ${spec.gpus}`, key: false, supports: l('总量确实够。这正是现象里让人困惑的部分，但它本身不能说明作业能不能放下。', 'The total is indeed enough. That is the confusing part of the symptom, but by itself it says nothing about whether the job can be placed.') },
      { id: 'perdomain', label: l('t = 2：各 topology domain 的空闲 GPU', 't = 2: free GPUs per topology domain'), value: f.freePerDomain.map((x, d) => `D${d}: ${x}`).join(', '), key: true, supports: l('没有任何一个 domain 有 8 张空闲：空闲资源是碎片化的。', 'No single domain has 8 free: the free capacity is fragmented.') },
      { id: 'request', label: l('作业的资源请求', 'The job\'s resource request'), value: `gpus=${spec.gpus}, gang=${spec.gang}, topology=${spec.topology}`, key: true, supports: l('gang + required：必须一次性拿到全部 8 张，而且在同一个 domain 内。', 'gang + required: all 8 at once, and inside one domain.') },
      { id: 'reason', label: l('调度器记录的排队原因', 'Wait reason recorded by the scheduler'), value: reasons, key: true, supports: l('原因是 topology，不是 quota，也不是总量不足。', 'The reason is topology — not quota, and not insufficient total capacity.') },
      { id: 'quota', label: l('t = 2：research 组已用 / quota', 't = 2: group research used / quota'), value: `${f.usedPerGroup.research ?? 0} / ${r.config.quota.research}`, key: false, supports: l('再加 8 张正好等于 quota，没有超额：可以排除 quota 假设。', 'Eight more exactly meets the quota without exceeding it: this rules out the quota hypothesis.') },
      { id: 'order', label: l('t = 3：队列中按优先级的顺序', 't = 3: queue order by priority'), value: r.config.jobs.filter((j) => r.frames[3].state[j.id] === 'Queued').sort((a, b) => b.priority - a.priority).map((j) => `${j.id} (prio ${j.priority})`).join(' > ') || queuedOrder, key: false, supports: l('它已经排在队首，调高优先级不会改变任何事。', 'It is already at the head of the queue; a higher priority changes nothing.') },
      { id: 'freed', label: l('作业启动那一刻发生了什么', 'What happened at the moment the job started'), value: `t = ${me.start}: ${releasers.map((j) => `${j.id} finished, released ${r.runs[j.id].allocated} GPUs in D${r.runs[j.id].domains.join('/D')}`).join('; ') || 'no release'} (free before: ${before.freePerDomain.map((x, d) => `D${d}: ${x}`).join(', ')})`, key: false, supports: l('一个 domain 刚好腾出整块 8 张的同一分钟，作业启动：调度器没有卡住，它在等一个满足约束的 placement。', 'The job starts in the very minute one domain frees a whole block of 8: the scheduler is not stuck, it is waiting for a placement that satisfies the constraint.') },
    ];
  },
  hypotheses: [
    { id: 'quota', label: l('research 组的 quota 用完了', 'Group research has run out of quota'), correct: false, feedback: l('看 quota 证据：已用 4、quota 12，再加 8 张刚好不超。排队原因字段也不是 quota。', 'Look at the quota evidence: 4 used of 12, and 8 more just fits. The recorded wait reason is not quota either.') },
    { id: 'priority', label: l('优先级太低，被别的作业压住了', 'Its priority is too low and other jobs are ahead'), correct: false, feedback: l('它是队列里优先级最高的作业。排在它后面的 notebook 才是被它挡住的那个。', 'It has the highest priority in the queue. The notebook job behind it is the one being blocked.') },
    { id: 'topology', label: l('8 张空闲 GPU 分散在两个 domain，而作业要求整组资源落在同一个 domain', 'The 8 free GPUs are split over two domains while the job needs the whole gang inside one domain'), correct: true, feedback: l('对。各 domain 空闲 4 / 4，gang + required 两个条件叠加后，没有可行的 placement；总量充足并不矛盾。', 'Right. With 4 / 4 free per domain, gang plus required leaves no feasible placement; a sufficient total is no contradiction.') },
    { id: 'stuck', label: l('调度器卡住了，需要重启', 'The scheduler is stuck and needs a restart'), correct: false, feedback: l('其他作业在正常启动结束，且焦点作业在某个 domain 腾出 8 张的同一分钟就启动了：调度器在按规则工作。', 'Other jobs start and finish normally, and the focus job starts in the very minute a domain frees 8 GPUs: the scheduler is following its rules.') },
  ],
  fixes: [
    {
      id: 'quota',
      label: l('把 research 组的 quota 从 12 提到 16', 'Raise group research\'s quota from 12 to 16'),
      run: () => run({ ...I3_BASE, quota: { ...I3_BASE.quota, research: 16 } }, (r) => fill(l('没有变化：作业仍在 {start} 启动。quota 从来不是约束它的那个条件。', 'No change: the job still starts at {start}. Quota was never the binding constraint.'), { start: fmt(r.runs[FOCUS_JOB].start) })),
    },
    {
      id: 'backfill',
      label: l('开启 backfill，让调度器“更积极”', 'Turn on backfill to make the scheduler "more aggressive"'),
      run: () => run({ ...I3_BASE, backfill: true }, (r) => fill(l('更糟：notebook 在 t = {n} 插进了空位，焦点作业的紧凑 placement 被推迟到 {start}。本模型的 backfill 不为队首作业预留资源。', 'Worse: notebook slips into the free slots at t = {n} and the focus job\'s compact placement is pushed back to {start}. This model\'s backfill makes no reservation for the head job.'), { n: r.runs.notebook.start ?? '—', start: fmt(r.runs[FOCUS_JOB].start) })),
    },
    {
      id: 'nogang',
      label: l('去掉 gang 要求，先用部分 GPU 启动', 'Drop the gang requirement and start with part of the GPUs'),
      run: () => run(patchFocus({ gang: false }), (r) => fill(l('作业立刻以 {a} / 8 张 GPU 启动，但按比例变慢，{finish} 才完成——比等待更晚。对固定 world size 的同步训练，这通常也不是合法配置。', 'The job starts at once with {a} of 8 GPUs but runs proportionally slower and finishes only at {finish} — later than waiting. For synchronous training with a fixed world size this is usually not a valid configuration anyway.'), { a: r.runs[FOCUS_JOB].allocated, finish: fmt(r.runs[FOCUS_JOB].finish) })),
    },
    {
      id: 'preferred',
      label: l('把拓扑要求从 required 改为 preferred（接受跨 domain）', 'Change the topology requirement from required to preferred (accept spreading)'),
      run: () => run(patchFocus({ topology: 'preferred' }), (r) => fill(l('作业在 {start} 跨 {d} 个 domain 启动，有效时长 10 × {k} = {e} 分钟，{finish} 完成，早于等待方案。这个结论依赖减速系数 {k}：超过约 1.4 时应当继续等待。', 'The job starts at {start} across {d} domains, runs 10 × {k} = {e} min and finishes at {finish}, earlier than waiting. The conclusion depends on the slowdown of {k}: above about 1.4, waiting would be the better choice.'), { start: fmt(r.runs[FOCUS_JOB].start), d: r.runs[FOCUS_JOB].domains.length, k: num(r.config.crossDomainSlowdown, 1), e: r.runs[FOCUS_JOB].effectiveDuration, finish: fmt(r.runs[FOCUS_JOB].finish) })),
    },
  ],
  rule: l('判定为解决：atlas-pretrain 的完成时间早于基线，实际分配等于请求的全部 GPU，且调度不变量（不超额、gang 不部分启动、required 不跨 domain、不超 quota）无违例。', 'Resolved when atlas-pretrain finishes earlier than in the baseline, with every requested GPU allocated, and with no scheduler invariant violated (no over-allocation, no partial gang start, no required job across domains, no quota excess).'),
  explanation: [
    l('“空闲 GPU 数量”是一个标量，而 placement 是一个带约束的装箱问题。gang 要求把“能不能启动”变成 all-or-nothing；required 拓扑再要求全部资源落在一个 domain 里。8 = 4 + 4 满足前者的总量，却不满足后者。', '"Free GPUs" is a scalar, while placement is a constrained packing problem. Gang makes starting all-or-nothing; required topology further demands that everything lands in one domain. 8 = 4 + 4 meets the total but not the constraint.'),
    l('调度器在这里做的是正确的事：它既没有部分启动 gang 作业，也没有把不满足拓扑的作业标成 Running。排队原因字段直接给出了答案——排查的第一步是读它，而不是猜 quota 或优先级。', 'The scheduler does the right thing here: it neither starts the gang partially nor marks a job Running whose topology is unmet. The recorded wait reason gives the answer directly — read it first instead of guessing quota or priority.'),
    l('放宽为 preferred 是一次取舍，不是免费的修复：跨 domain 的 collective 通信更慢。本场景中减速系数是 1.2，立即运行在 t = 14 完成，早于等待的 t = 16；若系数是 1.5，立即运行要到 t = 17，等待反而更好。系数必须来自对该作业并行策略与网络的测量，本站只把它当作可编辑的假设。', 'Relaxing to preferred is a trade-off, not a free fix: collectives across domains are slower. With a slowdown of 1.2 here, running now finishes at t = 14, before waiting\'s t = 16; at 1.5 running now would finish at t = 17 and waiting would win. The factor has to come from measuring that job\'s parallelism strategy and network; this site treats it only as an editable assumption.'),
  ],
  nextMetric: l('按原因分类的排队时长（quota / 总量不足 / topology / 队首阻塞）以及每个 domain 的空闲分布。若原因是 quota 或总量不足，各 domain 空闲之和会小于请求，或组内用量会顶到 quota——这两者在这里都不成立。', 'Queue time broken down by reason (quota / insufficient total / topology / head-of-line) together with the free capacity per domain. If the cause were quota or capacity, the per-domain free counts would sum to less than the request or the group\'s usage would sit at its quota — neither holds here.'),
  reference: l('作业排队不是因为容量或 quota，而是因为 gang + required 拓扑没有可行 placement：8 张空闲 GPU 分成 4 + 4。证据是各 domain 的空闲分布和调度器记录的排队原因。可选动作有两个：等待某个 domain 腾空（t = 6 启动、t = 16 完成），或放宽为 preferred 并接受跨 domain 减速（系数 1.2 时 t = 14 完成）。提高 quota 或优先级无效；无预留的 backfill 还会推迟紧凑 placement。', 'The job queues not for capacity or quota but because gang plus required topology has no feasible placement: the 8 free GPUs are split 4 + 4. The evidence is the per-domain free capacity and the wait reason recorded by the scheduler. Two actions exist: wait until one domain empties (start t = 6, finish t = 16), or relax to preferred and accept the cross-domain slowdown (finish t = 14 at a factor of 1.2). Raising quota or priority does nothing; backfill without reservation even delays the compact placement.'),
};
