import { l, useT } from '@/app/i18n';
import { useSaved } from '@/app/store';
import { CHAPTERS } from '@/content/chapters';
import { LABS, PATHS } from '@/content/common';
import type { LabId, PathId } from '@/content/types';
import { INCIDENTS } from '@/incidents';
import { SystemMap } from './SystemMap';

const PATH_ORDER: PathId[] = ['data', 'pretrain', 'platform', 'distributed'];

export function Home() {
  const t = useT();
  const saved = useSaved();
  return (
    <div className="wrap">
      <section className="hero">
        <span className="tag">From Data to Gradients · {t(l('AI 基础设施交互实验室', 'An Interactive AI Infrastructure Lab'))}</span>
        <h1>{t(l('追踪一个样本，理解一整套训练系统。', 'Follow one sample. Understand an entire training system.'))}</h1>
        <p className="sub">{t(l('看原始数据怎样变成训练 token，平台怎样协调作业，GPU 怎样把一个个 batch 变成同步的参数更新。', 'Explore how raw data becomes training tokens, how platforms coordinate jobs, and how GPUs turn batches into synchronized updates.'))}</p>
        <div className="hero-cta">
          <a className="cta primary" href="#/journey" data-testid="cta-trace">
            {t(l('追踪一次训练', 'Trace a training run'))}
          </a>
          <a className="cta" href="#/incidents/i1" data-testid="cta-gpu">
            {t(l('GPU 为什么在等待？', 'Why are my GPUs waiting?'))}
          </a>
        </div>
        <p className="small muted">{t(l('贯穿全站的 Atlas-7B Training Run 是虚构的教学案例：合成语料、虚构硬件、可复现的事件。所有数字都是教学模型的预测，不是 benchmark。', 'The Atlas-7B Training Run used throughout is a fictional teaching case: synthetic corpus, fictional hardware, reproducible events. Every number is a teaching-model prediction, not a benchmark.'))}</p>
      </section>

      <section className="sec">
        <h2>{t(l('三种进入方式', 'Three ways in'))}</h2>
        <div className="grid g3">
          <a className="card" href="#/journey" data-testid="mode-journey">
            <span className="tag">Guided Journey</span>
            <h3>{t(l('沿着一个样本走一遍', 'Walk along one sample'))}</h3>
            <p className="small muted" style={{ margin: 0 }}>{t(l('从原始文档到 token、sequence、DP replica、optimizer step 和 checkpoint，一步一步看。', 'From raw document to tokens, sequences, DP replica, optimizer step and checkpoint, one stage at a time.'))}</p>
          </a>
          <a className="card" href="#/learn" data-testid="mode-explore">
            <span className="tag">Explore the System</span>
            <h3>{t(l('拆开单个组件', 'Take one component apart'))}</h3>
            <p className="small muted" style={{ margin: 0 }}>{t(l('从系统地图或章节列表进入，每章带一个可操作的实验。', 'Enter from the system map or the chapter list; every chapter comes with an operable experiment.'))}</p>
          </a>
          <a className="card" href="#/incidents" data-testid="mode-incidents">
            <span className="tag">Incident Room</span>
            <h3>{t(l('诊断一次故障', 'Diagnose an incident'))}</h3>
            <p className="small muted" style={{ margin: 0 }}>{t(l('训练变慢、OOM、数据重复、恢复异常：看证据，提假设，只改一处，对比结果。', 'Slow training, OOM, duplicated data, a bad resume: read evidence, form a hypothesis, change one thing, compare.'))}</p>
          </a>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>{t(l('三种方式使用同一套概念、同一份合成数据和同一组模拟引擎。', 'All three use the same concepts, the same synthetic data and the same simulation engines.'))}</p>
      </section>

      <section className="sec">
        <h2>{t(l('系统地图', 'System map'))}</h2>
        <SystemMap />
      </section>

      <section className="sec">
        <h2>{t(l('四条学习路径', 'Four learning paths'))}</h2>
        <div className="grid g2">
          {PATH_ORDER.map((p) => (
            <div className="card" key={p}>
              <h3>{t(PATHS[p].title)}</h3>
              <ul style={{ marginBottom: 0 }}>
                {CHAPTERS.filter((ch) => ch.path === p).map((ch) => (
                  <li key={ch.id}>
                    <a href={`#/learn/${ch.id}`}>
                      {String(ch.n).padStart(2, '0')} {t(ch.title)}
                    </a>{' '}
                    {saved.done.includes(ch.id) && <span className="pill done">✓</span>}
                    <div className="small muted">{t(ch.question)}</div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="sec">
        <h2>{t(l('六个实验室', 'Six labs'))}</h2>
        <div className="grid g3">
          {(Object.keys(LABS) as LabId[]).map((id) => (
            <a className="card" key={id} href={`#/labs/${id}`}>
              <h3 style={{ fontSize: '1rem' }}>{t(LABS[id].title)}</h3>
              <p className="small muted" style={{ margin: 0 }}>{t(LABS[id].blurb)}</p>
            </a>
          ))}
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          {t(l('学习进度：{d} / {n} 章，{s} / {m} 个故障场景。进度只保存在本机，表示学习进度，不是能力认证。', 'Progress: {d} / {n} chapters, {s} / {m} incidents. Progress is stored on this device only and marks learning progress, not a qualification.'), { d: saved.done.length, n: CHAPTERS.length, s: saved.solved.length, m: INCIDENTS.length })}
        </p>
      </section>
    </div>
  );
}
