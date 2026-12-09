import { useMemo, useState } from 'react';
import { l, num, useT, type L } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig } from '@/app/labconfig';
import { CHECKLIST, DEFAULT_CKPT, failDuringWriteOf, RESUME_VARIANTS, simulateCheckpoint, verify, type ChecklistItem, type CkptConfig, type IntegrityProblem, type ResumeVariant, type RestoreStatus, type TSeg } from '@/engine/checkpoint';
import { buildRunManifest } from '@/engine/platform';
import { Btn, Callout, DataTable, Legend, NumField, Rich, Segmented, Select, Stat, Stats, Toggle, type KindId } from '@/ui/basic';
import { Timeline, type Seg } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  mode: enumF(['sync', 'async'] as const, DEFAULT_CKPT.mode),
  interval: numF(1, 12, DEFAULT_CKPT.interval, true),
  writeTime: numF(1, 30, DEFAULT_CKPT.writeTime, true),
  slots: numF(1, 4, DEFAULT_CKPT.stagingSlots, true),
  fail: boolF(true),
  failAt: numF(0, 120, DEFAULT_CKPT.failAt ?? 41),
  variant: enumF(RESUME_VARIANTS, 'consistent'),
  check: boolF(true),
  resumeDp: numF(1, 4, 2, true),
  seed: numF(0, 999, DEFAULT_CKPT.seed, true),
};

const ITEM: Record<ChecklistItem, L> = {
  model_params: l('模型参数', 'Model parameters'),
  optimizer_state: l('Optimizer states（如动量、二阶矩）', 'Optimizer states (e.g. momentum, second moments)'),
  scheduler_step: l('Scheduler / global step', 'Scheduler / global step'),
  rng: l('RNG 状态', 'RNG state'),
  scaler: l('Precision / scaler 状态（适用时）', 'Precision / scaler state (if used)'),
  dataset_release: l('Dataset release id', 'Dataset release id'),
  loader_position: l('Sampler / mixture / loader 位置（每个 replica）', 'Sampler / mixture / loader position (per replica)'),
  run_config: l('Tokenizer / code / environment / parallelism 配置', 'Tokenizer / code / environment / parallelism config'),
  checksums: l('每个分片的 checksum', 'Per-shard checksums'),
  commit_marker: l('COMMIT 标记', 'COMMIT marker'),
};
const STATUS: Record<RestoreStatus, { s: L; glyph: string }> = {
  restored: { s: l('已恢复', 'restored'), glyph: '▲' },
  reset: { s: l('重置', 'reset'), glyph: '✕' },
  from_manifest: { s: l('仅来自 run manifest', 'from run manifest only'), glyph: '◆' },
  mixed: { s: l('混合（两个快照）', 'mixed (two snapshots)'), glyph: '✕' },
  stale: { s: l('旧快照的值', 'stale (older snapshot)'), glyph: '✕' },
  verified: { s: l('已校验', 'verified'), glyph: '▲' },
  not_checked: { s: l('未校验', 'not checked'), glyph: '✕' },
  absent: { s: l('不适用', 'n/a'), glyph: '–' },
};
const VAR: Record<ResumeVariant, L> = {
  weights_only: l('只加载权重', 'Weights only'),
  no_loader: l('训练状态，缺 loader 状态', 'Training state, no loader state'),
  consistent: l('一致快照', 'Consistent snapshot'),
  latest_unchecked: l('按目录名取“最新”', '"Latest" by directory name'),
};
const PROBLEM: Record<IntegrityProblem, L> = {
  missing_commit: l('没有 COMMIT 标记', 'no COMMIT marker'),
  missing_file: l('缺少文件', 'a file is missing'),
  partial_file: l('文件只写了一部分', 'a file is only partly written'),
  checksum_mismatch: l('checksum 不匹配', 'checksum mismatch'),
};

const c = {
  title: l('Checkpoint、故障与恢复：回到哪一步、接着读哪一条样本', 'Checkpoint, failure and resume: which step, and which sample comes next'),
  intro: l('24 个 optimizer step、2 个 DP replica 的小训练。周期性写 checkpoint，在某个时刻注入故障，再选择一种恢复方式，观察回滚、重放和样本轨迹。', 'A small run of 24 optimizer steps on 2 DP replicas. Checkpoints are written periodically, a failure is injected at some time, and you choose how to resume — then watch rollback, replay and the sample trail.'),
  mode: l('写入方式', 'Write mode'),
  mSync: l('同步', 'Synchronous'),
  mAsync: l('异步', 'Asynchronous'),
  interval: l('Checkpoint 间隔', 'Checkpoint interval'),
  writeTime: l('写入 + 上传耗时', 'Write + upload time'),
  slots: l('Staging 容量（仅异步）', 'Staging capacity (async only)'),
  slotsUnit: l('个快照', 'snapshots'),
  fail: l('注入故障', 'Inject a failure'),
  failAt: l('故障时刻', 'Failure time'),
  midWrite: l('把故障放到某次写入的中途', 'Put the failure in the middle of a write'),
  variant: l('恢复方式', 'Resume variant'),
  check: l('加载前做完整性校验', 'Verify integrity before loading'),
  checkHint: l('只有“按目录名取最新”可以关闭它', 'Only "latest by directory name" can turn it off'),
  resumeDp: l('恢复后的 DP replica 数', 'DP replicas after the restart'),
  resumeDpHint: l('仅对“一致快照”生效；改变它会重启 epoch 计划', 'Only for "consistent snapshot"; changing it restarts the epoch plan'),
  seed: l('数据顺序种子', 'Data-order seed'),
  steps: l('step', 'steps'),
  timeline: l('时间线（点击任意片段查看）', 'Timeline (click any segment)'),
  lTrain1: l('Attempt 1 训练', 'Attempt 1 train'),
  lCk1: l('Attempt 1 写入', 'Attempt 1 writes'),
  lTrain2: l('Attempt 2 训练', 'Attempt 2 train'),
  lCk2: l('Attempt 2 写入', 'Attempt 2 writes'),
  legendLost: l('✕ 红色 step = 已计算但被回滚；红色写入 = 未完成', '✕ red step = computed, then rolled back; red write = incomplete'),
  sRecovery: l('恢复点', 'Recovery point'),
  sRolled: l('回滚的 step', 'Rolled-back steps'),
  sReexec: l('重新执行的 step', 'Re-executed steps'),
  sTwice: l('被消费两次的样本', 'Samples consumed twice'),
  sNever: l('从未被消费的样本', 'Samples never consumed'),
  sPause: l('写 checkpoint 造成的停顿', 'Pause caused by checkpointing'),
  sBacklog: l('上传积压（峰值）', 'Upload backlog (peak)'),
  sLost: l('丢失的墙钟时间', 'Wall-clock time lost'),
  noValid: l('无有效恢复点', 'no valid recovery point'),
  initial: l('初始状态（step 0）', 'initial state (step 0)'),
  noFail: l('未发生故障', 'no failure'),
  ckpts: l('Checkpoint 目录', 'Checkpoint directories'),
  hStatus: l('状态', 'Status'),
  hFiles: l('文件（已写入比例）', 'Files (fraction written)'),
  hVerify: l('校验', 'Verification'),
  hUse: l('恢复时', 'At resume'),
  committed: l('▲ committed', '▲ committed'),
  incomplete: l('✕ incomplete', '✕ incomplete'),
  ok: l('通过', 'passes'),
  loaded: l('← 被加载', '← loaded'),
  rejected: l('被拒绝', 'rejected'),
  trail: l('样本轨迹：每格是计划中的一个样本位置，数字 = 最终模型谱系中它被消费的次数', 'Sample trail: each cell is one planned sample position; the number = how often the surviving lineage consumed it'),
  trailLegend: l('1 = 恰好一次 · 2+ = 重复（橙框）· 0 = 从未消费（红色虚线）', '1 = exactly once · 2+ = duplicate (amber frame) · 0 = never consumed (red dashed)'),
  replica: l('Replica', 'Replica'),
  once: l('一次', 'once'),
  twice: l('多于一次', 'more than once'),
  never: l('从未', 'never'),
  checklist: l('Checkpoint 清单：每种恢复方式实际恢复了什么', 'Checkpoint checklist: what each resume variant actually restores'),
  item: l('状态项', 'State item'),
  guarantees: l('这种恢复方式给出的保证', 'Guarantees given by this resume'),
  g1: l('配置可追踪', 'Config traceable'),
  g2: l('统计可复现', 'Statistically reproducible'),
  g3: l('精确恢复同一数据位置', 'Exact data position'),
  g4: l('Bitwise deterministic', 'Bitwise deterministic'),
  yes: l('▲ 是', '▲ yes'),
  no: l('✕ 否', '✕ no'),
  notClaimed: l('– 本模型不作此声明', '– not claimed by this model'),
  pick: l('点击时间线上的片段', 'Click a segment of the timeline'),
  kSeg: l('片段', 'segment'),
  kTime: l('时间', 'time'),
  kSamples: l('样本', 'samples'),
  kFate: l('结果', 'outcome'),
  kept: l('保留在恢复后的状态里', 'kept in the restored state'),
  lostStep: l('已计算，随后被回滚', 'computed, then rolled back'),
  unit: l('教学秒', 'teaching s'),
  rNoFail: l('没有故障：{n} 个 checkpoint 全部提交。{mode} 写入让训练总共停顿 **{pause} s**，全程 {done} s。', 'No failure: all {n} checkpoints committed. {mode} writes paused training for **{pause} s** in total; the run took {done} s.'),
  rSyncAsync: l('同一配置下，同步写入总停顿 {ps} s，异步 {pa} s；异步的代价是最多同时 {b} 个快照（{gb} GB，教学假设）留在主机内存 / staging 中等待上传。', 'With the same settings synchronous writes pause for {ps} s in total and asynchronous ones for {pa} s; the price of async is up to {b} snapshots at once ({gb} GB, a teaching assumption) held in host memory / staging while they upload.'),
  rBack: l('间隔（{iv} s 的训练）短于一次上传（{w} s）：积压达到 staging 上限 {slots} 后，训练被迫等待——异步在这里退化为部分同步。', 'The interval ({iv} s of training) is shorter than one upload ({w} s): once the backlog hits the staging limit of {slots}, training has to wait — async degrades to partly synchronous here.'),
  rFail: l('故障在 t = {tf} s，当时已完成 step {last}。最新的目录是 {newest}（{newestState}）；{loadedLine}', 'The failure strikes at t = {tf} s, with step {last} finished. The newest directory is {newest} ({newestState}); {loadedLine}'),
  rLoaded: l('恢复加载 **{id}**。', 'the restart loads **{id}**.'),
  rScratch: l('没有任何已提交的 checkpoint，只能从初始状态重来。', 'no committed checkpoint exists, so the run starts over from the initial state.'),
  rRejectedLine: l('完整性校验拒绝了 {ids}（{why}）。', 'The integrity check rejected {ids} ({why}).'),
  rConsistent: l('**一致快照**：模型、optimizer、global step 与每个 replica 的数据位置都来自 step {c} 的同一个逻辑快照。回滚 {rb} 个 step，并用**相同的样本**重放它们；最终谱系中没有重复，也没有漏读。丢失 {lost} s 的计算。', '**Consistent snapshot**: model, optimizer, global step and each replica\'s data position all come from the same logical snapshot at step {c}. {rb} steps are rolled back and replayed with **the same samples**; the surviving lineage has no duplicates and no skips. {lost} s of compute are lost.'),
  rNoLoader: l('**缺 loader 状态**：模型与 optimizer 正确地回到 step {c}，但数据位置回到 0。剩下的 {rem} 个 step 重新读取计划开头的样本：**{dup} 个样本被消费两次，{skip} 个样本从未被消费**。loss 曲线未必显出异常——这正是它危险的地方。', '**No loader state**: model and optimizer correctly return to step {c}, but the data position returns to 0. The remaining {rem} steps re-read the start of the plan: **{dup} samples are consumed twice and {skip} are never consumed**. The loss curve need not look wrong — which is what makes this dangerous.'),
  rWeights: l('**只加载权重**：参数来自 step {c}，但 optimizer 状态清零、global step 回到 0。LR schedule 重新 warm-up（下一步实际 LR 为峰值的 {lra}，计划应为 {lri}），数据从头读起：{dup} 个样本被消费两次，最终模型包含 {upd} 次更新而不是计划的 {T} 次。这是用于微调或推理的“加载权重”，不是“恢复训练”。', '**Weights only**: parameters come from step {c}, but optimizer state is zeroed and the global step is back at 0. The LR schedule warms up again (next step uses {lra} of peak LR where the plan says {lri}) and data restarts: {dup} samples are consumed twice and the final model contains {upd} updates instead of the planned {T}. This is "loading weights" for fine-tuning or inference, not "resuming training".'),
  rHazard: l('**危险**：未做校验就加载了未完成的 {id}。参数分片分别来自 step [{shards}]，而 step 计数与数据位置来自 step {meta}——这组状态**不属于任何一个逻辑快照**。下方样本轨迹看起来完全正常，这正说明只看数据侧无法发现它。本模型不把它算作有效恢复点。', '**Hazard**: the incomplete {id} was loaded without verification. Parameter shards come from steps [{shards}] while the step counter and data position come from step {meta} — this set of state **belongs to no single logical snapshot**. The sample trail below looks perfectly normal, which shows that the data side alone cannot reveal it. This model does not count it as a valid recovery point.'),
  rWorld: l('**World size 从 {a} 改为 {b}**：旧的每-replica 位置无法直接沿用，本模型只支持“重启 epoch 计划”：新 epoch、新顺序，从位置 0 开始。结果是 {dup} 个样本重复、{skip} 个漏读；不保证样本顺序，也不保证精确位置。', '**World size changed from {a} to {b}**: the old per-replica positions cannot be carried over, and this model supports only "restart the epoch plan": a new epoch, a new order, from position 0. The result is {dup} duplicated and {skip} skipped samples; neither sample order nor exact position is guaranteed.'),
  a1: l('时间单位是教学秒；step 耗时 2 s、快照拷贝 1 s、快照大小 84 GB 都是固定的教学假设，不是任何硬件的测量值。', 'Time is in teaching seconds; 2 s per step, 1 s per snapshot copy and 84 GB per snapshot are fixed teaching assumptions, not measurements of any hardware.'),
  a2: l('一个 checkpoint = 每个 DP replica 一个参数 + optimizer 分片，加一个元数据文件（step、RNG、scaler、loader 位置、配置），按顺序写入，最后发布 COMMIT 标记。真实格式与写入顺序因框架而异。', 'A checkpoint = one parameter + optimizer shard per DP replica plus one metadata file (step, RNG, scaler, loader positions, config), written in order, with the COMMIT marker published last. Real formats and write orders differ by framework.'),
  a3: l('异步写入：先暂停训练把一致的逻辑快照拷到主机内存，再由单个上传器按顺序上传；staging 满时训练等待。', 'Asynchronous writes: training pauses to copy a consistent logical snapshot into host memory, then a single uploader uploads snapshots in order; when staging is full, training waits.'),
  a4: l('“重复 / 漏读”是相对计划（每个样本恰好一次）统计的，只计入最终模型的谱系：被回滚的 step 不计。未校验加载时“缺失部分沿用上一个目录的内容”是本模型对一种混合状态的设定。', '"Duplicates / skips" are counted against the plan (each sample exactly once) over the surviving lineage only: rolled-back steps do not count. In the unverified load, "missing parts keep the previous directory\'s content" is this model\'s way of representing one kind of mixed state.'),
  a5: l('本模型从不声明 bitwise determinism：即使状态完全恢复，浮点运算顺序、内核选择与硬件差异仍可能使结果逐位不同。', 'This model never claims bitwise determinism: even with fully restored state, floating-point operation order, kernel selection and hardware differences can still change results bit for bit.'),
};

const kindOf = (s: TSeg): KindId => (s.kind === 'step' ? (s.ok ? 'compute' : 'fault') : s.kind === 'upload' ? (s.ok ? 'data' : 'fault') : s.kind === 'restart' ? 'control' : 'wait');
const SEG_LABEL: Record<TSeg['kind'], L> = {
  step: l('step', 'step'),
  sync_write: l('同步写入（训练等待）', 'sync write (training waits)'),
  copy: l('拷贝快照（训练等待）', 'snapshot copy (training waits)'),
  backpressure: l('staging 已满（训练等待）', 'staging full (training waits)'),
  upload: l('后台上传', 'background upload'),
  restart: l('重启与加载', 'restart and load'),
  failure: l('故障', 'failure'),
};

export default function Checkpoint() {
  const t = useT();
  const lab = useLabConfig('d.checkpoint', '/labs/d/checkpoint', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string | null>(null);
  const releaseId = useMemo(() => buildRunManifest().dataset_release, []);
  const base: CkptConfig = useMemo(
    () => ({ ...DEFAULT_CKPT, mode: cfg.mode, interval: cfg.interval, writeTime: cfg.writeTime, stagingSlots: cfg.slots, failAt: cfg.fail ? cfg.failAt : null, variant: cfg.variant, integrityCheck: cfg.check, resumeDp: cfg.resumeDp, seed: cfg.seed, releaseId }),
    [cfg, releaseId],
  );
  const r = useMemo(() => simulateCheckpoint(base), [base]);
  const byVariant = useMemo(() => Object.fromEntries(RESUME_VARIANTS.map((v) => [v, simulateCheckpoint({ ...base, variant: v, integrityCheck: v === 'latest_unchecked' ? base.integrityCheck : true })])) as Record<ResumeVariant, typeof r>, [base]);
  const other = useMemo(() => ({ sync: simulateCheckpoint({ ...base, mode: 'sync', failAt: null }), async: simulateCheckpoint({ ...base, mode: 'async', failAt: null }) }), [base]);
  const k = r.config;
  const segs: Seg[] = useMemo(() => {
    const out: Seg[] = [];
    for (const s of r.segs) {
      if (s.kind === 'failure') continue;
      const lane = `${s.lane === 'train' ? 'a' : 'c'}${s.attempt}`;
      out.push({ id: s.id, lane, t0: s.t0, t1: s.t1, kind: kindOf(s), label: s.kind === 'step' ? String(s.step) : s.kind === 'upload' ? `ckpt ${s.step}` : undefined, title: `${t(SEG_LABEL[s.kind])}${s.step !== undefined ? ` ${s.step}` : ''}: ${num(s.t0, 1)}–${num(s.t1, 1)} s` });
      // A synchronous write is also the checkpoint's write window: show it on the write lane.
      if (s.kind === 'sync_write') out.push({ id: `${s.id}-io`, lane: `c${s.attempt}`, t0: s.t0, t1: s.t1, kind: s.ok ? 'data' : 'fault', label: `ckpt ${s.step}`, title: `${s.ckpt_id}: ${num(s.t0, 1)}–${num(s.t1, 1)} s` });
    }
    return out;
  }, [r, t]);
  const lanes = [{ id: 'a1', label: t(c.lTrain1) }, { id: 'c1', label: t(c.lCk1) }, ...(r.failed ? [{ id: 'a2', label: t(c.lTrain2) }, { id: 'c2', label: t(c.lCk2) }] : [])];
  const selSeg = sel ? r.segs.find((s) => s.id === sel.replace(/-io$/, '')) : undefined;
  const selCk = selSeg?.ckpt_id ? r.checkpoints.find((x) => x.ckpt_id === selSeg.ckpt_id) : undefined;
  const a1 = r.checkpoints.filter((x) => x.attempt === 1);
  const newest = a1.length ? a1.reduce((a, b) => (b.step > a.step ? b : a)) : null;
  // Effective consumption count per sample in the surviving lineage.
  const count = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of r.trail) if (e.fate !== 'rolled_back') m.set(e.item, (m.get(e.item) ?? 0) + 1);
    return m;
  }, [r]);
  const mid = () => {
    const targets = Array.from({ length: Math.floor(k.totalSteps / k.interval) }, (_, i) => (i + 1) * k.interval);
    const step = targets[Math.min(targets.length - 1, Math.floor(targets.length / 2))];
    const at = step === undefined ? null : failDuringWriteOf(base, step);
    if (at !== null) set({ fail: true, failAt: Math.min(120, Math.round(at * 10) / 10) });
    setSel(null);
  };
  const recovery = !r.failed ? t(c.noFail) : r.hazard ? t(c.noValid) : r.recoveryStep === 0 ? t(c.initial) : `step ${r.recoveryStep}`;
  const g = r.guarantees;
  const why = (p: IntegrityProblem[]) => p.map((x) => t(PROBLEM[x])).join(t(l('、', ', ')));
  return (
    <LabFrame
      id="d.checkpoint"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4, c.a5]}
      config={lab}
      onReset={() => setSel(null)}
      controls={
        <>
          <Segmented label={t(c.mode)} value={cfg.mode} onChange={(v) => set({ mode: v })} testId="d-ckpt-mode" options={[{ value: 'sync', label: t(c.mSync) }, { value: 'async', label: t(c.mAsync) }]} />
          <NumField label={t(c.interval)} value={cfg.interval} min={1} max={12} onChange={(v) => set({ interval: v })} unit={t(c.steps)} testId="d-ckpt-interval" />
          <NumField label={t(c.writeTime)} value={cfg.writeTime} min={1} max={30} onChange={(v) => set({ writeTime: v })} unit="s" testId="d-ckpt-write" />
          {cfg.mode === 'async' && <NumField label={t(c.slots)} value={cfg.slots} min={1} max={4} onChange={(v) => set({ slots: v })} unit={t(c.slotsUnit)} testId="d-ckpt-slots" />}
          <Toggle label={t(c.fail)} checked={cfg.fail} onChange={(v) => set({ fail: v })} testId="d-ckpt-fail" />
          {cfg.fail && (
            <>
              <NumField label={t(c.failAt)} value={cfg.failAt} min={0} max={120} step={0.5} onChange={(v) => set({ failAt: v })} unit="s" testId="d-ckpt-failat" />
              <p>
                <Btn onClick={mid} testId="d-ckpt-midwrite">
                  {t(c.midWrite)}
                </Btn>
              </p>
              <Select label={t(c.variant)} value={cfg.variant} onChange={(v) => set({ variant: v })} testId="d-ckpt-variant" options={RESUME_VARIANTS.map((v) => ({ value: v, label: t(VAR[v]) }))} />
              {cfg.variant === 'latest_unchecked' && <Toggle label={t(c.check)} checked={cfg.check} onChange={(v) => set({ check: v })} hint={t(c.checkHint)} testId="d-ckpt-check" />}
              {cfg.variant === 'consistent' && <NumField label={t(c.resumeDp)} value={cfg.resumeDp} min={1} max={4} onChange={(v) => set({ resumeDp: v })} hint={t(c.resumeDpHint)} testId="d-ckpt-resumedp" />}
            </>
          )}
          <NumField label={t(c.seed)} value={cfg.seed} min={0} max={999} onChange={(v) => set({ seed: v })} testId="d-ckpt-seed" />
        </>
      }
      inspector={
        selSeg ? (
          <>
            <KV
              rows={[
                [t(c.kSeg), `${t(SEG_LABEL[selSeg.kind])}${selSeg.step !== undefined ? ` ${selSeg.step}` : ''} · attempt ${selSeg.attempt}`],
                [t(c.kTime), `${num(selSeg.t0, 1)}–${num(selSeg.t1, 1)} s`],
                ...(selSeg.kind === 'step'
                  ? ([
                      [t(c.kFate), selSeg.attempt === 1 ? (selSeg.ok ? t(c.kept) : t(c.lostStep)) : '—'],
                      ...Array.from({ length: Math.max(k.dp, k.resumeDp) }, (_, rk): [string, string] => [`${t(c.kSamples)} · replica ${rk}`, r.trail.filter((e) => e.attempt === selSeg.attempt && e.step === selSeg.step && e.rank === rk).map((e) => `#${e.item}${e.fate === 'duplicate' ? '(dup)' : e.fate === 'replay' ? '(replay)' : ''}`).join(' ') || '—']),
                    ] as [string, string][])
                  : []),
                ...(selCk
                  ? ([
                      ['ckpt_id', selCk.ckpt_id],
                      ['step', String(selCk.step)],
                      ['loader position / replica', String(selCk.dataPosPerReplica)],
                      ['dataset_release', selCk.release_id],
                      ...selCk.files.map((f): [string, string] => [f.name, `${num(f.written * 100, 0)}% · ${f.actual === null ? '—' : f.actual === f.expected ? 'checksum ok' : 'checksum ✕'}`]),
                      ['COMMIT', selCk.commitMarker ? '▲ published' : '✕ missing'],
                      [t(c.hVerify), verify(selCk).ok ? t(c.ok) : `✕ ${why(verify(selCk).problems)}`],
                    ] as [string, string][])
                  : []),
              ]}
            />
          </>
        ) : (
          <p className="muted">{t(c.pick)}</p>
        )
      }
      result={
        <div data-testid="d-ckpt-result">
          {!r.failed ? (
            <p>
              <Rich s={c.rNoFail} vars={{ n: r.checkpoints.length, mode: t(cfg.mode === 'sync' ? c.mSync : c.mAsync), pause: num(r.pauseTime, 1), done: num(r.tDone, 1) }} />
            </p>
          ) : (
            <>
              <p>
                <Rich
                  s={c.rFail}
                  vars={{ tf: num(r.tFail ?? 0, 1), last: r.lastStep, newest: newest?.ckpt_id ?? '—', newestState: newest ? newest.status : '—', loadedLine: r.loadedFrom ? t(c.rLoaded, { id: r.loadedFrom }) : t(c.rScratch) }}
                />{' '}
                {r.rejected.length > 0 && <Rich s={c.rRejectedLine} vars={{ ids: r.rejected.map((x) => x.ckpt_id).join(', '), why: why(r.rejected[0].problems) }} />}
              </p>
              <p>
                {r.hazard ? (
                  <Rich s={c.rHazard} vars={{ id: r.loadedFrom ?? '', shards: r.hazard.shardSteps.join(', '), meta: r.hazard.metaStep }} />
                ) : r.worldSizeChanged ? (
                  <Rich s={c.rWorld} vars={{ a: k.dp, b: k.resumeDp, dup: r.consumedTwice, skip: r.neverConsumed }} />
                ) : k.variant === 'no_loader' ? (
                  <Rich s={c.rNoLoader} vars={{ c: r.recoveryStep ?? 0, rem: k.totalSteps - r.trainerStartStep, dup: r.consumedTwice, skip: r.neverConsumed }} />
                ) : k.variant === 'weights_only' ? (
                  <Rich s={c.rWeights} vars={{ c: r.recoveryStep ?? 0, lra: num(r.lrActual, 2), lri: num(r.lrIntended, 2), dup: r.consumedTwice, upd: r.updatesInFinalModel, T: k.totalSteps }} />
                ) : (
                  <Rich s={c.rConsistent} vars={{ c: r.recoveryStep ?? 0, rb: r.rolledBackSteps, lost: num(r.lostTime, 1) }} />
                )}
              </p>
            </>
          )}
          <p>
            <Rich s={c.rSyncAsync} vars={{ ps: num(other.sync.pauseTime, 1), pa: num(other.async.pauseTime, 1), b: other.async.maxBacklog, gb: num(other.async.peakStagingGB, 0) }} />
          </p>
          {cfg.mode === 'async' && r.segs.some((s) => s.kind === 'backpressure') && (
            <p>
              <Rich s={c.rBack} vars={{ iv: num(k.interval * k.stepTime, 1), w: num(k.writeTime, 1), slots: k.stagingSlots }} />
            </p>
          )}
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sRecovery)} value={recovery} tone={r.hazard ? 'bad' : r.failed ? 'good' : undefined} note={r.loadedFrom ?? undefined} testId="d-ckpt-recovery" />
        <Stat label={t(c.sRolled)} value={r.rolledBackSteps} testId="d-ckpt-rolled" />
        <Stat label={t(c.sReexec)} value={r.reExecutedSteps} testId="d-ckpt-reexec" />
        <Stat label={t(c.sTwice)} value={r.consumedTwice} tone={r.consumedTwice > 0 ? 'bad' : undefined} testId="d-ckpt-twice" />
        <Stat label={t(c.sNever)} value={r.neverConsumed} tone={r.neverConsumed > 0 ? 'bad' : undefined} testId="d-ckpt-never" />
        <Stat label={t(c.sPause)} value={num(r.pauseTime, 1)} unit="s" testId="d-ckpt-pause" />
        <Stat label={t(c.sBacklog)} value={r.maxBacklog} unit={t(c.slotsUnit)} note={cfg.mode === 'async' ? `${num(r.peakStagingGB, 0)} GB` : undefined} testId="d-ckpt-backlog" />
        <Stat label={t(c.sLost)} value={num(r.lostTime, 1)} unit="s" testId="d-ckpt-lost" />
      </Stats>
      {r.hazard && (
        <Callout tone="bad" testId="d-ckpt-hazard">
          {t(l('HAZARD：加载的状态来自两个不同的逻辑快照（mixed snapshot）。', 'HAZARD: the loaded state comes from two different logical snapshots (mixed snapshot).'))}
        </Callout>
      )}
      <h4>{t(c.timeline)}</h4>
      <Timeline lanes={lanes} segs={segs} tMax={r.tMax} unit={t(c.unit)} cursor={r.tFail ?? undefined} selected={sel} onSelect={setSel} testId="d-ckpt-timeline" ariaLabel={t(c.timeline)} extra={<Legend kinds={['compute', 'wait', 'data', 'control', 'fault']} extra={<span className="muted">{t(c.legendLost)}</span>} />} />
      <h4>{t(c.ckpts)}</h4>
      <div data-testid="d-ckpt-table">
        <DataTable
          compact
          head={['ckpt_id', 'step', t(c.hStatus), t(c.hFiles), t(c.hVerify), t(c.hUse)]}
          rows={a1.map((x) => {
            const v = verify(x);
            const rej = r.rejected.find((q) => q.ckpt_id === x.ckpt_id);
            return [x.ckpt_id, x.step, x.status === 'committed' ? t(c.committed) : t(c.incomplete), x.files.map((f) => `${f.name.replace('.bin', '').replace('.json', '')} ${num(f.written * 100, 0)}%`).join(' · '), v.ok ? t(c.ok) : `✕ ${why(v.problems)}`, r.loadedFrom === x.ckpt_id ? t(c.loaded) : rej ? t(c.rejected) : '—'];
          })}
        />
      </div>
      <h4>{t(c.trail)}</h4>
      <p className="muted" style={{ fontSize: '0.84rem', marginTop: 0 }}>
        {t(c.trailLegend)}
      </p>
      <div data-testid="d-ckpt-trail" style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
        {r.plan.map((items, rk) => (
          <div key={rk} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
            <span className="mono muted" style={{ fontSize: '0.76rem', width: 26, paddingTop: 3 }}>
              r{rk}
            </span>
            <div className="tokstrip" style={{ margin: 0, gap: 2 }}>
              {items.map((item, pos) => {
                const n = count.get(item) ?? 0;
                return (
                  <span
                    key={pos}
                    className="tok"
                    title={`replica ${rk} · pos ${pos} · sample #${item} · ×${n}`}
                    style={{ minWidth: 18, textAlign: 'center', padding: '1px 3px', border: n === 0 ? '1px dashed var(--k-fault)' : n > 1 ? '2px solid var(--k-compute)' : undefined, color: n === 0 ? 'var(--k-fault)' : n > 1 ? 'var(--k-compute)' : undefined, fontWeight: n === 1 ? 400 : 700, marginRight: (pos + 1) % (k.microBatch * k.interval) === 0 ? 5 : 0 }}
                  >
                    {n}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <DataTable
        compact
        head={[t(c.replica), t(c.once), t(c.twice), t(c.never)]}
        rows={r.plan.map((items, rk) => [`r${rk}`, items.filter((i) => (count.get(i) ?? 0) === 1).length, items.filter((i) => (count.get(i) ?? 0) > 1).length, items.filter((i) => (count.get(i) ?? 0) === 0).length])}
      />
      <h4>{t(c.checklist)}</h4>
      <div data-testid="d-ckpt-checklist">
        <DataTable
          compact
          head={[t(c.item), ...RESUME_VARIANTS.map((v) => (v === k.variant ? <strong key={v}>▸ {t(VAR[v])}</strong> : t(VAR[v])))]}
          rows={CHECKLIST.map((it) => [t(ITEM[it]), ...RESUME_VARIANTS.map((v) => `${STATUS[byVariant[v].checklist[it]].glyph} ${t(STATUS[byVariant[v].checklist[it]].s)}`)])}
        />
      </div>
      <h4>{t(c.guarantees)}</h4>
      <div data-testid="d-ckpt-guarantees">
        <DataTable
          compact
          head={['', ...RESUME_VARIANTS.map((v) => (v === k.variant ? <strong key={v}>▸ {t(VAR[v])}</strong> : t(VAR[v])))]}
          rows={[
            [t(c.g1), ...RESUME_VARIANTS.map((v) => (byVariant[v].guarantees.configTraceable ? t(c.yes) : t(c.no)))],
            [t(c.g2), ...RESUME_VARIANTS.map((v) => (byVariant[v].guarantees.statisticallyReproducible ? t(c.yes) : t(c.no)))],
            [t(c.g3), ...RESUME_VARIANTS.map((v) => (byVariant[v].guarantees.exactDataPosition ? t(c.yes) : t(c.no)))],
            [t(c.g4), ...RESUME_VARIANTS.map(() => t(c.notClaimed))],
          ]}
        />
      </div>
      {g.exactDataPosition === false && r.failed && !r.hazard && k.variant === 'consistent' && r.worldSizeChanged && <Callout tone="warn">{t(l('World size 改变：仅支持“重启 epoch 计划”，样本顺序不保留。', 'World size changed: only "restart the epoch plan" is supported; sample order is not preserved.'))}</Callout>}
    </LabFrame>
  );
}
