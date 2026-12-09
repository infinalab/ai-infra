import { useMemo, useState } from 'react';
import { l, useT, type L } from '@/app/i18n';
import { defaultRun, traceDoc, type AtlasRun, type Trace } from '@/engine/run';
import { pieceOf } from '@/engine/tokens';
import { Btn, Callout, DataTable, Kind, Rich } from '@/ui/basic';

export const STAGES: { id: string; title: L; lead: L; chapter: string; panel?: string }[] = [
  { id: 'source', title: l('1 · 来源', '1 · Source'), lead: l('一条原始文档带着来源、领域、语言和使用权限标记进入系统。这些元数据会跟着它走完全程。', 'A raw document enters with its source, domain, language and licence tag. That metadata travels with it all the way.'), chapter: 'c01', panel: 'a.storage' },
  { id: 'curation', title: l('2 · 加工与去重', '2 · Curation and dedup'), lead: l('每一步转换都记在文档的 history 上：改了什么，为什么保留或丢弃。', 'Every transformation is written to the document\'s history: what changed, and why it was kept or dropped.'), chapter: 'c02', panel: 'a.pipeline' },
  { id: 'release', title: l('3 · Dataset release', '3 · Dataset release'), lead: l('通过筛选的文档进入一个不可变的 release。release id、checksum 和 tokenizer 版本是之后一切可追溯性的锚点。', 'Kept documents enter an immutable release. Its id, checksum and tokenizer version anchor all later traceability.'), chapter: 'c01', panel: 'a.pipeline' },
  { id: 'tokens', title: l('4 · Token spans', '4 · Token spans'), lead: l('文本变成 token id。每个 token 记得自己来自原文的哪一段字符。', 'Text becomes token ids. Each token remembers which characters of the source it came from.'), chapter: 'c03', panel: 'b.tokens' },
  { id: 'sequences', title: l('5 · Sequence 与 occurrence', '5 · Sequences and occurrences'), lead: l('混合采样决定这篇文档被抽到几次（occurrence），packing 决定每次落在哪条 sequence 的哪些 slot。一篇文档可以对应多条 sequence。', 'Mixing decides how many times the document is drawn (occurrences); packing decides which slots of which sequence each draw occupies. One document can map to several sequences.'), chapter: 'c03', panel: 'b.packing' },
  { id: 'batches', title: l('6 · Batch、DP replica 与 optimizer step', '6 · Batch, DP replica and optimizer step'), lead: l('sequence 被分给某个 data-parallel replica，在某个 optimizer step 的某个 micro-batch 中参与 forward / backward。', 'A sequence is assigned to one data-parallel replica and takes part in forward and backward in one micro-batch of one optimizer step.'), chapter: 'c04', panel: 'c.shards' },
  { id: 'checkpoint', title: l('7 · Checkpoint lineage', '7 · Checkpoint lineage'), lead: l('这一步的结果只有被一个已提交的 checkpoint 包含才算保住。节点故障后，未被包含的步会回滚并重做——同一条 sequence 会被再消费一次。', 'A step\'s result is safe only once a committed checkpoint contains it. After a node failure, steps not yet contained are rolled back and redone — the same sequence is consumed again.'), chapter: 'c06', panel: 'd.checkpoint' },
];

const c = {
  pick: l('选择一条样本', 'Pick a sample'),
  kept: l('保留', 'kept'),
  dropped: l('已排除', 'excluded'),
  stops: l('这条文档在 **{stage}** 被排除（{reason}），因此不会出现在 release、token、sequence 或任何训练步中。追踪到此为止。', 'This document was excluded at **{stage}** ({reason}), so it does not appear in the release, in tokens, in sequences or in any training step. The trace ends here.'),
  collides: l('冲突对象', 'Collides with'),
  raw: l('原始内容', 'Raw payload'),
  final: l('加工后文本', 'Text after curation'),
  stage: l('阶段', 'Stage'),
  action: l('动作', 'Action'),
  detail: l('原因 / 细节', 'Reason / detail'),
  shard: l('所在数据 shard', 'Data shard'),
  tokCount: l('{n} 个 token（{chars} 个字符）', '{n} tokens ({chars} characters)'),
  occ: l('这篇文档被抽到 {n} 次。pass ≥ 1 表示有意的 oversampling：同一个 doc_id，不同的 occurrence_id。', 'The document was drawn {n} time(s). pass ≥ 1 means intentional oversampling: same doc_id, different occurrence_id.'),
  split: l('它比一条 sequence 长，被切成 {n} 段放进不同的 sequence。', 'It is longer than one sequence and was split into {n} pieces placed in different sequences.'),
  unconsumed: l('以下 sequence 落在本 epoch 被丢弃的尾部，没有被任何 optimizer step 消费：{ids}', 'These sequences fell into the dropped tail of the epoch and were not consumed by any optimizer step: {ids}'),
  lost: l('已回滚', 'rolled back'),
  ok: l('有效', 'effective'),
  replay: l('这条样本所在的 step {steps} 在第一次执行后节点故障（当时的 checkpoint 只写了一半，不能用）。训练从 step {from} 的已提交 checkpoint 恢复，这些步被重新执行，样本被再次消费——这是恢复造成的重放，不是数据管道的重复。', 'Step {steps}, which consumed this sample, ran once before the node failed (the checkpoint being written then was incomplete and unusable). Training resumed from the committed checkpoint of step {from}, the steps were executed again and the sample was consumed again — a replay caused by recovery, not a duplicate in the data pipeline.'),
  noCkpt: l('（尚无已提交 checkpoint 覆盖）', '(not yet covered by a committed checkpoint)'),
  scope: l('这里追踪的是数据与执行的 lineage。它不能说明某个 token 对某个参数或对最终模型能力的贡献。', 'What is traced here is data and execution lineage. It says nothing about how much a token contributed to any parameter or to the final model\'s ability.'),
  deeper: l('深入本章', 'Go deeper'),
  lab: l('打开实验', 'Open the lab'),
  run: l('Run', 'Run'),
};

/** Documents worth tracing, each showing a different relationship. Computed from the default run. */
export function notableDocs(run: AtlasRun): { doc_id: string; why: L }[] {
  const kept = run.curation.kept.map((r) => r.doc.doc_id);
  const traces = kept.map((id) => traceDoc(run, id));
  const out: { doc_id: string; why: L }[] = [{ doc_id: 'doc_017', why: l('被保留，并被多次采样', 'kept and sampled more than once') }];
  const replayed = traces.find((t) => t.consumptions.some((x) => x.lost));
  if (replayed) out.push({ doc_id: replayed.doc_id, why: l('因故障恢复被重放', 'replayed after a failure') });
  const split = traces.find((t) => new Set(t.placements.filter((p) => p.occurrence_id === t.placements[0]?.occurrence_id).map((p) => p.seq_id)).size > 1);
  if (split) out.push({ doc_id: split.doc_id, why: l('太长，被切到多条 sequence', 'too long, split across sequences') });
  out.push({ doc_id: 'doc_005', why: l('精确重复，被排除', 'exact duplicate, excluded') });
  out.push({ doc_id: 'doc_011', why: l('模板文本被判为近重复', 'template text judged a near duplicate') });
  out.push({ doc_id: 'doc_019', why: l('与评测题重合，被排除', 'overlaps an evaluation item, excluded') });
  return out.filter((x, i, a) => a.findIndex((y) => y.doc_id === x.doc_id) === i);
}

function Section({ i, tr, run }: { i: number; tr: Trace; run: AtlasRun }) {
  const t = useT();
  const r = tr.record!;
  const id = STAGES[i].id;
  if (id === 'source')
    return (
      <>
        <DataTable compact head={['doc_id', 'source', 'domain', 'language', 'licence']} rows={[[r.doc.doc_id, r.doc.source, r.doc.domain, r.doc.language, r.doc.licence]]} />
        <p className="small muted">{t(c.raw)}</p>
        <pre data-testid="trace-raw">{r.doc.raw}</pre>
      </>
    );
  if (id === 'curation')
    return (
      <>
        <DataTable compact head={[t(c.stage), t(c.action), t(c.detail)]} rows={r.history.map((h) => [h.stage, h.action, [h.reason, h.detail].filter(Boolean).join(' · ') || '—'])} />
        <p className="small muted">
          {t(c.final)} · content_hash <code>{r.content_hash}</code>
        </p>
        <pre>{r.text}</pre>
        {!r.kept && (
          <Callout tone="warn" testId="trace-stop">
            <Rich s={c.stops} vars={{ stage: r.droppedAt ?? '', reason: r.reason ?? '' }} />
            {r.collidesWith && (
              <>
                {' '}
                {t(c.collides)}: <code>{r.collidesWith}</code>
              </>
            )}
          </Callout>
        )}
      </>
    );
  if (id === 'release') {
    const m = run.curation.manifest;
    const shard = m.shards.find((s) => s.doc_ids.includes(tr.doc_id));
    return <DataTable compact head={['release_id', 'checksum', t(c.shard), 'tokenizer_version', 'schema']} rows={[[m.release_id, m.checksum, shard ? `${shard.shard_id} (${shard.checksum})` : '—', tr.tokenizer_version, m.schema_version]]} />;
  }
  if (id === 'tokens')
    return (
      <>
        <p>{t(c.tokCount, { n: tr.tokens.length, chars: r.text.length })}</p>
        <div className="tokstrip" data-testid="trace-tokens" style={{ background: 'var(--lab-bg)', color: 'var(--lab-ink)', padding: 10, borderRadius: 8 }}>
          {tr.tokens.map((tok, k) => (
            <span key={k} className="tok doc d0" title={`id ${tok.id} · chars ${tok.start}–${tok.end}`}>
              {tok.piece}
            </span>
          ))}
        </div>
      </>
    );
  if (id === 'sequences') {
    const occs = new Set(tr.placements.map((p) => p.occurrence_id));
    const maxPieces = Math.max(0, ...[...occs].map((o) => tr.placements.filter((p) => p.occurrence_id === o).length));
    return (
      <>
        <p>{t(c.occ, { n: occs.size })}</p>
        {maxPieces > 1 && <p>{t(c.split, { n: maxPieces })}</p>}
        <DataTable compact head={['occurrence_id', 'pass', 'seq_id', 'slots', 'doc tokens', 'EOS']} rows={tr.placements.map((p) => [p.occurrence_id, p.pass, p.seq_id, `${p.slotFrom}–${p.slotTo}`, `${p.docPosFrom}–${p.docPosTo}`, p.includesEos ? pieceOf(2) : '—'])} />
        {tr.unconsumed.length > 0 && <Callout tone="info">{t(c.unconsumed, { ids: tr.unconsumed.join(', ') })}</Callout>}
      </>
    );
  }
  if (id === 'batches')
    return (
      <DataTable
        compact
        head={['seq_id', 'occurrence_id', 'optimizer step', 'attempt', 'micro-batch', 'DP replica', '']}
        rows={tr.consumptions.map((x) => [x.seq_id, x.occurrence_id, x.step, x.attempt, x.acc, x.rank, x.lost ? <Kind k="fault">{t(c.lost)}</Kind> : <Kind k="control">{t(c.ok)}</Kind>])}
      />
    );
  const lost = tr.consumptions.filter((x) => x.lost);
  return (
    <>
      <DataTable compact head={['optimizer step', 'attempt', 'checkpoint', 'run_id']} rows={tr.consumptions.map((x) => [x.step, x.attempt, x.lost ? t(c.lost) : (x.firstCheckpoint ?? t(c.noCkpt)), run.run_id])} />
      {lost.length > 0 && (
        <Callout tone="warn" testId="trace-replay">
          <Rich s={c.replay} vars={{ steps: [...new Set(lost.map((x) => x.step))].join(', '), from: run.resumedFromStep ?? 0 }} />
        </Callout>
      )}
      <p className="small muted">
        {run.checkpoints.map((k) => `${k.ckpt_id} (${k.status})`).join(' · ')}
      </p>
    </>
  );
}

/**
 * Trace one sample. `guided` shows one stage at a time with Next / Back; otherwise every stage is listed.
 * Both modes read the same deterministic Atlas run.
 */
export function TraceView({ docId, guided, onPick }: { docId: string; guided?: boolean; onPick: (id: string) => void }) {
  const t = useT();
  const run = useMemo(() => defaultRun(), []);
  const tr = useMemo(() => traceDoc(run, docId), [run, docId]);
  const [step, setStep] = useState(0);
  const notable = useMemo(() => notableDocs(run), [run]);
  const last = tr.inRelease ? STAGES.length - 1 : 1;
  const cur = Math.min(step, last);
  const shown = guided ? [cur] : STAGES.map((_, i) => i).filter((i) => i <= last);
  return (
    <div data-testid="trace">
      <div className="card" style={{ marginBottom: 16 }}>
        <label htmlFor="trace-doc">
          <strong>{t(c.pick)}</strong>
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' }}>
          {notable.map((n) => (
            <button key={n.doc_id} type="button" className="btn" aria-pressed={docId === n.doc_id} onClick={() => { onPick(n.doc_id); setStep(0); }} data-testid={`trace-pick-${n.doc_id}`}>
              <code>{n.doc_id}</code> · {t(n.why)}
            </button>
          ))}
        </div>
        <select id="trace-doc" value={tr.found ? docId : ''} onChange={(e) => { onPick(e.target.value); setStep(0); }} data-testid="trace-select">
          {run.curation.records.map((r) => (
            <option key={r.doc.doc_id} value={r.doc.doc_id}>
              {r.doc.doc_id} · {r.doc.domain} · {r.kept ? t(c.kept) : `${t(c.dropped)}: ${r.reason}`}
            </option>
          ))}
        </select>
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          {t(c.run)}: <code>{run.run_id}</code> · {t(c.scope)}
        </p>
      </div>
      {tr.found &&
        shown.map((i) => (
          <section key={STAGES[i].id} className="card" style={{ marginBottom: 14 }} data-testid={`trace-stage-${STAGES[i].id}`}>
            <h3>{t(STAGES[i].title)}</h3>
            <p>{t(STAGES[i].lead)}</p>
            <Section i={i} tr={tr} run={run} />
            <p className="small" style={{ margin: '10px 0 0' }}>
              <a href={`#/learn/${STAGES[i].chapter}`}>{t(c.deeper)} →</a>
              {STAGES[i].panel && (
                <>
                  {' · '}
                  <a href={`#/labs/${STAGES[i].panel!.replace('.', '/')}`}>{t(c.lab)} →</a>
                </>
              )}
            </p>
          </section>
        ))}
      {guided && tr.found && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Btn onClick={() => setStep(Math.max(0, cur - 1))} disabled={cur === 0} testId="trace-back">
            ← {t(l('上一步', 'Back'))}
          </Btn>
          <Btn primary onClick={() => setStep(Math.min(last, cur + 1))} disabled={cur === last} testId="trace-next">
            {t(l('下一步', 'Next'))} →
          </Btn>
          <span className="muted small">
            {cur + 1} / {last + 1}
          </span>
        </div>
      )}
    </div>
  );
}
