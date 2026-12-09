import { l, num, type L } from '@/app/i18n';
import { DEFAULT_CKPT, failDuringWriteOf, simulateCheckpoint, verify, type CkptConfig, type CkptResult } from '@/engine/checkpoint';
import type { IncidentDef, Metric, Outcome } from './types';

const SHAPE: CkptConfig = { ...DEFAULT_CKPT, mode: 'async', interval: 4, variant: 'no_loader', integrityCheck: true, failAt: null };
/** Faulty recovery: the node fails half-way through the upload of the step-16 checkpoint, and the restart restores no loader position. */
export const I6_BASE: CkptConfig = { ...SHAPE, failAt: failDuringWriteOf(SHAPE, 16) };

const fill = (s: L, v: Record<string, string | number>): L => l(s.zh.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? '')), s.en.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? '')));

/** Resolved: state from one verified committed snapshot, every planned sample consumed exactly once, and exactly the planned number of updates. */
export function i6Resolved(r: CkptResult): boolean {
  return r.hazard === null && r.recoveryStep !== null && r.consumedTwice === 0 && r.neverConsumed === 0 && r.updatesInFinalModel === r.config.totalSteps;
}

function metrics(r: CkptResult): Metric[] {
  return [
    { label: l('恢复点', 'Recovery point'), value: r.hazard ? 'none (mixed snapshot)' : `step ${r.recoveryStep} (${r.loadedFrom ?? 'initial state'})`, tone: r.hazard ? 'bad' : 'good' },
    { label: l('恢复后的数据位置 / 快照中记录的位置（每 replica）', 'Data position after resume / position stored in the snapshot (per replica)'), value: `${r.dataStartPos} / ${(r.recoveryStep ?? r.hazard?.metaStep ?? 0) * r.config.microBatch}`, tone: r.guarantees.exactDataPosition ? 'good' : 'bad' },
    { label: l('被消费两次的样本', 'Samples consumed twice'), value: String(r.consumedTwice), tone: r.consumedTwice === 0 ? 'good' : 'bad' },
    { label: l('从未被消费的样本', 'Samples never consumed'), value: String(r.neverConsumed), tone: r.neverConsumed === 0 ? 'good' : 'bad' },
    { label: l('回滚并重算的 step', 'Steps rolled back and recomputed'), value: String(r.rolledBackSteps) },
    { label: l('最终模型包含的更新次数 / 计划', 'Updates in the final model / planned'), value: `${r.updatesInFinalModel} / ${r.config.totalSteps}`, tone: r.updatesInFinalModel === r.config.totalSteps ? 'good' : 'bad' },
    { label: l('状态是否来自同一个逻辑快照', 'State from one logical snapshot'), value: r.hazard ? `no (shards at steps ${r.hazard.shardSteps.join(', ')}; meta at ${r.hazard.metaStep})` : 'yes', tone: r.hazard ? 'bad' : 'good' },
  ];
}

const run = (cfg: CkptConfig, note: (r: CkptResult) => L): Outcome => {
  const r = simulateCheckpoint(cfg);
  return { metrics: metrics(r), resolved: i6Resolved(r), note: note(r) };
};

export const incident: IncidentDef = {
  id: 'i6',
  n: 6,
  title: l('故障恢复遗漏 loader 状态，或错误读取未完成的 checkpoint', 'A resume that drops loader state, or reads an unfinished checkpoint'),
  chapters: ['c06', 'c04'],
  panel: 'd.checkpoint',
  symptom: [
    l('一个节点在 step-16 checkpoint 上传到一半时故障。作业自动恢复，global step 接着往上走，loss 曲线与故障前平滑衔接，没有任何报错。', 'A node fails half-way through the upload of the step-16 checkpoint. The job resumes automatically, the global step keeps counting up, the loss curve joins the pre-failure curve smoothly, and nothing reports an error.'),
    l('几天后做数据审计：按 sample id 统计本 epoch 的消费记录，发现一部分样本出现了两次，另一部分一次也没有出现。', 'A data audit days later counts consumption records per sample id for the epoch: some samples appear twice and others not at all.'),
    l('checkpoint 目录里有一个名字最新但没有 COMMIT 标记的目录，有人怀疑恢复时读了它。', 'The checkpoint folder contains a directory that is newest by name but has no COMMIT marker, and someone suspects the resume read it.'),
  ],
  baseline: () =>
    run(I6_BASE, (r) => fill(l('恢复从 {id}（step {c}）加载了模型与 optimizer，但每个 replica 的数据位置回到了 0，而不是快照里记录的 {pos}。结果是 {dup} 个样本重复、{skip} 个样本漏读，step 计数与 loss 曲线都看不出异常。', 'The resume loaded model and optimizer from {id} (step {c}), but every replica\'s data position went back to 0 instead of the {pos} stored in the snapshot. The result: {dup} duplicated and {skip} skipped samples, with nothing unusual in the step counter or the loss curve.'), { id: r.loadedFrom ?? '—', c: r.recoveryStep ?? 0, pos: (r.recoveryStep ?? 0) * r.config.microBatch, dup: r.consumedTwice, skip: r.neverConsumed })),
  evidence: () => {
    const r = simulateCheckpoint(I6_BASE);
    const a1 = r.checkpoints.filter((c) => c.attempt === 1);
    const loaded = r.checkpoints.find((c) => c.ckpt_id === r.loadedFrom);
    const first = (attempt: number, step: number) => r.trail.filter((e) => e.attempt === attempt && e.step === step && e.rank === 0).map((e) => `#${e.item}`).join(' ');
    const mb = r.config.microBatch;
    return [
      { id: 'dirs', label: l('checkpoint 目录与状态', 'Checkpoint directories and status'), value: a1.map((c) => `${c.ckpt_id}: ${c.status}`).join(' | '), key: false, supports: l('最新的目录确实未完成。但这只说明它“存在”，不说明它被加载了。', 'The newest directory is indeed incomplete. That only shows it exists, not that it was loaded.') },
      { id: 'loaded', label: l('恢复日志：实际加载的 checkpoint 及其校验', 'Resume log: checkpoint actually loaded and its verification'), value: `${r.loadedFrom} · verify=${loaded && verify(loaded).ok ? 'ok' : 'FAILED'} · rejected: ${r.rejected.map((x) => x.ckpt_id).join(', ') || 'none'}`, key: true, supports: l('完整性校验拒绝了未完成的目录，加载的是已提交的那个：可以排除“读了未完成 checkpoint”。', 'The integrity check rejected the unfinished directory and a committed one was loaded: this rules out "an unfinished checkpoint was read".') },
      { id: 'step', label: l('恢复后的 global step 与下一步的 LR（实际 / 计划）', 'Global step after resume and LR of the next step (actual / planned)'), value: `step ${r.trainerStartStep} · LR ${num(r.lrActual, 2)} / ${num(r.lrIntended, 2)}`, key: false, supports: l('step 计数与 LR schedule 都正确衔接：optimizer / scheduler 状态恢复了，可以排除“只加载了权重”。', 'Step counter and LR schedule continue correctly: optimizer and scheduler state were restored, which rules out "weights only".') },
      { id: 'pos', label: l('恢复后的 loader 位置 vs 快照中记录的位置（每 replica）', 'Loader position after resume vs position stored in the snapshot (per replica)'), value: `${r.dataStartPos} vs ${loaded?.dataPosPerReplica ?? '—'}`, key: true, supports: l('快照里记录了位置，但恢复没有使用它：数据流从头开始。', 'The snapshot stores the position, but the resume did not use it: the data stream starts over.') },
      { id: 'ids', label: l('replica 0：step 1 消费的 sample id vs 恢复后第一步消费的 sample id', 'Replica 0: sample ids of step 1 vs sample ids of the first step after resume'), value: `${first(1, 1)}  vs  ${first(2, r.trainerStartStep + 1)}`, key: true, supports: l('完全相同：恢复后的第一步在重读 epoch 开头的样本。', 'Identical: the first step after the resume re-reads the first samples of the epoch.') },
      { id: 'audit', label: l('审计：重复 / 漏读 / 计划样本数', 'Audit: duplicated / skipped / planned samples'), value: `${r.consumedTwice} / ${r.neverConsumed} / ${r.n}`, key: false, supports: fill(l('重复数等于漏读数，且恰好是剩余 step × replica × micro-batch = {x}：整段数据位置发生了平移，不是零星的随机重复。', 'Duplicates equal skips, and both are exactly remaining steps × replicas × micro-batch = {x}: a whole range of positions was shifted, not a scattering of random repeats.'), { x: (r.config.totalSteps - r.trainerStartStep) * r.config.dp * mb }) },
      { id: 'rolled', label: l('回滚的 step 数与丢失的墙钟时间', 'Rolled-back steps and wall-clock time lost'), value: `${r.rolledBackSteps} steps · ${num(r.lostTime, 1)} s`, key: false, supports: l('回滚到上一个已提交 checkpoint 是预期行为，它解释不了重复与漏读。', 'Rolling back to the last committed checkpoint is expected behaviour and does not explain duplicates or skips.') },
    ];
  },
  hypotheses: [
    { id: 'incomplete', label: l('恢复时读了没有 COMMIT 标记的 step-16 checkpoint', 'The resume read the step-16 checkpoint that has no COMMIT marker'), correct: false, feedback: l('恢复日志显示它被完整性校验拒绝，实际加载的是已提交的 step-12。这是需要排除的相似原因，而排除它的证据是校验记录。', 'The resume log shows it was rejected by the integrity check and the committed step-12 checkpoint was loaded. This look-alike has to be ruled out, and the verification record does it.') },
    { id: 'weights', label: l('只加载了模型权重，optimizer 与 scheduler 状态丢了', 'Only the model weights were loaded; optimizer and scheduler state were lost'), correct: false, feedback: l('那样 global step 会回到 0，LR 会重新 warm-up。证据显示 step 与 LR 都正确衔接。', 'Then the global step would be back at 0 and the LR would warm up again. The evidence shows both continue correctly.') },
    { id: 'loader', label: l('模型与 optimizer 恢复正确，但每个 replica 的 sampler / loader 位置没有恢复', 'Model and optimizer were restored correctly, but each replica\'s sampler / loader position was not'), correct: true, feedback: l('对。位置对比和 sample id 对比直接说明了这一点：模型在 step 12，数据在位置 0。', 'Right. The position comparison and the sample-id comparison show it directly: the model is at step 12, the data at position 0.') },
    { id: 'oversample', label: l('这是 mixture 配置中有意的 oversampling', 'This is deliberate oversampling from the mixture configuration'), correct: false, feedback: l('有意的重采样写在采样计划里，不会同时造成等量的漏读，也不会恰好从恢复那一步开始。', 'Deliberate resampling is written into the sampling plan; it does not cause an equal number of skips, nor does it start exactly at the resume step.') },
  ],
  fixes: [
    {
      id: 'sync',
      label: l('改用同步 checkpoint，保证“写完才继续”', 'Switch to synchronous checkpoints so that training continues only after the write'),
      run: () => {
        const shape: CkptConfig = { ...SHAPE, mode: 'sync' };
        return run({ ...shape, failAt: failDuringWriteOf(shape, 16) }, (r) => fill(l('没有解决：恢复点是 step {c}，数据位置仍然回到 0，仍有 {dup} 个重复、{skip} 个漏读。写入方式决定的是停顿与何时提交，不决定恢复时读回哪些状态。', 'Not resolved: the recovery point is step {c}, yet the data position still returns to 0, leaving {dup} duplicates and {skip} skips. The write mode decides pauses and commit times, not which state the resume reads back.'), { c: r.recoveryStep ?? 0, dup: r.consumedTwice, skip: r.neverConsumed }));
      },
    },
    {
      id: 'interval',
      label: l('把 checkpoint 间隔从 4 个 step 缩短到 2 个', 'Shorten the checkpoint interval from 4 steps to 2'),
      run: () => run({ ...I6_BASE, interval: 2 }, (r) => fill(l('没有解决：恢复点变为 step {c}，回滚 {rb} 个 step，但之后的数据仍从位置 0 读起：{dup} 个重复、{skip} 个漏读。', 'Not resolved: the recovery point moves to step {c} with {rb} steps rolled back, but afterwards data is still read from position 0: {dup} duplicates and {skip} skips.'), { rb: r.rolledBackSteps, c: r.recoveryStep ?? 0, dup: r.consumedTwice, skip: r.neverConsumed })),
    },
    {
      id: 'latest',
      label: l('为了少回滚几步：直接加载名字最新的目录，跳过完整性校验', 'To roll back fewer steps: load the newest directory by name and skip the integrity check'),
      run: () => run({ ...I6_BASE, variant: 'latest_unchecked', integrityCheck: false }, (r) => fill(l('更糟：加载了未完成的 {id}。参数分片来自 step [{shards}]，step 计数与数据位置来自 step {meta}：这组状态不属于任何一个逻辑快照。样本审计此时反而是干净的（{dup} 重复、{skip} 漏读），所以数据侧的检查发现不了它。', 'Worse: the unfinished {id} was loaded. Parameter shards come from steps [{shards}] while step counter and data position come from step {meta}: this state belongs to no logical snapshot. The sample audit is now clean ({dup} duplicates, {skip} skips), so a data-side check cannot detect it.'), { id: r.loadedFrom ?? '—', shards: r.hazard?.shardSteps.join(', ') ?? '—', meta: r.hazard?.metaStep ?? '—', dup: r.consumedTwice, skip: r.neverConsumed })),
    },
    {
      id: 'consistent',
      label: l('恢复时同时读回同一快照中每个 replica 的 sampler / loader 位置', 'Also restore each replica\'s sampler / loader position from the same snapshot'),
      run: () => run({ ...I6_BASE, variant: 'consistent' }, (r) => fill(l('解决：模型、optimizer 与数据位置都来自 {id}（step {c}）。{rb} 个被回滚的 step 用相同的样本重放（replayIdentical = {same}），最终谱系中 0 重复、0 漏读。', 'Resolved: model, optimizer and data position all come from {id} (step {c}). The {rb} rolled-back steps are replayed with the same samples (replayIdentical = {same}), and the surviving lineage has 0 duplicates and 0 skips.'), { id: r.loadedFrom ?? '—', c: r.recoveryStep ?? 0, rb: r.rolledBackSteps, same: String(r.replayIdentical) })),
    },
  ],
  rule: l('判定为解决：加载的状态来自同一个通过校验的已提交快照（无 mixed-snapshot 危险标记），最终谱系中每个计划样本恰好被消费一次（重复 = 0、漏读 = 0），且最终模型包含的更新次数等于计划的 step 数。', 'Resolved when the loaded state comes from one verified, committed snapshot (no mixed-snapshot hazard), every planned sample is consumed exactly once in the surviving lineage (duplicates = 0, skips = 0), and the final model contains exactly the planned number of updates.'),
  explanation: [
    l('“恢复训练”需要的状态比“加载模型”多：除了参数、optimizer 与 global step，还要有每个 DP replica 的数据位置，而且它们必须属于同一个逻辑快照。这里前三者回到了 step 12，数据位置却回到了 0。', '"Resuming training" needs more state than "loading a model": besides parameters, optimizer and global step, it needs each DP replica\'s data position, and all of them must belong to the same logical snapshot. Here the first three returned to step 12 while the data position returned to 0.'),
    l('这种错误没有报错，loss 也平滑：模型只是又看了一遍见过的样本，并永远错过了 epoch 末尾的那些。只有把消费记录按 sample id 对账，或直接比较恢复前后的位置，才能发现。', 'This mistake raises no error and the loss stays smooth: the model simply sees some samples again and never sees the tail of the epoch. Only reconciling consumption records by sample id, or comparing positions before and after the resume, reveals it.'),
    l('未完成的 checkpoint 是另一个、需要单独排除的原因。在这次故障里校验正确地拒绝了它；而“跳过校验以少回滚几步”会把一次可恢复的故障变成一个状态不一致、且数据审计看不出来的 run。', 'The unfinished checkpoint is a separate cause that must be ruled out on its own. In this failure the check correctly rejected it; "skip the check to roll back fewer steps" would turn a recoverable failure into a run with inconsistent state that a data audit cannot see.'),
    l('即使是一致快照，这里保证的也只是“回到同一数据位置并重放同样的样本”，不是 bitwise deterministic，更不是数据库事务意义上的 exactly-once：被回滚的 step 确实被计算过两次，只是第一次的结果被丢弃了。', 'Even the consistent snapshot guarantees only "return to the same data position and replay the same samples" — not bitwise determinism, and not exactly-once in the sense of a database transaction: the rolled-back steps really were computed twice; the first results were merely discarded.'),
  ],
  nextMetric: l('恢复时记录并比较两个数：快照里每个 replica 的 loader 位置，以及恢复后第一个 batch 的 sample id。若是读了未完成的 checkpoint，这两者会一致，而分片 checksum / COMMIT 校验会失败——与本例正好相反。', 'Log and compare two things at resume: the per-replica loader position stored in the snapshot, and the sample ids of the first batch after the resume. Had an unfinished checkpoint been read, these would agree while the shard checksum / COMMIT verification would fail — the opposite of this case.'),
  reference: l('根因是恢复遗漏了 loader 状态：模型、optimizer、scheduler 从已提交的 step-12 快照恢复，数据位置却重置为 0，导致 48 个样本重复、48 个漏读。未完成的 step-16 checkpoint 被完整性校验拒绝，不是原因。修复是把每个 replica 的 sampler / loader 位置作为同一逻辑快照的一部分保存并恢复，并在恢复时核对位置与首个 batch 的 sample id；同步写入或更短的间隔都不能替代它，跳过校验更会引入混合状态。', 'The root cause is a resume that dropped loader state: model, optimizer and scheduler came from the committed step-12 snapshot while the data position was reset to 0, giving 48 duplicated and 48 skipped samples. The unfinished step-16 checkpoint was rejected by the integrity check and is not the cause. The fix is to save and restore each replica\'s sampler / loader position as part of the same logical snapshot and to check the position and first-batch sample ids at resume; neither synchronous writes nor a shorter interval replace that, and skipping verification introduces mixed state.'),
};
