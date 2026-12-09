import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { l, useT, type L } from '@/app/i18n';
import { enumF, useLabConfig } from '@/app/labconfig';
import { usePlayback } from '@/app/playback';
import { allowedEvents, buildRunManifest, JOB_EVENTS, JOB_STATES, lastCommitted, manifestRows, newJob, rejection, runEvents, TRANSITIONS, type JobEvent, type JobState, type RejectReason } from '@/engine/platform';
import { Btn, Callout, DataTable, Rich, Segmented, Stat, Stats } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  failure: enumF(['mid_write', 'before_commit', 'init', 'none'] as const, 'mid_write'),
  branch: enumF(['resume', 'retry'] as const, 'resume'),
};

const RUN: JobEvent[] = ['enqueue', 'admit', 'start_init', 'workers_ready'];
const RESTART: JobEvent[] = ['admit', 'start_init', 'workers_ready'];
const trains = (k: number): JobEvent[] => Array<JobEvent>(k).fill('train');

/** Scripted event walks. They are inputs to the state machine; the machine decides what is accepted. */
function script(failure: (typeof SCHEMA.failure.options)[number], branch: 'resume' | 'retry'): JobEvent[] {
  if (failure === 'none') return [...RUN, ...trains(2), 'ckpt_begin', 'train', 'ckpt_commit', ...trains(2), 'ckpt_begin', 'train', 'ckpt_commit', 'finish'];
  if (failure === 'mid_write') return [...RUN, ...trains(2), 'ckpt_begin', 'train', 'ckpt_commit', 'train', 'ckpt_begin', 'fail', branch, ...RESTART, ...trains(branch === 'resume' ? 4 : 6), 'finish'];
  // No committed checkpoint exists in the next two cases: Resume is attempted first when chosen, and is rejected.
  const again: JobEvent[] = branch === 'resume' ? ['resume', 'retry'] : ['retry'];
  if (failure === 'before_commit') return [...RUN, 'train', 'ckpt_begin', 'fail', ...again, ...RESTART, ...trains(6), 'finish'];
  return ['enqueue', 'admit', 'start_init', 'fail', ...again, ...RESTART, ...trains(6), 'finish'];
}

const EV: Record<JobEvent, L> = {
  enqueue: l('enqueue：通过校验，进入队列', 'enqueue: validated, enters a queue'),
  admit: l('admit：配额与 placement 获准', 'admit: quota and placement granted'),
  start_init: l('start_init：创建 worker、rendezvous', 'start_init: create workers, rendezvous'),
  workers_ready: l('workers_ready：全部 worker 就绪', 'workers_ready: every worker joined'),
  train: l('train：前进 10 个 step', 'train: advance 10 steps'),
  ckpt_begin: l('ckpt_begin：开始写 checkpoint', 'ckpt_begin: start writing a checkpoint'),
  ckpt_commit: l('ckpt_commit：发布 COMMIT 标记', 'ckpt_commit: publish the COMMIT marker'),
  finish: l('finish：达到目标 step', 'finish: target step reached'),
  fail: l('fail：节点 / 进程故障', 'fail: node or process failure'),
  cancel: l('cancel：用户取消', 'cancel: cancelled by the user'),
  retry: l('retry：新 attempt，从 step 0 开始', 'retry: new attempt from step 0'),
  resume: l('resume：新 attempt，从已提交的 checkpoint 开始', 'resume: new attempt from the committed checkpoint'),
};
const WHY: Record<RejectReason, L> = {
  illegal_transition: l('当前状态没有这条转移', 'no such transition from the current state'),
  not_running: l('只有 Running 时才能训练或写 checkpoint', 'training and checkpointing only happen while Running'),
  write_in_progress: l('已有一个 checkpoint 正在写', 'a checkpoint write is already in progress'),
  no_write_in_progress: l('没有正在写的 checkpoint', 'no checkpoint write is in progress'),
  no_committed_checkpoint: l('没有已提交的 checkpoint，无法 Resume', 'no committed checkpoint, so Resume is impossible'),
  target_not_reached: l('尚未达到目标 step', 'the target step has not been reached'),
  target_reached: l('已达到目标 step', 'the target step has been reached'),
  nothing_new_to_save: l('当前 step 没有新状态可保存', 'nothing new to save at this step'),
  attempt_limit: l('已达到 attempt 上限', 'attempt limit reached'),
  log_full: l('事件日志已满', 'the event log is full'),
};

const c = {
  title: l('作业生命周期：状态机、Retry 与 Resume', 'Job lifecycle: state machine, Retry and Resume'),
  intro: l('一个训练作业从提交到结束的显式状态机。逐个事件推进，或者自己按下任意事件，看哪些转移被拒绝。', 'An explicit state machine for one training job from submission to its end. Step through the events, or press any event yourself and see which transitions are rejected.'),
  failure: l('故障发生在', 'Failure happens'),
  fMid: l('第二个 checkpoint 写到一半', 'half-way through the second checkpoint write'),
  fBefore: l('第一个 checkpoint 提交之前', 'before the first checkpoint commits'),
  fInit: l('Initializing 期间', 'during Initializing'),
  fNone: l('不发生', 'never'),
  branch: l('故障后的分支', 'Branch after the failure'),
  bResume: l('Resume', 'Resume'),
  bRetry: l('Retry', 'Retry'),
  states: l('状态（实线框 = 当前状态）', 'States (solid frame = current state)'),
  table: l('转移表：未列出的转移一律被拒绝', 'Transition table: anything not listed is rejected'),
  events: l('事件（亮 = 当前允许；按下不允许的事件会被拒绝并记入日志）', 'Events (lit = allowed now; pressing a disallowed event is rejected and logged)'),
  log: l('事件日志', 'Event log'),
  manifest: l('Run manifest：这次训练请求关联的全部版本', 'Run manifest: every version this training request is tied to'),
  sState: l('当前状态', 'Current state'),
  sAttempt: l('Attempt', 'Attempt'),
  sStep: l('Global step', 'Global step'),
  sActivity: l('Checkpoint 活动', 'Checkpoint activity'),
  sWasted: l('被重算的 step', 'Steps computed again'),
  writing: l('正在写 step {s}', 'writing step {s}'),
  idle: l('空闲', 'idle'),
  accepted: l('接受', 'accepted'),
  rejected: l('拒绝', 'rejected'),
  pos: l('脚本事件 {i} / {n}', 'script event {i} / {n}'),
  manual: l('（另有 {k} 个手动事件）', '(plus {k} manual events)'),
  clear: l('清除手动事件', 'Clear manual events'),
  kState: l('状态', 'state'),
  kAllowed: l('允许的事件', 'allowed events'),
  kCommitted: l('已提交 checkpoint', 'committed checkpoints'),
  kIncomplete: l('未完成 checkpoint', 'incomplete checkpoints'),
  kWriting: l('正在写', 'writing'),
  kStarted: l('本次 attempt 的起点', 'this attempt started by'),
  kRestored: l('恢复自 step', 'restored from step'),
  kTarget: l('目标 step', 'target step'),
  none: l('无', 'none'),
  rResume: l('**Resume**：故障时 global step 为 {at}，最近一个已提交的 checkpoint 在 step {ck}。新 attempt 从 step {ck} 开始，只重算 {lost} 个 step；写到一半的 step {inc} checkpoint 没有 COMMIT 标记，不会被选中。', '**Resume**: the failure struck at global step {at}; the newest committed checkpoint is at step {ck}. The new attempt starts at step {ck} and recomputes only {lost} steps; the half-written checkpoint of step {inc} has no COMMIT marker and is not chosen.'),
  rRetry: l('**Retry**：新 attempt 从 step 0 开始，故障前算过的 {lost} 个 step 全部重算。Retry 不需要 checkpoint，但代价是全部已完成的训练量。', '**Retry**: the new attempt starts at step 0 and all {lost} steps computed before the failure are computed again. Retry needs no checkpoint, at the price of all finished training.'),
  rRejected: l('脚本中有 {k} 个事件被状态机拒绝（见日志）：没有已提交的 checkpoint 时 Resume 不是合法转移，只能 Retry。', '{k} scripted event(s) were rejected by the state machine (see the log): without a committed checkpoint Resume is not a legal transition; only Retry is.'),
  rNone: l('没有故障：作业经过 {n} 个被接受的事件到达 {state}。注意 `ckpt_begin` / `ckpt_commit` 前后状态一直是 Running——checkpoint 是与训练并发的活动，不是一个独占的作业状态。', 'No failure: the job reached {state} after {n} accepted events. Note that the state stays Running across `ckpt_begin` / `ckpt_commit` — checkpointing is an activity concurrent with training, not an exclusive job state.'),
  rProgress: l('当前：{state}，attempt {attempt}，global step {step} / {target}。', 'Now: {state}, attempt {attempt}, global step {step} / {target}.'),
  a1: l('状态与转移是本站的教学抽象。真实系统的状态名、粒度与重启语义各不相同（例如是否区分 Admitted 与 Initializing，抢占后回到哪里）。', 'States and transitions are this site\'s teaching abstraction. Real systems differ in state names, granularity and restart semantics (whether Admitted and Initializing are distinguished, where a pre-empted job returns to, and so on).'),
  a2: l('一次 `train` 事件固定前进 10 个 step，目标是 60 个 step；checkpoint 的写入时间不在此面板建模（见 checkpoint 面板）。', 'One `train` event advances exactly 10 steps and the target is 60 steps; the duration of a checkpoint write is not modelled here (see the checkpoint panel).'),
  a3: l('Run manifest 中的 code revision、镜像名与评测集均为虚构；dataset release 与 tokenizer version 取自本站其他引擎的实际输出。', 'Code revision, image name and eval suite in the run manifest are fictional; dataset release and tokenizer version are the actual outputs of this site\'s other engines.'),
};

const chip = (on: boolean, terminal: boolean): CSSProperties => ({
  padding: '5px 10px',
  borderRadius: 8,
  border: on ? '2px solid var(--k-control)' : '1px dashed var(--lab-line)',
  background: on ? '#14302a' : '#0f141b',
  fontFamily: 'var(--mono)',
  fontSize: '0.84rem',
  fontWeight: on ? 700 : 400,
  opacity: on ? 1 : terminal ? 0.75 : 0.9,
});

export default function Lifecycle() {
  const t = useT();
  const lab = useLabConfig('d.lifecycle', '/labs/d/lifecycle', SCHEMA);
  const { cfg, set } = lab;
  const events = useMemo(() => script(cfg.failure, cfg.branch), [cfg.failure, cfg.branch]);
  const pb = usePlayback(events.length + 1, 700);
  const [manual, setManual] = useState<JobEvent[]>([]);
  useEffect(() => setManual([]), [pb.i, events]);
  const job = useMemo(() => runEvents([...events.slice(0, pb.i), ...manual], newJob(60, 10)), [events, pb.i, manual]);
  const full = useMemo(() => runEvents(events, newJob(60, 10)), [events]);
  const manifest = useMemo(() => buildRunManifest(), []);
  const allowed = allowedEvents(job);
  const restart = full.log.find((e) => e.accepted && (e.event === 'retry' || e.event === 'resume'));
  const beforeRestart = restart ? full.log[restart.seq - 2] : undefined;
  const lost = restart && beforeRestart ? beforeRestart.step - restart.step : 0;
  const wastedNow = job.log.filter((e) => e.accepted && (e.event === 'retry' || e.event === 'resume')).reduce((s, e) => s + (job.log[e.seq - 2].step - e.step), 0);
  const rejectedInScript = full.log.filter((e) => !e.accepted).length;
  const next = (s: JobState) => Object.entries(TRANSITIONS[s]).map(([e, to]) => `${e}→${to}`);
  return (
    <LabFrame
      id="d.lifecycle"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3]}
      config={lab}
      onReset={() => setManual([])}
      playback={pb}
      playbackLabel={t(c.pos, { i: pb.i, n: events.length }) + (manual.length ? ` ${t(c.manual, { k: manual.length })}` : '')}
      controls={
        <>
          <Segmented label={t(c.failure)} value={cfg.failure} onChange={(v) => { set({ failure: v }); pb.reset(); }} testId="d-life-failure" options={[{ value: 'mid_write', label: t(c.fMid) }, { value: 'before_commit', label: t(c.fBefore) }, { value: 'init', label: t(c.fInit) }, { value: 'none', label: t(c.fNone) }]} />
          <Segmented label={t(c.branch)} value={cfg.branch} onChange={(v) => { set({ branch: v }); pb.reset(); }} testId="d-life-branch" options={[{ value: 'resume', label: t(c.bResume) }, { value: 'retry', label: t(c.bRetry) }]} />
          <span className="field-label">{t(c.events)}</span>
          <div className="seg" role="group" aria-label={t(c.events)}>
            {JOB_EVENTS.map((e) => (
              <button key={e} type="button" title={t(EV[e])} aria-label={`${t(EV[e])}${allowed.includes(e) ? '' : ` — ${t(WHY[rejection(job, e) ?? 'illegal_transition'])}`}`} style={{ opacity: allowed.includes(e) ? 1 : 0.5, borderColor: allowed.includes(e) ? 'var(--k-control)' : undefined, fontFamily: 'var(--mono)' }} onClick={() => setManual((m) => [...m, e].slice(-40))} data-testid={`d-life-ev-${e}`}>
                {e}
              </button>
            ))}
          </div>
          {manual.length > 0 && (
            <p style={{ marginTop: 8 }}>
              <Btn onClick={() => setManual([])} testId="d-life-clear">
                {t(c.clear)}
              </Btn>
            </p>
          )}
        </>
      }
      inspector={
        <KV
          rows={[
            [t(c.kState), job.state],
            ['attempt', String(job.attempt)],
            ['global step', `${job.step} / ${job.targetStep}`],
            [t(c.kStarted), job.startedBy],
            [t(c.kRestored), String(job.restoredFromStep)],
            [t(c.kWriting), job.ckpt.writingStep === null ? t(c.none) : `step ${job.ckpt.writingStep}`],
            [t(c.kCommitted), job.ckpt.committed.length ? job.ckpt.committed.map((s) => `step ${s}`).join(', ') : t(c.none)],
            [t(c.kIncomplete), job.ckpt.incomplete.length ? job.ckpt.incomplete.map((s) => `step ${s}`).join(', ') : t(c.none)],
            [t(c.kAllowed), allowed.length ? allowed.join(', ') : t(c.none)],
          ]}
        />
      }
      result={
        <>
          <p data-testid="d-life-result">
            {cfg.failure === 'none' || !restart ? (
              <Rich s={c.rNone} vars={{ n: full.log.filter((e) => e.accepted).length, state: full.state }} />
            ) : restart.event === 'resume' ? (
              <Rich s={c.rResume} vars={{ at: beforeRestart?.step ?? 0, ck: restart.step, lost, inc: full.ckpt.incomplete[0] ?? '—' }} />
            ) : (
              <Rich s={c.rRetry} vars={{ lost }} />
            )}
          </p>
          {rejectedInScript > 0 && (
            <p>
              <Rich s={c.rRejected} vars={{ k: rejectedInScript }} />
            </p>
          )}
          <p>
            <Rich s={c.rProgress} vars={{ state: job.state, attempt: job.attempt, step: job.step, target: job.targetStep }} />
          </p>
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sState)} value={job.state} tone={job.state === 'Failed' ? 'bad' : job.state === 'Completed' ? 'good' : undefined} testId="d-life-state" />
        <Stat label={t(c.sAttempt)} value={job.attempt} testId="d-life-attempt" />
        <Stat label={t(c.sStep)} value={`${job.step} / ${job.targetStep}`} testId="d-life-step" />
        <Stat label={t(c.sActivity)} value={job.ckpt.writingStep === null ? t(c.idle) : t(c.writing, { s: job.ckpt.writingStep })} note={`${t(c.kCommitted)}: ${lastCommitted(job) ?? '—'}`} testId="d-life-ckpt" />
        <Stat label={t(c.sWasted)} value={wastedNow} tone={wastedNow > 0 ? 'warn' : undefined} testId="d-life-wasted" />
      </Stats>
      <h4>{t(c.states)}</h4>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 12 }} data-testid="d-life-states">
        {JOB_STATES.map((s, i) => (
          <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={chip(job.state === s, i > 4)} aria-current={job.state === s ? 'step' : undefined} title={next(s).join(', ')}>
              {job.state === s ? '▲ ' : ''}
              {s}
            </span>
            {i < 4 && <span aria-hidden="true">→</span>}
            {i === 4 && <span aria-hidden="true">→ {'{'}</span>}
            {i === 7 && <span aria-hidden="true">{'}'}</span>}
          </span>
        ))}
      </div>
      <DataTable
        compact
        caption={t(c.table)}
        head={['from', 'event → to']}
        rows={JOB_STATES.map((s) => [s === job.state ? <strong key={s}>▲ {s}</strong> : s, next(s).join('  ·  ') || '— (terminal)'])}
      />
      {job.state === 'Running' && job.ckpt.writingStep !== null && <Callout tone="info">{t(l('状态仍是 Running：checkpoint 正在后台写入，`train` 依然被允许。', 'The state is still Running: a checkpoint is being written in the background and `train` is still allowed.'))}</Callout>}
      <h4>{t(c.log)}</h4>
      <DataTable
        compact
        head={['#', 'event', 'from → to', 'attempt', 'step', '']}
        rows={[...job.log].reverse().slice(0, 12).map((e) => [e.seq, <code key="e">{e.event}</code>, `${e.from} → ${e.to}`, e.attempt, e.step, e.accepted ? t(c.accepted) : `✕ ${t(c.rejected)}: ${t(WHY[e.reason ?? 'illegal_transition'])}`])}
      />
      <h4>{t(c.manifest)}</h4>
      <div data-testid="d-life-manifest">
        <KV rows={manifestRows(manifest)} />
      </div>
    </LabFrame>
  );
}
