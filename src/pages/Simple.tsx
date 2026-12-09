import { useMemo, useState } from 'react';
import { bytes, l, num, useT } from '@/app/i18n';
import { replaceQuery } from '@/app/router';
import { clearAll, useSaved } from '@/app/store';
import { CHAPTERS } from '@/content/chapters';
import { LABS, PATHS } from '@/content/common';
import { TERMS } from '@/content/glossary';
import { BRIDGE, CORE_INTERVIEW } from '@/content/interview';
import { SOURCES } from '@/content/sources';
import type { LabId, PathId } from '@/content/types';
import { batchMath } from '@/engine/mix';
import { INCIDENTS } from '@/incidents';
import { panelPath, panelsOf } from '@/labs/registry';
import { Btn, Callout, DataTable, Rich, Tex } from '@/ui/basic';
import { Panel } from '@/ui/Panel';
import { InterviewCard } from './ChapterPage';

const PATH_ORDER: PathId[] = ['data', 'pretrain', 'platform', 'distributed'];
const LAB_ORDER: LabId[] = ['a', 'b', 'c', 'd', 'e', 'f'];

export function LearnIndex() {
  const t = useT();
  const saved = useSaved();
  return (
    <div className="wrap">
      <header className="chap-head">
        <h1>{t(l('四条路径，十个章节', 'Four paths, ten chapters'))}</h1>
        <p className="q">{t(l('每章结构相同：一个具体问题 → 先预测 → 动手实验 → 白话解释 → 深入机制 → 取舍 → 与数据工程的联系 → 迁移与面试 → 来源与假设。首次导览约 30–45 分钟；这是路线建议，不代表短时间即可掌握生产级训练系统。', 'Every chapter has the same shape: a concrete problem → predict → experiment → plain words → mechanism → trade-offs → bridge from data engineering → transfer and interview → sources and assumptions. A first tour takes roughly 30–45 minutes; that is a suggested route, not a claim that production training systems can be mastered quickly.'))}</p>
        <p className="muted small">
          {t(l('前置基础：', 'Prerequisite: '))}
          <a href="https://infinalab.github.io/data-engineer/">Data Engineering Universe</a>
        </p>
      </header>
      {PATH_ORDER.map((p) => (
        <section className="sec" key={p}>
          <h2>{t(PATHS[p].title)}</h2>
          <div className="grid g2">
            {CHAPTERS.filter((ch) => ch.path === p).map((ch) => (
              <a className="card" key={ch.id} href={`#/learn/${ch.id}`} data-testid={`chap-card-${ch.id}`}>
                <span className="tag">{String(ch.n).padStart(2, '0')}</span> {saved.done.includes(ch.id) && <span className="pill done">✓</span>} {saved.later.includes(ch.id) && <span className="pill">★</span>}
                <h3 style={{ margin: '4px 0 6px' }}>{t(ch.title)}</h3>
                <p className="small muted" style={{ margin: 0 }}>
                  {t(ch.question)}
                </p>
              </a>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function LabsIndex() {
  const t = useT();
  return (
    <div className="wrap">
      <header className="chap-head">
        <h1>{t(l('六个实验室', 'Six labs'))}</h1>
        <p className="q">{t(l('章节共用这六个实验室。每个面板都有可操作的模型、文字结论、模型假设、重置和可分享的配置链接；动画只是回放已算好的结果，播放速度不会改变结果。', 'The chapters share these six labs. Every panel has an operable model, a written conclusion, its assumptions, a reset and a shareable configuration link; animation only replays a computed result, so playback speed never changes it.'))}</p>
      </header>
      <div className="grid g2">
        {LAB_ORDER.map((id) => (
          <div className="card" key={id}>
            <h3>
              <a href={`#/labs/${id}`} data-testid={`lab-card-${id}`}>
                {t(LABS[id].title)}
              </a>
            </h3>
            <p className="small muted">{t(LABS[id].blurb)}</p>
            <ul className="small" style={{ marginBottom: 0 }}>
              {panelsOf(id).map((p) => (
                <li key={p.id}>
                  <a href={`#${panelPath(p)}`}>{t(p.title)}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

export function LabPage({ lab, slug }: { lab: LabId; slug?: string }) {
  const t = useT();
  const panels = panelsOf(lab);
  const cur = panels.find((p) => p.slug === slug) ?? panels[0];
  return (
    <div className="wrap">
      <header className="chap-head">
        <a href="#/labs" className="small">
          ← {t(l('全部实验室', 'All labs'))}
        </a>
        <h1>{t(LABS[lab].title)}</h1>
        <p className="q">{t(LABS[lab].blurb)}</p>
        <nav className="seg" aria-label={t(l('面板', 'Panels'))}>
          {panels.map((p) => (
            <a key={p.id} className="btn btn-link" href={`#${panelPath(p)}`} aria-current={p.id === cur?.id ? 'page' : undefined} style={p.id === cur?.id ? { background: 'var(--ink)', color: '#fff' } : undefined} data-testid={`tab-${p.id}`}>
              {t(p.title)}
            </a>
          ))}
        </nav>
      </header>
      {cur && (
        <>
          <p className="muted">{t(cur.blurb)}</p>
          <Panel key={cur.id} id={cur.id} />
          <p className="small muted">
            {t(l('讲解这个面板的章节：', 'Chapters that explain this panel: '))}
            {CHAPTERS.filter((ch) => ch.panels.some((p) => p.id === cur.id)).map((ch) => (
              <a key={ch.id} href={`#/learn/${ch.id}`} style={{ marginRight: 10 }}>
                {String(ch.n).padStart(2, '0')} {t(ch.title)}
              </a>
            ))}
          </p>
        </>
      )}
    </div>
  );
}

export function InterviewPage() {
  const t = useT();
  return (
    <div className="wrap narrow">
      <header className="chap-head">
        <h1>Interview Mode</h1>
        <p className="q">{t(l('英文问题、中文讲解、英文参考回答、追问和常见错误。参考回答示范如何说明条件与取舍，不是要背的模板。', 'English questions, Chinese explanation, an English reference answer, follow-ups and common mistakes. The answers show how to state conditions and trade-offs; they are not scripts to memorise.'))}</p>
      </header>
      <h2>{t(l('十个贯穿性问题', 'Ten cross-cutting questions'))}</h2>
      {CORE_INTERVIEW.map((it, i) => (
        <div key={i} data-testid={`iv-core-${i}`}>
          <InterviewCard it={it} />
        </div>
      ))}
      <h2>{t(l('各章问题', 'Questions by chapter'))}</h2>
      {CHAPTERS.map((ch) => (
        <section key={ch.id}>
          <h3>
            <a href={`#/learn/${ch.id}`}>
              {String(ch.n).padStart(2, '0')} {t(ch.title)}
            </a>
          </h3>
          {ch.interview.map((it, i) => (
            <InterviewCard key={i} it={it} />
          ))}
        </section>
      ))}
      <h2>{t(l('从数据工程迁移：对照表', 'Transfer from data engineering'))}</h2>
      <DataTable head={[t(l('已有数据工程概念', 'Data engineering concept')), t(l('AI Infra 中的相关问题', 'Related question in AI infrastructure')), t(l('需要注意的差异', 'The difference to keep in mind'))]} rows={BRIDGE.map((b) => [<strong>{t(b.de)}</strong>, t(b.ai), t(b.limit)])} />
    </div>
  );
}

export function GlossaryPage({ initial }: { initial: string }) {
  const t = useT();
  const [q, setQ] = useState(initial.slice(0, 40));
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? TERMS.filter((x) => x.term.toLowerCase().includes(s) || x.zh.includes(s) || x.def.en.toLowerCase().includes(s) || x.def.zh.includes(s)) : TERMS;
  }, [q]);
  return (
    <div className="wrap narrow">
      <header className="chap-head">
        <h1>{t(l('术语', 'Glossary'))}</h1>
        <label htmlFor="gq" className="sr-only">
          {t(l('搜索术语', 'Search terms'))}
        </label>
        <input id="gq" className="search" type="search" value={q} placeholder={t(l('搜索术语，例如 shard、mask、ReduceScatter', 'Search, e.g. shard, mask, ReduceScatter'))} onChange={(e) => { const v = e.target.value.slice(0, 40); setQ(v); replaceQuery('/glossary', v ? { q: v } : {}); }} data-testid="glossary-search" />
        <p className="small muted" aria-live="polite" data-testid="glossary-count">
          {t(l('{n} 个术语', '{n} terms'), { n: hits.length })}
        </p>
      </header>
      <dl>
        {hits.map((x) => (
          <div className="card" key={x.term} style={{ marginBottom: 10 }} data-testid="term">
            <dt>
              <strong lang="en">{x.term}</strong> <span className="muted">· {x.zh}</span>
            </dt>
            <dd style={{ margin: '6px 0 0' }}>
              <Rich s={x.def} />
              <div className="small muted" style={{ marginTop: 4 }}>
                <a href={`#/learn/${x.chapter}`}>{t(l('讲解章节', 'Explained in'))} {x.chapter.replace('c', '')}</a>
                {x.notSameAs && x.notSameAs.length > 0 && <> · {t(l('不要混同于：', 'Not the same as: '))}{x.notSameAs.join(', ')}</>}
              </div>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function CheatSheet() {
  const t = useT();
  const b = batchMath({ dp: 8, tp: 4, pp: 2, microBatch: 2, accumulation: 8, seqLen: 2048 });
  const P = 7e9;
  const rows: [string, string, string][] = [
    ['DDP', '16P', bytes(16 * P)],
    ['ZeRO-1, D = 8', '4P + 12P/D', bytes(4 * P + (12 * P) / 8)],
    ['ZeRO-2, D = 8', '2P + 14P/D', bytes(2 * P + (14 * P) / 8)],
    ['ZeRO-3, D = 8', '16P/D', bytes((16 * P) / 8)],
  ];
  return (
    <div className="wrap narrow" data-testid="cheatsheet">
      <header className="chap-head">
        <h1>Cheat Sheet</h1>
        <p className="q">{t(l('可打印的一页速查。每条公式都带着它的适用条件。', 'One printable page. Every formula carries the conditions under which it holds.'))}</p>
        <Btn onClick={() => window.print()} testId="print">
          {t(l('打印', 'Print'))}
        </Btn>
      </header>
      <h2>{t(l('Batch 口径（dense，CP = 1）', 'Batch accounting (dense, CP = 1)'))}</h2>
      <Tex block>{'\\text{world\\_size} = DP \\times TP \\times PP'}</Tex>
      <Tex block>{'\\text{global batch (sequences)} = \\text{micro-batch per DP replica} \\times \\text{accumulation} \\times DP'}</Tex>
      <p>{t(l('TP、PP 不增加独立样本数。例：DP 8、TP 4、PP 2、micro-batch 2、accumulation 8、长度 2048 → world size {w}，global batch {g} 条 sequence，{s} 个 token slot。有效 loss token 需按 labels 与 mask 求和，通常更少。', 'TP and PP add no independent samples. Example: DP 8, TP 4, PP 2, micro-batch 2, accumulation 8, length 2048 → world size {w}, global batch {g} sequences, {s} token slots. Loss tokens must be summed from labels and masks and are usually fewer.'), { w: b.worldSize, g: b.globalBatchSequences, s: num(b.tokenSlotsPerOptimizerStep, 0) })}</p>
      <h2>{t(l('持久模型状态（教学假设）', 'Persistent model state (teaching assumption)'))}</h2>
      <p>{t(l('假设：bf16 权重 2 B + bf16 梯度 2 B + fp32 master 权重 4 B + Adam 两个动量 8 B = 16 B / 参数。不是所有 optimizer / FSDP 配置的通则。P = 7×10⁹，D 为状态分片组大小。', 'Assumption: bf16 weights 2 B + bf16 gradients 2 B + fp32 master weights 4 B + two Adam moments 8 B = 16 B per parameter. Not a rule for every optimizer or FSDP configuration. P = 7×10⁹, D is the sharding group size.'))}</p>
      <DataTable head={[t(l('模式', 'Mode')), t(l('每设备', 'Per device')), 'P = 7B']} rows={rows} />
      <p className="small muted">{t(l('未包含 activations、all-gather 临时参数、通信 workspace、allocator reserve 和不均衡分片。权重文件（2 B/参数）只有 {w}。', 'Excludes activations, temporary all-gathered parameters, communication workspace, allocator reserve and uneven shards. The weight file (2 B per parameter) is only {w}.'), { w: bytes(2 * P) })}</p>
      <h2>Collectives</h2>
      <ul>
        <li><Rich s={l('**AllReduce**：每个 rank N 个值 → 每个 rank 得到相同的 N 个归约值。', '**AllReduce**: N values per rank → every rank gets the same N reduced values.')} /></li>
        <li><Rich s={l('**AllGather**：每个 rank N 个值 → 每个 rank 得到按 rank 序排列的 k·N 个值。', '**AllGather**: N values per rank → every rank gets k·N values ordered by rank.')} /></li>
        <li><Rich s={l('**ReduceScatter**：每个 rank k·N 个值 → rank i 得到归约结果的第 i 块。SUM 下，ReduceScatter 后接 AllGather 等于 AllReduce。', '**ReduceScatter**: k·N values per rank → rank i gets block i of the reduced result. For SUM, ReduceScatter followed by AllGather equals AllReduce.')} /></li>
        <li><Rich s={l('求和还是平均、之后是否再归一化、loss 的 reduction 方式，共同决定梯度缩放。各 rank 有效 token 数不同时，rank 平均 loss 的简单平均 ≠ 全局按 token 加权的 loss。', 'Sum or mean, any later normalisation and the loss reduction together decide gradient scale. With different valid-token counts per rank, the plain average of rank-mean losses ≠ the global token-weighted loss.')} /></li>
      </ul>
      <Tex block>{'t_{\\text{ring}} \\approx 2(D-1)\\,\\alpha + \\frac{2(D-1)}{D}\\cdot\\frac{S}{\\beta}'}</Tex>
      <p className="small muted">{t(l('α 每轮延迟（s），S 每 rank 完整消息字节数，β 有效带宽（bytes/s）。仅适用于均衡、无争用的 ring；不是所有通信库 collective 的性能预测。', 'α per-round latency (s), S full message bytes per rank, β effective bandwidth (bytes/s). Holds for a balanced, uncontended ring only; it is not a performance prediction for every collective of a communication library.'))}</p>
      <h2>Pipeline parallelism</h2>
      <Tex block>{'\\text{utilization} = \\frac{m}{m+p-1}, \\qquad \\text{bubble fraction} = \\frac{p-1}{m+p-1}'}</Tex>
      <p className="small muted">{t(l('p 个 stage、m 个 micro-batch；仅适用于各 stage 时长相同、无通信开销的 GPipe 式 fill / drain 调度。写成“bubble 相对理想时间”时是 (p−1)/m，是同一个量的另一种分母。不能套到其他调度上。', 'p stages, m micro-batches; holds only for a GPipe-style fill / drain schedule with equal stage times and no communication cost. Written as "bubble relative to ideal time" it is (p−1)/m — the same quantity with another denominator. Do not apply it to other schedules.'))}</p>
      <h2>{t(l('容量与效率', 'Capacity and efficiency'))}</h2>
      <Tex block>{'F \\approx 6\\,P\\,T \\qquad \\text{MFU} = \\frac{\\text{model FLOPs per token} \\times \\text{tokens/s}}{\\text{GPUs} \\times \\text{peak FLOP/s}}'}</Tex>
      <p className="small muted">{t(l('P 参数量，T 训练 token 数；dense Transformer 的粗略估计，忽略长序列 attention 等项，不适用于 MoE。MFU 不同于设备的 GPU utilization，也不能把重计算的 FLOPs 计入后仍称同一口径。', 'P parameters, T training tokens; a rough estimate for dense Transformers that ignores terms such as long-sequence attention and does not carry over to MoE. MFU differs from device GPU utilisation, and FLOPs spent on recomputation must not be counted under the same definition.'))}</p>
      <h2>{t(l('最容易混淆的六组概念', 'Six pairs that are easy to confuse'))}</h2>
      <ul>
        <li><Rich s={l('**文件格式 / 表格式 / 存储服务**：Parquet / Iceberg / 对象存储是三层，不是三选一。', '**File format / table format / storage service**: Parquet / Iceberg / object storage are three layers, not alternatives.')} /></li>
        <li><Rich s={l('**数据 shard / 模型参数 shard**：前者是文件或样本的分组，后者是模型状态在设备间的分片。', '**Data shard / model-parameter shard**: one groups files or samples, the other splits model state across devices.')} /></li>
        <li><Rich s={l('**EOS / attention 隔离**：EOS 只是一个 token；隔离文档需要 mask。', '**EOS / attention isolation**: EOS is only a token; isolating documents takes a mask.')} /></li>
        <li><Rich s={l('**loss mask / attention mask**：一个决定哪些位置计入 loss，一个决定谁能看到谁。', '**Loss mask / attention mask**: one decides which positions count in the loss, the other who can see whom.')} /></li>
        <li><Rich s={l('**activation checkpointing / training checkpoint**：一个用重计算换显存，一个持久化训练状态。', '**Activation checkpointing / training checkpoint**: one recomputes to save memory, the other makes training state durable.')} /></li>
        <li><Rich s={l('**Sequence Parallelism / Context Parallelism**：前者与 TP 配合处理部分激活，后者在整个模型上切分长序列。', '**Sequence parallelism / context parallelism**: the first works with TP on some activations, the second splits long sequences across the whole model.')} /></li>
      </ul>
    </div>
  );
}

export function AboutPage() {
  const t = useT();
  const [cleared, setCleared] = useState(false);
  return (
    <div className="wrap narrow">
      <header className="chap-head">
        <h1>{t(l('模型、来源与数据', 'Models, sources and data'))}</h1>
      </header>
      <h2>{t(l('这个网站是什么', 'What this site is'))}</h2>
      <p>{t(l('一个用于学习和复习 AI 训练基础设施的交互网站，作者 Xiaotao Feng。贯穿案例 Atlas-7B Training Run 是为本站虚构的教学案例：语料是合成的，硬件是虚构的 Teaching GPU，所有性能数字都是教学模型的预测或合成事件，不是任何真实硬件的 benchmark，也不代表任何组织的内部系统。', 'An interactive site for learning and reviewing AI training infrastructure, by Xiaotao Feng. The running case, the Atlas-7B Training Run, is fictional and made for this site: the corpus is synthetic, the hardware is a fictional Teaching GPU, and every performance number is a teaching-model prediction or a synthetic event — not a benchmark of real hardware and not a description of any organisation\'s internal systems.'))}</p>
      <p>{t(l('浏览器里不运行真实的大模型训练。模拟是确定性的：相同配置和 seed 得到相同结果；动画只回放已经算好的事件。', 'No real large-model training runs in the browser. The simulations are deterministic: the same configuration and seed give the same result, and animation only replays events that were already computed.'))}</p>
      <h2>{t(l('来源登记', 'Source register'))}</h2>
      <p className="muted">{t(l('以下页面在所列日期被实际打开并阅读。“支持”是在页面上找到的表述；“未找到”是查找过但页面没有的内容，本站不把它们归于该来源。不同框架的术语和计算约定不同，不能无条件拼在一起。', 'The pages below were actually opened and read on the dates shown. "Supports" lists statements found on the page; "Not found" lists what was looked for and was not there, which this site does not attribute to the source. Frameworks differ in terminology and conventions and cannot be combined unconditionally.'))}</p>
      {SOURCES.map((s) => (
        <details className="qa" key={s.id} data-testid="source">
          <summary>{s.title}</summary>
          <p className="small">
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              {s.url}
            </a>
            <br />
            {t(l('版本', 'Version'))}: {s.version} · {t(l('核对日期', 'Checked'))}: {s.checkedAt}
          </p>
          <p className="small muted" style={{ marginBottom: 2 }}>{t(l('支持', 'Supports'))}</p>
          <ul>
            {s.supports.map((x, i) => (
              <li key={i}>{t(x)}</li>
            ))}
          </ul>
          {s.notFound && (
            <>
              <p className="small muted" style={{ marginBottom: 2 }}>{t(l('未找到', 'Not found'))}</p>
              <ul>
                {s.notFound.map((x, i) => (
                  <li key={i}>{t(x)}</li>
                ))}
              </ul>
            </>
          )}
        </details>
      ))}
      <h2>{t(l('本机数据', 'Data on this device'))}</h2>
      <p>{t(l('语言、学习进度、稍后复习、故障场景笔记和实验配置保存在浏览器的 localStorage 中，不会上传。没有账号、统计或在线助手。', 'Language, progress, review list, incident notes and lab configurations are kept in the browser\'s localStorage and are never uploaded. There are no accounts, analytics or online assistants.'))}</p>
      <Btn onClick={() => { clearAll(); setCleared(true); }} testId="clear-data">
        {t(l('清除本站保存的所有数据', 'Clear everything this site stored'))}
      </Btn>
      {cleared && <Callout tone="good">{t(l('已清除。', 'Cleared.'))}</Callout>}
      <p className="small muted" style={{ marginTop: 18 }}>
        {t(l('{c} 章 · {i} 个故障场景 · {s} 个已核对来源', '{c} chapters · {i} incidents · {s} checked sources'), { c: CHAPTERS.length, i: INCIDENTS.length, s: SOURCES.length })}
      </p>
    </div>
  );
}
