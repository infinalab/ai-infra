import { useEffect, useRef } from 'react';
import { chapterById } from '@/content/chapters';
import type { LabId } from '@/content/types';
import { incidentById } from '@/incidents';
import { ChapterPage } from '@/pages/ChapterPage';
import { Home } from '@/pages/Home';
import { IncidentPage, IncidentsIndex } from '@/pages/Incidents';
import { AboutPage, CheatSheet, GlossaryPage, InterviewPage, LabPage, LabsIndex, LearnIndex } from '@/pages/Simple';
import { TraceView } from '@/pages/Trace';
import { l, LangProvider, useLang, useT } from './i18n';
import { useRoute, type Route } from './router';

const NAV = [
  { href: '#/journey', key: 'journey', label: l('追踪', 'Trace') },
  { href: '#/learn', key: 'learn', label: l('章节', 'Chapters') },
  { href: '#/labs', key: 'labs', label: l('实验室', 'Labs') },
  { href: '#/incidents', key: 'incidents', label: l('故障', 'Incidents') },
  { href: '#/interview', key: 'interview', label: l('面试', 'Interview') },
  { href: '#/glossary', key: 'glossary', label: l('术语', 'Glossary') },
  { href: '#/cheatsheet', key: 'cheatsheet', label: l('速查', 'Cheat sheet') },
];
const LAB_IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const DOC_RE = /^doc_\d{3}$/;

function TracePage({ route, guided }: { route: Route; guided: boolean }) {
  const t = useT();
  const fromUrl = route.parts[1] ?? '';
  const docId = DOC_RE.test(fromUrl) ? fromUrl : 'doc_017';
  const base = guided ? '/journey' : '/trace';
  return (
    <div className="wrap narrow">
      <header className="chap-head">
        <span className="tag">{guided ? 'Guided Journey' : 'Trace one sample'}</span>
        <h1>{t(guided ? l('沿着一个样本，走完一次训练', 'Follow one sample through a training run') : l('追踪一条样本的完整 lineage', 'The full lineage of one sample'))}</h1>
        <p className="q">{t(l('选择一个稳定的 doc_id，查看它从来源到 checkpoint 的每一步。同一篇文档可能对应多条 sequence、被多次采样，或因故障恢复而重放；被过滤的文档不会出现在训练输入中。', 'Pick a stable doc_id and see every stage from source to checkpoint. One document may map to several sequences, be sampled several times, or be replayed after a failure; a filtered document never appears in training input.'))}</p>
        <p className="small">
          <a href={`#${guided ? '/trace' : '/journey'}/${docId}`} data-testid="trace-mode">
            {t(guided ? l('一次显示全部阶段 →', 'Show all stages at once →') : l('切换到逐步导览 →', 'Switch to the guided walk →'))}
          </a>
        </p>
      </header>
      <TraceView key={`${base}-${docId}`} docId={docId} guided={guided} onPick={(id) => (window.location.hash = `#${base}/${id}`)} />
    </div>
  );
}

function Page({ route }: { route: Route }) {
  const t = useT();
  const [a, b, c] = route.parts;
  if (!a) return <Home />;
  if (a === 'journey') return <TracePage route={route} guided />;
  if (a === 'trace') return <TracePage route={route} guided={false} />;
  if (a === 'learn') {
    const ch = b ? chapterById(b) : undefined;
    return ch ? <ChapterPage key={ch.id} ch={ch} /> : <LearnIndex />;
  }
  if (a === 'labs') return b && LAB_IDS.includes(b) ? <LabPage lab={b as LabId} slug={c} /> : <LabsIndex />;
  if (a === 'incidents') {
    const inc = b ? incidentById(b) : undefined;
    return inc ? <IncidentPage key={inc.id} inc={inc} /> : <IncidentsIndex />;
  }
  if (a === 'interview') return <InterviewPage />;
  if (a === 'glossary') return <GlossaryPage initial={route.query.get('q') ?? ''} />;
  if (a === 'cheatsheet') return <CheatSheet />;
  if (a === 'about') return <AboutPage />;
  return (
    <div className="wrap narrow chap-head" data-testid="not-found">
      <h1>{t(l('没有这个页面', 'No such page'))}</h1>
      <p>
        <a href="#/">{t(l('回到首页', 'Back to the start'))}</a>
      </p>
    </div>
  );
}

function Shell() {
  const route = useRoute();
  const t = useT();
  const { lang, setLang } = useLang();
  const main = useRef<HTMLElement>(null);
  const path = route.parts.join('/');
  const first = useRef(true);
  useEffect(() => {
    // On first load keep the natural tab order (skip link first); after navigation move focus to the new page.
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [path]);
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>
        {t(l('跳到正文', 'Skip to content'))}
      </a>
      <header className="top">
        <div className="top-in">
          <a className="brand" href="#/" aria-label="From Data to Gradients">
            <img src="./favicon.svg" alt="" />
            <span>{t(l('从数据到梯度', 'From Data to Gradients'))}</span>
          </a>
          <nav className="top-nav" aria-label={t(l('主导航', 'Main'))}>
            {NAV.map((n) => (
              <a key={n.key} href={n.href} aria-current={route.parts[0] === n.key || (n.key === 'journey' && route.parts[0] === 'trace') ? 'page' : undefined} data-testid={`nav-${n.key}`}>
                {t(n.label)}
              </a>
            ))}
          </nav>
          <div className="lang" role="group" aria-label={t(l('语言', 'Language'))}>
            <button type="button" aria-pressed={lang === 'zh'} onClick={() => setLang('zh')} data-testid="lang-zh">
              中文
            </button>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')} data-testid="lang-en">
              EN
            </button>
          </div>
        </div>
      </header>
      <main ref={main} id="main" tabIndex={-1}>
        <Page route={route} />
      </main>
      <footer className="foot">
        <div className="wrap">
          <span>From Data to Gradients · Xiaotao Feng</span>
          <a href="https://infinalab.github.io/">{t(l('返回主页', 'Back to homepage'))}</a>
          <a href="https://infinalab.github.io/data-engineer/">{t(l('前置：数据工程', 'Prerequisite: data engineering'))}</a>
          <a href="#/about" data-testid="nav-about">{t(l('模型、来源与数据', 'Models, sources and data'))}</a>
        </div>
      </footer>
    </>
  );
}

export function App() {
  return (
    <LangProvider>
      <Shell />
    </LangProvider>
  );
}
