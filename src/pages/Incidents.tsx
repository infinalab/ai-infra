import { useEffect, useMemo, useState } from 'react';
import { l, useT } from '@/app/i18n';
import { markSolved, saveNote, useSaved } from '@/app/store';
import { CHAPTERS } from '@/content/chapters';
import { INCIDENTS } from '@/incidents';
import type { IncidentDef, Outcome } from '@/incidents/types';
import { panelById, panelPath } from '@/labs/registry';
import { Btn, Callout, DataTable, Rich } from '@/ui/basic';

const c = {
  title: l('Incident Room', 'Incident Room'),
  lead: l('六个确定性的故障场景。每个场景的现象、证据和修复结果都由同一套模拟引擎在页面上计算出来；检查规则是透明的，没有 AI 评分。', 'Six deterministic incidents. Symptoms, evidence and the effect of every fix are computed on the page by the same simulation engines; the checking rule is transparent and there is no AI scoring.'),
  flow: l('流程：看现象 → 选择证据 → 提出假设 → 只改一处 → 对比结果 → 阅读解释。', 'Flow: read the symptom → choose evidence → state a hypothesis → change one thing → compare → read the explanation.'),
  s1: l('1 · 现象', '1 · Symptom'),
  s2: l('2 · 打开你认为相关的证据', '2 · Open the evidence you think matters'),
  s3: l('3 · 提出假设', '3 · State a hypothesis'),
  s4: l('4 · 只改一处，再运行', '4 · Change one thing and rerun'),
  s5: l('5 · 解释', '5 · Explanation'),
  open: l('查看', 'Open'),
  key: l('关键证据', 'key evidence'),
  context: l('背景信息', 'context'),
  evidenceScore: l('你打开了 {k} / {n} 条关键证据。', 'You opened {k} of {n} key observations.'),
  before: l('故障配置', 'Faulty configuration'),
  after: l('修改后', 'After the change'),
  metric: l('指标', 'Metric'),
  resolved: l('按规则判定：已解决', 'By the rule: resolved'),
  notResolved: l('按规则判定：未解决', 'By the rule: not resolved'),
  rule: l('判定规则', 'Rule'),
  next: l('还需要哪个指标来排除其他解释', 'A metric that would rule out another explanation'),
  reveal: l('查看解释', 'Show the explanation'),
  note: l('用自己的话写下根因和依据（只保存在本机）', 'Write the root cause and your evidence in your own words (saved on this device only)'),
  ref: l('参考答案', 'Reference answer'),
  explore: l('在实验室中自由探索同一个模型', 'Explore the same model freely in the lab'),
  solved: l('已解决', 'solved'),
  chapters: l('相关章节', 'Related chapters'),
  all: l('全部场景', 'All incidents'),
  needHyp: l('先选一个假设，再看解释。', 'Pick a hypothesis first, then read the explanation.'),
};

function OutcomeTable({ a, b }: { a: Outcome; b?: Outcome }) {
  const t = useT();
  const tone = (x?: string) => (x === 'bad' ? '✕ ' : x === 'good' ? '✓ ' : x === 'warn' ? '! ' : '');
  return (
    <DataTable
      compact
      head={b ? [t(c.metric), t(c.before), t(c.after)] : [t(c.metric), t(c.before)]}
      rows={a.metrics.map((m, i) => {
        const row = [t(m.label), `${tone(m.tone)}${m.value}`];
        if (b) row.push(b.metrics[i] ? `${tone(b.metrics[i].tone)}${b.metrics[i].value}` : '—');
        return row;
      })}
    />
  );
}

export function IncidentPage({ inc }: { inc: IncidentDef }) {
  const t = useT();
  const saved = useSaved();
  const baseline = useMemo(() => inc.baseline(), [inc]);
  const evidence = useMemo(() => inc.evidence(), [inc]);
  const [opened, setOpened] = useState<string[]>([]);
  const [hyp, setHyp] = useState<string | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const fixDef = inc.fixes.find((f) => f.id === fix);
  const outcome = useMemo(() => fixDef?.run(), [fixDef]);
  const hypDef = inc.hypotheses.find((h) => h.id === hyp);
  const keys = evidence.filter((e) => e.key);
  const panel = panelById(inc.panel);
  const solvedNow = !!outcome?.resolved && !!hypDef?.correct;
  useEffect(() => {
    if (solvedNow) markSolved(inc.id);
  }, [solvedNow, inc.id]);
  return (
    <article className="wrap narrow" data-testid={`incident-${inc.id}`}>
      <header className="chap-head">
        <a href="#/incidents" className="small">
          ← {t(c.all)}
        </a>
        <h1>
          {inc.n}. {t(inc.title)}
        </h1>
      </header>
      <section className="part">
        <h2>{t(c.s1)}</h2>
        {inc.symptom.map((s, i) => (
          <p key={i}>
            <Rich s={s} />
          </p>
        ))}
        <OutcomeTable a={baseline} />
      </section>
      <section className="part">
        <h2>{t(c.s2)}</h2>
        <div className="grid">
          {evidence.map((e) => {
            const on = opened.includes(e.id);
            return (
              <div className="card" key={e.id} style={{ padding: '10px 14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                  <strong>{t(e.label)}</strong>
                  {!on && (
                    <Btn onClick={() => setOpened([...opened, e.id])} testId={`ev-${e.id}`}>
                      {t(c.open)}
                    </Btn>
                  )}
                </div>
                {on && (
                  <>
                    <p className="mono" style={{ margin: '6px 0' }} data-testid={`ev-val-${e.id}`}>
                      {e.value}
                    </p>
                    <p className="small" style={{ margin: 0 }}>
                      <span className="pill">{t(e.key ? c.key : c.context)}</span> <Rich s={e.supports} />
                    </p>
                  </>
                )}
              </div>
            );
          })}
        </div>
        {opened.length > 0 && <p className="small muted" style={{ marginTop: 8 }}>{t(c.evidenceScore, { k: keys.filter((k) => opened.includes(k.id)).length, n: keys.length })}</p>}
      </section>
      <section className="part">
        <h2>{t(c.s3)}</h2>
        <div className="choice-list" role="group" aria-label={t(c.s3)}>
          {inc.hypotheses.map((h) => (
            <button key={h.id} type="button" className={`choice${hyp === h.id ? (h.correct ? ' right' : ' wrong') : ''}`} aria-pressed={hyp === h.id} onClick={() => setHyp(h.id)} data-testid={`hyp-${h.id}`}>
              <Rich s={h.label} />
            </button>
          ))}
        </div>
        {hypDef && (
          <Callout tone={hypDef.correct ? 'good' : 'warn'} testId="hyp-feedback">
            <Rich s={hypDef.feedback} />
          </Callout>
        )}
      </section>
      <section className="part">
        <h2>{t(c.s4)}</h2>
        <div className="choice-list" role="group" aria-label={t(c.s4)}>
          {inc.fixes.map((f) => (
            <button key={f.id} type="button" className="choice" aria-pressed={fix === f.id} onClick={() => setFix(f.id)} data-testid={`fix-${f.id}`}>
              <Rich s={f.label} />
            </button>
          ))}
        </div>
        {outcome && (
          <div data-testid="fix-outcome" data-resolved={outcome.resolved}>
            <OutcomeTable a={baseline} b={outcome} />
            <Callout tone={outcome.resolved ? 'good' : 'bad'} title={t(outcome.resolved ? c.resolved : c.notResolved)}>
              <Rich s={outcome.note} />
            </Callout>
          </div>
        )}
        <p className="small muted">
          <Rich s={inc.rule} />
        </p>
      </section>
      <section className="part">
        <h2>{t(c.s5)}</h2>
        <label htmlFor="inc-note" className="small">
          {t(c.note)}
        </label>
        <textarea id="inc-note" className="note" value={saved.notes[inc.id] ?? ''} onChange={(e) => saveNote(inc.id, e.target.value)} data-testid="inc-note" />
        <div style={{ margin: '10px 0' }}>
          <Btn primary onClick={() => setReveal(true)} disabled={!hyp} testId="inc-reveal">
            {t(c.reveal)}
          </Btn>{' '}
          {!hyp && <span className="small muted">{t(c.needHyp)}</span>}
        </div>
        {reveal && (
          <div data-testid="inc-explanation">
            {inc.explanation.map((s, i) => (
              <p key={i}>
                <Rich s={s} />
              </p>
            ))}
            <Callout title={t(c.next)}>
              <Rich s={inc.nextMetric} />
            </Callout>
            <Callout tone="good" title={t(c.ref)}>
              <Rich s={inc.reference} />
            </Callout>
          </div>
        )}
        <p className="small">
          {panel && (
            <a href={`#${panelPath(panel)}`}>{t(c.explore)} →</a>
          )}{' '}
          · {t(c.chapters)}:{' '}
          {inc.chapters.map((id) => {
            const ch = CHAPTERS.find((x) => x.id === id);
            return ch ? (
              <a key={id} href={`#/learn/${id}`} style={{ marginRight: 10 }}>
                {String(ch.n).padStart(2, '0')} {t(ch.title)}
              </a>
            ) : null;
          })}
        </p>
      </section>
    </article>
  );
}

export function IncidentsIndex() {
  const t = useT();
  const saved = useSaved();
  return (
    <div className="wrap">
      <header className="chap-head">
        <h1>{t(c.title)}</h1>
        <p className="q">{t(c.lead)}</p>
        <p className="muted">{t(c.flow)}</p>
      </header>
      <div className="grid g2">
        {INCIDENTS.map((inc) => (
          <a className="card" key={inc.id} href={`#/incidents/${inc.id}`} data-testid={`inc-card-${inc.id}`}>
            <span className="tag">Incident {inc.n}</span> {saved.solved.includes(inc.id) && <span className="pill done">✓ {t(c.solved)}</span>}
            <h3 style={{ margin: '4px 0 6px' }}>{t(inc.title)}</h3>
            <p className="small muted" style={{ margin: 0 }}>
              <Rich s={inc.symptom[0]} />
            </p>
          </a>
        ))}
      </div>
    </div>
  );
}
