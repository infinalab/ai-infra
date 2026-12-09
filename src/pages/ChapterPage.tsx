import { useState } from 'react';
import { l, useT, type L } from '@/app/i18n';
import { markDone, toggleLater, useSaved } from '@/app/store';
import { CHAPTERS } from '@/content/chapters';
import { PATHS } from '@/content/common';
import { sourceById } from '@/content/sources';
import type { Block, Chapter, InterviewItem } from '@/content/types';
import { panelById, panelPath } from '@/labs/registry';
import { Btn, Callout, DataTable, Rich, RichText, Tex } from '@/ui/basic';
import { Panel } from '@/ui/Panel';

const c = {
  s1: l('一个具体问题', 'A concrete problem'),
  s2: l('先预测', 'Predict first'),
  s3: l('动手实验', 'Run the experiment'),
  s4: l('白话解释', 'In plain words'),
  s5: l('深入机制', 'The mechanism'),
  s6: l('方案取舍', 'Trade-offs'),
  s7: l('与数据工程的联系', 'Bridge from data engineering'),
  s8: l('迁移与面试', 'Transfer and interview'),
  s9: l('来源、假设与范围', 'Sources, assumptions and scope'),
  option: l('方案', 'Option'),
  when: l('何时采用', 'When to use'),
  cost: l('代价', 'Cost'),
  concept: l('已有概念', 'What you know'),
  link: l('在这里对应', 'Here it relates to'),
  boundary: l('类比的边界', 'Where the analogy stops'),
  transfer: l('迁移题', 'Transfer question'),
  show: l('查看参考思路', 'Show a reference answer'),
  interview: l('面试题', 'Interview questions'),
  followUps: l('追问', 'Follow-ups'),
  mistakes: l('常见错误', 'Common mistakes'),
  answer: l('Reference answer (English)', 'Reference answer'),
  probing: l('这道题在考什么', 'What it probes'),
  task: l('试一试', 'Try this'),
  open: l('单独打开此实验', 'Open this panel on its own'),
  pseudo: l('pseudocode — 示意，不可直接运行', 'pseudocode — illustrative, not runnable as is'),
  illus: l('示意代码 — 未在本站执行或测试', 'illustrative code — not executed or tested by this site'),
  done: l('标记本章已学完', 'Mark chapter as done'),
  undone: l('已学完 ✓（点击取消）', 'Done ✓ (click to undo)'),
  later: l('稍后复习', 'Review later'),
  laterOn: l('已加入稍后复习 ★', 'Saved for review ★'),
  prev: l('上一章', 'Previous'),
  next: l('下一章', 'Next'),
  ext: l('相关扩展', 'Related extensions'),
  assumptions: l('模型假设与模拟范围', 'Model assumptions and scope'),
  sources: l('参考来源', 'Sources'),
  noSources: l('本章为概念讲解，未引用外部来源中的具体表述。', 'This chapter is conceptual and does not rely on specific statements from external sources.'),
  checked: l('核对于', 'checked'),
  panelMissing: l('（该实验尚未就绪）', '(this panel is not available yet)'),
  progressNote: l('完成状态只表示学习进度。', 'Completion marks learning progress only.'),
};

export function Blocks({ blocks }: { blocks: Block[] }) {
  const t = useT();
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'p':
            return (
              <p key={i}>
                <Rich s={b.s} />
              </p>
            );
          case 'h':
            return <h4 key={i}>{t(b.s)}</h4>;
          case 'list':
            return (
              <ul key={i}>
                {b.items.map((it, k) => (
                  <li key={k}>
                    <Rich s={it} />
                  </li>
                ))}
              </ul>
            );
          case 'tex':
            return (
              <div key={i} className="card" style={{ margin: '0 0 1em', padding: '10px 16px' }}>
                <Tex block>{b.tex}</Tex>
                {b.where && (
                  <ul className="small" style={{ marginBottom: 0 }}>
                    {b.where.map((w, k) => (
                      <li key={k}>
                        <Rich s={w} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          case 'code':
            return (
              <figure key={i} style={{ margin: '0 0 1em' }}>
                <pre>
                  <code style={{ background: 'none', padding: 0 }}>{b.code}</code>
                </pre>
                <figcaption className="small muted">
                  {b.lang} · {t(b.kind === 'pseudocode' ? c.pseudo : c.illus)}
                  {b.caption ? ` · ${t(b.caption)}` : ''}
                </figcaption>
              </figure>
            );
          case 'table':
            return <DataTable key={i} head={b.head.map((h) => t(h))} rows={b.rows.map((r) => r.map((x, k) => <Rich key={k} s={x} />))} />;
          case 'note':
            return (
              <Callout key={i} tone="warn">
                <Rich s={b.s} />
              </Callout>
            );
        }
      })}
    </>
  );
}

export function InterviewCard({ it }: { it: InterviewItem }) {
  const t = useT();
  return (
    <details className="qa">
      <summary lang="en">{it.q}</summary>
      <p className="small muted" style={{ marginBottom: 2 }}>
        {t(c.probing)}
      </p>
      <p lang="zh-CN">
        <RichText text={it.explainZh} />
      </p>
      <p className="small muted" style={{ marginBottom: 2 }}>
        {t(c.answer)}
      </p>
      <p lang="en">
        <RichText text={it.answerEn} />
      </p>
      <p className="small muted" style={{ marginBottom: 2 }}>
        {t(c.followUps)}
      </p>
      <ul lang="en">
        {it.followUps.map((f, i) => (
          <li key={i}>{f}</li>
        ))}
      </ul>
      <p className="small muted" style={{ marginBottom: 2 }}>
        {t(c.mistakes)}
      </p>
      <ul>
        {it.mistakes.map((m, i) => (
          <li key={i}>
            <Rich s={m} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function Predict({ ch }: { ch: Chapter }) {
  const t = useT();
  const [pick, setPick] = useState<number | null>(null);
  return (
    <>
      <p>
        <Rich s={ch.predict.prompt} />
      </p>
      <div className="choice-list" role="group" aria-label={t(c.s2)}>
        {ch.predict.options.map((o, i) => (
          <button key={i} type="button" className={`choice${pick === i ? (o.correct ? ' right' : ' wrong') : ''}`} aria-pressed={pick === i} onClick={() => setPick(i)} data-testid={`predict-${i}`}>
            <Rich s={o.label} />
          </button>
        ))}
      </div>
      {pick !== null && (
        <Callout tone={ch.predict.options[pick].correct ? 'good' : 'warn'} testId="predict-feedback">
          <Rich s={ch.predict.options[pick].feedback} />
        </Callout>
      )}
    </>
  );
}

const Part = ({ n, id, title, children }: { n: number; id: string; title: L; children: React.ReactNode }) => {
  const t = useT();
  return (
    <section className="part" id={id} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>
        <span className="step-n">{n}</span>
        {t(title)}
      </h2>
      {children}
    </section>
  );
};

export function ChapterPage({ ch }: { ch: Chapter }) {
  const t = useT();
  const saved = useSaved();
  const idx = CHAPTERS.findIndex((x) => x.id === ch.id);
  const prev = CHAPTERS[idx - 1];
  const next = CHAPTERS[idx + 1];
  const done = saved.done.includes(ch.id);
  const later = saved.later.includes(ch.id);
  const parts: [string, L][] = [['p1', c.s1], ['p2', c.s2], ['p3', c.s3], ['p4', c.s4], ['p5', c.s5], ['p6', c.s6], ['p7', c.s7], ['p8', c.s8], ['p9', c.s9]];
  return (
    <article className="wrap" data-testid={`chapter-${ch.id}`}>
      <header className="chap-head">
        <span className="tag">
          {t(PATHS[ch.path].title)} · {String(ch.n).padStart(2, '0')}
        </span>
        <h1>{t(ch.title)}</h1>
        <p className="q">{t(ch.question)}</p>
        <ul className="toc no-print">
          {parts.map(([id, title], i) => (
            <li key={id}>
              <a href={`#/learn/${ch.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView(); }}>
                {i + 1} {t(title)}
              </a>
            </li>
          ))}
        </ul>
      </header>
      <div className="narrow">
        <Part n={1} id="p1" title={c.s1}>
          {ch.scenario.map((s, i) => (
            <p key={i}>
              <Rich s={s} />
            </p>
          ))}
        </Part>
        <Part n={2} id="p2" title={c.s2}>
          <Predict ch={ch} />
        </Part>
      </div>
      <Part n={3} id="p3" title={c.s3}>
        {ch.panels.map((p) => {
          const def = panelById(p.id);
          return (
            <div key={p.id}>
              <Callout title={t(c.task)}>
                <Rich s={p.task} />{' '}
                {def ? (
                  <a className="small no-print" href={`#${panelPath(def)}`}>
                    {t(c.open)} →
                  </a>
                ) : (
                  <span className="small muted">{t(c.panelMissing)}</span>
                )}
              </Callout>
              <Panel id={p.id} />
            </div>
          );
        })}
      </Part>
      <div className="narrow">
        <Part n={4} id="p4" title={c.s4}>
          {ch.plain.map((s, i) => (
            <p key={i}>
              <Rich s={s} />
            </p>
          ))}
        </Part>
        <Part n={5} id="p5" title={c.s5}>
          {ch.deep.map((d, i) => (
            <details key={i} className="qa" open={i === 0}>
              <summary>{t(d.title)}</summary>
              <Blocks blocks={d.blocks} />
            </details>
          ))}
        </Part>
      </div>
      <Part n={6} id="p6" title={c.s6}>
        <DataTable head={[t(c.option), t(c.when), t(c.cost)]} rows={ch.tradeoffs.map((r) => [<strong><Rich s={r.option} /></strong>, <Rich s={r.when} />, <Rich s={r.cost} />])} />
      </Part>
      <Part n={7} id="p7" title={c.s7}>
        <DataTable head={[t(c.concept), t(c.link), t(c.boundary)]} rows={ch.bridge.map((r) => [<strong><Rich s={r.concept} /></strong>, <Rich s={r.link} />, <Rich s={r.boundary} />])} />
      </Part>
      <div className="narrow">
        <Part n={8} id="p8" title={c.s8}>
          <h3>{t(c.transfer)}</h3>
          <p>
            <Rich s={ch.transfer.q} />
          </p>
          <details className="qa">
            <summary>{t(c.show)}</summary>
            <p>
              <Rich s={ch.transfer.a} />
            </p>
          </details>
          <h3>{t(c.interview)}</h3>
          {ch.interview.map((it, i) => (
            <InterviewCard key={i} it={it} />
          ))}
        </Part>
        <Part n={9} id="p9" title={c.s9}>
          <h3>{t(c.sources)}</h3>
          {ch.sources.length === 0 ? (
            <p className="muted">{t(c.noSources)}</p>
          ) : (
            <ul>
              {ch.sources.map((id) => {
                const s = sourceById(id);
                return s ? (
                  <li key={id}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer">
                      {s.title}
                    </a>{' '}
                    <span className="small muted">
                      — {s.version}; {t(c.checked)} {s.checkedAt}
                    </span>
                  </li>
                ) : null;
              })}
            </ul>
          )}
          <h3>{t(c.assumptions)}</h3>
          <ul>
            {ch.assumptions.map((a, i) => (
              <li key={i}>
                <Rich s={a} />
              </li>
            ))}
          </ul>
          {ch.extensions && ch.extensions.length > 0 && (
            <>
              <h3>{t(c.ext)}</h3>
              <div className="grid g2">
                {ch.extensions.map((e, i) => (
                  <div className="card" key={i}>
                    <strong>{t(e.title)}</strong>
                    <p className="small" style={{ margin: '6px 0 0' }}>
                      <Rich s={e.body} />
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}
        </Part>
        <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 26, alignItems: 'center' }}>
          <Btn primary={!done} onClick={() => markDone(ch.id, !done)} testId="mark-done">
            {t(done ? c.undone : c.done)}
          </Btn>
          <Btn onClick={() => toggleLater(ch.id)} pressed={later} testId="mark-later">
            {t(later ? c.laterOn : c.later)}
          </Btn>
          <span className="small muted">{t(c.progressNote)}</span>
        </div>
        <nav className="chap-nav no-print" aria-label={t(l('章节导航', 'Chapter navigation'))}>
          {prev ? (
            <a href={`#/learn/${prev.id}`}>
              ← {t(c.prev)}: {t(prev.title)}
            </a>
          ) : (
            <span />
          )}
          {next ? (
            <a href={`#/learn/${next.id}`}>
              {t(c.next)}: {t(next.title)} →
            </a>
          ) : (
            <a href="#/incidents">{t(l('进入 Incident Room', 'Enter the Incident Room'))} →</a>
          )}
        </nav>
      </div>
    </article>
  );
}
