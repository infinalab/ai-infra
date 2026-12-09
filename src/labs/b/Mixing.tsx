import { useMemo, useState, type CSSProperties } from 'react';
import { fill, l, num, pct, useT } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig } from '@/app/labconfig';
import type { Domain } from '@/fixtures/corpus';
import { mix, type MixDoc, type MixResult } from '@/engine/mix';
import { defaultRun } from '@/engine/run';
import { Callout, DataTable, NumField, Rich, Segmented, Stat, Stats, Toggle } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';
import { ui } from '@/content/common';

const SCHEMA = {
  wWeb: numF(0, 10, 5, true),
  wCode: numF(0, 10, 3, true),
  wMath: numF(0, 10, 2, true),
  unit: enumF(['document', 'token'] as const, 'token'),
  budget: numF(200, 6000, 2200, true),
  allowRepeat: boolF(true),
  seed: numF(1, 999, 11, true),
};

const DOMS: Domain[] = ['web', 'code', 'math'];
/** Domain colours reuse the document palette of the token strip; every bar part also carries its name as text. */
const DOM_COLOR: Record<Domain, string> = { web: '#5b9bff', code: '#f0a04b', math: '#3ecfa5' };

const c = {
  title: l('Mixing：比例按什么单位算', 'Mixing: in which unit is the ratio defined'),
  intro: l('同一组 mixture weights，分别解释成「文档数的比例」和「token 数的比例」。对比两种抽样实际消费了多少文档、多少 token，以及为凑够预算重复了谁。', 'The same mixture weights, read once as a ratio of documents and once as a ratio of tokens. Compare how many documents and tokens each way actually consumes, and who gets repeated to fill the budget.'),
  wWeb: l('权重 Web', 'Weight: Web'),
  wCode: l('权重 Code', 'Weight: Code'),
  wMath: l('权重 Math', 'Weight: Math'),
  unit: l('下方明细所用的抽样单位', 'Sampling unit used for the details below'),
  uDoc: l('按文档抽样', 'Sample by document'),
  uTok: l('按 token 预算抽样', 'Sample by token budget'),
  budget: l('Token 预算（source tokens）', 'Token budget (source tokens)'),
  repeat: l('允许重复（耗尽后开始新一遍）', 'Allow repeats (start another pass when exhausted)'),
  sDraws: l('抽取次数（occurrences）', 'Draws (occurrences)'),
  sTokens: l('已抽 token / 预算', 'Tokens drawn / budget'),
  sRepeats: l('重复曝光', 'Repeat exposures'),
  sUnique: l('不同文档', 'Distinct documents'),
  sExhausted: l('耗尽的领域', 'Exhausted domains'),
  noneExh: l('无', 'none'),
  hCompare: l('对照：目标比例与两种抽样的实际比例', 'Comparison: target share and the realised share of both sampling units'),
  target: l('目标比例', 'Target share'),
  byDocs: l('按文档数', 'by documents'),
  byToks: l('按 token 数', 'by tokens'),
  domain: l('领域', 'Domain'),
  rowTarget: l('目标（归一化权重）', 'Target (normalized weights)'),
  active: l('（当前明细）', '(shown below)'),
  hDomains: l('各领域：可用量与消费量（{u}）', 'Per domain: available and consumed ({u})'),
  availDocs: l('可用文档', 'Docs available'),
  availToks: l('可用 token', 'Tokens available'),
  draws: l('抽取次数', 'Draws'),
  toks: l('消费 token', 'Tokens consumed'),
  uniq: l('不同文档', 'Distinct docs'),
  reps: l('重复曝光', 'Repeat exposures'),
  passes: l('遍数', 'Passes'),
  exhausted: l('已耗尽', 'Exhausted'),
  yes: l('是', 'yes'),
  no: l('否', 'no'),
  hOcc: l('Occurrence 表（{n} 行；点击 doc_id 高亮它的全部出现）', 'Occurrence table ({n} rows; click a doc_id to highlight all of its occurrences)'),
  pass: l('pass', 'pass'),
  exposure: l('第几次曝光', 'Exposure #'),
  first: l('首次', 'first'),
  repeatMark: l('↺ 重复', '↺ repeat'),
  selMark: l('▶ 已选', '▶ selected'),
  none: l('点击 occurrence 表中的任一 doc_id', 'Click any doc_id in the occurrence table'),
  iOcc: l('出现次数', 'Occurrences'),
  iIds: l('occurrence_id（pass）', 'occurrence_id (pass)'),
  iTokens: l('每次 token 数', 'Tokens per occurrence'),
  iVerdictMany: l('同一 doc_id 出现 {n} 次，每次有不同的 occurrence_id 和 pass 编号：这是配置要求的 oversampling，可以审计。错误重复是另一回事：同一个 occurrence_id 被消费两次（例如 DP 分片出错），那不会多出一个新的 occurrence_id。', 'The same doc_id appears {n} times, each with its own occurrence_id and pass number: this is oversampling requested by the configuration, and it is auditable. An erroneous duplicate is something else: one occurrence_id consumed twice (for example a data-parallel sharding bug), which creates no new occurrence_id.'),
  iVerdictOne: l('这篇文档只出现一次。', 'This document appears once.'),
  zero: l('所有权重为 0，或预算小于第一篇文档：没有抽出任何 occurrence。', 'All weights are 0, or the budget is smaller than the first document: no occurrence was drawn.'),
  r1: l('目标 Web / Code / Math = {tw} / {tc} / {tm}。**按 token 抽样**：token 占比 {kw} / {kc} / {km}（与目标最大相差 {kdev} 个百分点），但文档占比变成 {kdw} / {kdc} / {kdm}。**按文档抽样**：文档占比 {dw} / {dc} / {dm}，token 占比却是 {dtw} / {dtc} / {dtm}（最大相差 {ddev} 个百分点）。', 'Target Web / Code / Math = {tw} / {tc} / {tm}. **Sampling by token**: token shares {kw} / {kc} / {km} (at most {kdev} percentage points from target), but document shares become {kdw} / {kdc} / {kdm}. **Sampling by document**: document shares {dw} / {dc} / {dm}, yet token shares are {dtw} / {dtc} / {dtm} (at most {ddev} points off).'),
  r2: l('原因是文档长度不同：{long} 平均 {longAvg} token / 文档，{short} 平均 {shortAvg}。按文档计数时，长文档领域在 token 上被放大；模型的梯度按 token（loss target）累积，所以「30% code」到底指哪一种必须写明。', 'The cause is document length: {long} averages {longAvg} tokens per document, {short} averages {shortAvg}. Counting documents inflates the long-document domain in tokens; gradients accumulate per token (loss target), so "30% code" must say which of the two it means.'),
  r3rep: l('当前明细（{u}）：{draws} 次抽取共 {tok} token，预算 {budget}（剩余 {left} 不够放下一篇）。语料只有 {corpus} token，所以其中 {reps} 次是重复曝光（遍数 Web {pw}、Code {pc}、Math {pm}）；每次重复都有独立的 occurrence_id。', 'Details shown ({u}): {draws} draws totalling {tok} tokens against a budget of {budget} (the remaining {left} cannot hold the next document). The corpus has only {corpus} tokens, so {reps} of the draws are repeat exposures (passes: Web {pw}, Code {pc}, Math {pm}); every repeat has its own occurrence_id.'),
  r3norep: l('当前明细（{u}）：不允许重复时共抽取 {draws} 次、{tok} token，预算 {budget}。耗尽的领域：{exh}。耗尽的领域停止供给后，其余领域继续，实际 token 占比 {sw} / {sc} / {sm} 向语料的自然构成漂移，而不再由权重决定。', 'Details shown ({u}): without repeats there are {draws} draws and {tok} tokens against a budget of {budget}. Exhausted domains: {exh}. Once a domain stops supplying, the others continue, and the realised token shares {sw} / {sc} / {sm} drift toward the corpus\'s natural composition instead of following the weights.'),
  a1: l('抽样模型：每个领域按 seed 洗牌；下一篇文档总是来自「相对目标比例缺口最大」的领域，缺口按所选单位（文档数或 token 数）计算。这是确定性的教学调度，不是真实系统中常见的按概率抽样；真实实现的比例只在期望意义上成立。', 'Sampling model: each domain is shuffled by the seed; the next document always comes from the domain furthest below its target share, measured in the chosen unit (documents or tokens). This is a deterministic teaching schedule, not the probabilistic sampling common in real systems, where shares hold only in expectation.'),
  a2: l('预算按 source token 计（不含 EOS 与 padding）；会超出预算的那次抽取不执行，所以实际 token 数略低于预算。', 'The budget counts source tokens (no EOS, no padding); the draw that would exceed it is not made, so tokens drawn fall slightly short of the budget.'),
  a3: l('文档是 Atlas 教学语料中通过筛选的 {n} 篇，token 数来自教学 tokenizer。领域 Web / Code / Math 是虚构分类。', 'Documents are the {n} kept documents of the Atlas teaching corpus, with token counts from the teaching tokenizer. The Web / Code / Math domains are a fictional classification.'),
  a4: l('本面板只比较文档与 token 两种单位。按 sequence 设比例时，结果还取决于 packing 把多少文档装进一条 sequence，见 Packing 面板。哪种 mixture 对模型质量更好，本模型不作判断。', 'This panel compares only the document and token units. With per-sequence ratios the result also depends on how many documents packing fits into a sequence; see the Packing panel. Which mixture gives a better model is not something this model judges.'),
};

const DOM_NAME: Record<Domain, string> = { web: 'Web', code: 'Code', math: 'Math' };
const linkBtn: CSSProperties = { background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', fontFamily: 'var(--mono)', textDecoration: 'underline' };

function ShareBar({ shares, label }: { shares: Record<Domain, number>; label: string }) {
  return (
    <div role="img" aria-label={`${label}: ${DOMS.map((d) => `${DOM_NAME[d]} ${pct(shares[d])}`).join(', ')}`} style={{ display: 'flex', height: 20, minWidth: 160, borderRadius: 4, overflow: 'hidden', background: '#0f141b' }}>
      {DOMS.filter((d) => shares[d] > 0).map((d) => (
        <span key={d} title={`${DOM_NAME[d]} ${pct(shares[d])}`} style={{ width: `${shares[d] * 100}%`, background: DOM_COLOR[d], color: '#10151c', fontSize: '0.7rem', fontWeight: 700, lineHeight: '20px', textAlign: 'center', overflow: 'hidden', whiteSpace: 'nowrap', borderRight: '1px solid #10151c' }}>
          {DOM_NAME[d][0]}
        </span>
      ))}
    </div>
  );
}

const sharesOf = (r: MixResult, key: 'targetShare' | 'docShare' | 'tokenShare'): Record<Domain, number> => ({ web: r.byDomain.web[key], code: r.byDomain.code[key], math: r.byDomain.math[key] });
const maxDev = (r: MixResult, key: 'docShare' | 'tokenShare') => Math.max(...DOMS.map((d) => Math.abs(r.byDomain[d][key] - r.byDomain[d].targetShare)));

export default function Mixing() {
  const t = useT();
  const lab = useLabConfig('b.mixing', '/labs/b/mixing', SCHEMA);
  const { cfg, set } = lab;
  const [selDoc, setSelDoc] = useState<string | null>(null);

  const docs: MixDoc[] = useMemo(() => [...defaultRun().tokenized.values()].map((d) => ({ doc_id: d.doc_id, domain: d.domain, tokens: d.tokens.length })), []);
  const both = useMemo(() => {
    const base = { weights: { web: cfg.wWeb, code: cfg.wCode, math: cfg.wMath }, budgetTokens: cfg.budget, allowRepeat: cfg.allowRepeat, seed: cfg.seed };
    return { document: mix(docs, { ...base, unit: 'document' }), token: mix(docs, { ...base, unit: 'token' }) };
  }, [docs, cfg.wWeb, cfg.wCode, cfg.wMath, cfg.budget, cfg.allowRepeat, cfg.seed]);
  const r = both[cfg.unit];
  const unitName = (u: 'document' | 'token') => t(u === 'document' ? c.uDoc : c.uTok);

  const corpusTokens = docs.reduce((s, d) => s + d.tokens, 0);
  const repeats = DOMS.reduce((s, d) => s + r.byDomain[d].repeats, 0);
  const unique = DOMS.reduce((s, d) => s + r.byDomain[d].uniqueDocs, 0);
  const exhausted = DOMS.filter((d) => r.byDomain[d].exhausted);
  const avg = (d: Domain) => (r.byDomain[d].availableDocs ? r.byDomain[d].availableTokens / r.byDomain[d].availableDocs : 0);
  const byLen = DOMS.filter((d) => r.byDomain[d].availableDocs > 0).sort((a, b) => avg(b) - avg(a));
  const exposure = useMemo(() => {
    const seen = new Map<string, number>();
    return r.occurrences.map((o) => {
      const k = (seen.get(o.doc_id) ?? 0) + 1;
      seen.set(o.doc_id, k);
      return k;
    });
  }, [r]);
  const selOcc = selDoc ? r.occurrences.filter((o) => o.doc_id === selDoc) : [];
  const p = (x: number) => pct(x);
  const k = both.token.byDomain;
  const dd = both.document.byDomain;

  const cmpRow = (label: string, shares: Record<Domain, number>, testId?: string) => [<span key="l" style={{ display: 'inline-block', minWidth: 132 }}>{label}</span>, <ShareBar key="b" shares={shares} label={label} />, ...DOMS.map((d) => <span key={d} data-testid={testId ? `${testId}-${d}` : undefined}>{p(shares[d])}</span>)];

  return (
    <LabFrame
      id="b.mixing"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, { zh: fill(c.a3.zh, { n: docs.length }), en: fill(c.a3.en, { n: docs.length }) }, c.a4]}
      config={lab}
      onReset={() => setSelDoc(null)}
      controls={
        <>
          <NumField label={t(c.wWeb)} value={cfg.wWeb} min={0} max={10} onChange={(v) => set({ wWeb: v })} testId="mx-wweb" />
          <NumField label={t(c.wCode)} value={cfg.wCode} min={0} max={10} onChange={(v) => set({ wCode: v })} testId="mx-wcode" />
          <NumField label={t(c.wMath)} value={cfg.wMath} min={0} max={10} onChange={(v) => set({ wMath: v })} testId="mx-wmath" />
          <Segmented label={t(c.unit)} value={cfg.unit} onChange={(v) => set({ unit: v })} testId="mx-unit" options={[{ value: 'document', label: t(c.uDoc) }, { value: 'token', label: t(c.uTok) }]} />
          <NumField label={t(c.budget)} value={cfg.budget} min={200} max={6000} step={100} onChange={(v) => set({ budget: v })} unit="tokens" testId="mx-budget" />
          <Toggle label={t(c.repeat)} checked={cfg.allowRepeat} onChange={(v) => set({ allowRepeat: v })} testId="mx-repeat" />
          <NumField label={t(ui.seed)} value={cfg.seed} min={1} max={999} onChange={(v) => set({ seed: v })} testId="mx-seed" />
        </>
      }
      inspector={
        selDoc && selOcc.length > 0 ? (
          <>
            <KV
              rows={[
                ['doc_id', selDoc],
                [t(c.domain), DOM_NAME[selOcc[0].domain]],
                [t(c.iTokens), String(selOcc[0].tokens)],
                [t(c.iOcc), <span key="n" data-testid="mx-sel-count">{selOcc.length}</span>],
                [t(c.iIds), <span key="i" style={{ fontFamily: 'var(--mono)', fontSize: '0.8rem' }}>{selOcc.map((o) => `${o.occurrence_id} (${o.pass})`).join(', ')}</span>],
              ]}
            />
            <p style={{ fontSize: '0.86rem' }}>{selOcc.length > 1 ? t(c.iVerdictMany, { n: selOcc.length }) : t(c.iVerdictOne)}</p>
          </>
        ) : (
          <p className="muted">{t(c.none)}</p>
        )
      }
      result={
        r.totalDraws === 0 ? (
          <p>{t(c.zero)}</p>
        ) : (
          <>
            <p>
              <Rich
                s={c.r1}
                vars={{
                  tw: p(k.web.targetShare), tc: p(k.code.targetShare), tm: p(k.math.targetShare),
                  kw: p(k.web.tokenShare), kc: p(k.code.tokenShare), km: p(k.math.tokenShare), kdev: num(maxDev(both.token, 'tokenShare') * 100, 1),
                  kdw: p(k.web.docShare), kdc: p(k.code.docShare), kdm: p(k.math.docShare),
                  dw: p(dd.web.docShare), dc: p(dd.code.docShare), dm: p(dd.math.docShare),
                  dtw: p(dd.web.tokenShare), dtc: p(dd.code.tokenShare), dtm: p(dd.math.tokenShare), ddev: num(maxDev(both.document, 'tokenShare') * 100, 1),
                }}
              />
            </p>
            {byLen.length > 1 && (
              <p>
                <Rich s={c.r2} vars={{ long: DOM_NAME[byLen[0]], longAvg: num(avg(byLen[0]), 1), short: DOM_NAME[byLen[byLen.length - 1]], shortAvg: num(avg(byLen[byLen.length - 1]), 1) }} />
              </p>
            )}
            <p>
              {cfg.allowRepeat ? (
                <Rich s={c.r3rep} vars={{ u: unitName(cfg.unit), draws: r.totalDraws, tok: num(r.totalTokens, 0), budget: num(cfg.budget, 0), left: cfg.budget - r.totalTokens, corpus: corpusTokens, reps: repeats, pw: r.byDomain.web.passes, pc: r.byDomain.code.passes, pm: r.byDomain.math.passes }} />
              ) : (
                <Rich s={c.r3norep} vars={{ u: unitName(cfg.unit), draws: r.totalDraws, tok: num(r.totalTokens, 0), budget: num(cfg.budget, 0), exh: exhausted.length ? exhausted.map((d) => DOM_NAME[d]).join(', ') : t(c.noneExh), sw: p(r.byDomain.web.tokenShare), sc: p(r.byDomain.code.tokenShare), sm: p(r.byDomain.math.tokenShare) }} />
              )}
            </p>
          </>
        )
      }
    >
      <Stats>
        <Stat label={t(c.sDraws)} value={r.totalDraws} testId="mx-draws" />
        <Stat label={t(c.sTokens)} value={`${num(r.totalTokens, 0)} / ${num(cfg.budget, 0)}`} testId="mx-tokens" />
        <Stat label={t(c.sUnique)} value={`${unique} / ${docs.length}`} testId="mx-unique" />
        <Stat label={t(c.sRepeats)} value={repeats} tone={repeats > 0 ? 'info' : undefined} testId="mx-repeats" />
        <Stat label={t(c.sExhausted)} value={exhausted.length ? exhausted.map((d) => DOM_NAME[d]).join(', ') : t(c.noneExh)} tone={exhausted.length ? 'warn' : undefined} testId="mx-exhausted" />
      </Stats>
      {r.totalDraws === 0 && <Callout tone="warn">{t(c.zero)}</Callout>}

      <div data-testid="mx-compare">
        <DataTable
          compact
          caption={t(c.hCompare)}
          head={['', 'W · C · M', ...DOMS.map((d) => DOM_NAME[d])]}
          rows={[
            cmpRow(t(c.rowTarget), sharesOf(r, 'targetShare'), 'mx-target'),
            ...(['document', 'token'] as const).flatMap((u) => [
              cmpRow(`${unitName(u)} → ${t(c.byDocs)}${u === cfg.unit ? ` ${t(c.active)}` : ''}`, sharesOf(both[u], 'docShare'), `mx-${u}-docshare`),
              cmpRow(`${unitName(u)} → ${t(c.byToks)}${u === cfg.unit ? ` ${t(c.active)}` : ''}`, sharesOf(both[u], 'tokenShare'), `mx-${u}-tokshare`),
            ]),
          ]}
        />
      </div>

      <div data-testid="mx-domains">
        <DataTable
          compact
          caption={t(c.hDomains, { u: unitName(cfg.unit) })}
          head={[t(c.domain), t(c.availDocs), t(c.availToks), t(c.draws), t(c.toks), t(c.uniq), t(c.reps), t(c.passes), t(c.exhausted)]}
          rows={DOMS.map((d) => {
            const m = r.byDomain[d];
            return [DOM_NAME[d], m.availableDocs, m.availableTokens, m.draws, m.tokens, m.uniqueDocs, m.repeats, m.passes, m.exhausted ? t(c.yes) : t(c.no)];
          })}
        />
      </div>

      <h4>{t(c.hOcc, { n: r.occurrences.length })}</h4>
      <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
        <table className="compact" data-testid="mx-occ">
          <thead>
            <tr>
              {['occurrence_id', 'doc_id', t(c.domain), t(c.pass), 'tokens', t(c.exposure), ''].map((h, i) => (
                <th key={i} scope="col" style={{ position: 'sticky', top: 0, background: '#161c25' }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.occurrences.map((o, i) => {
              const on = o.doc_id === selDoc;
              return (
                <tr key={o.occurrence_id} style={on ? { background: 'rgba(255,255,255,0.13)' } : undefined} data-selected={on || undefined} data-testid={`mx-row-${o.occurrence_id}`}>
                  <td style={{ fontFamily: 'var(--mono)' }}>{o.occurrence_id}</td>
                  <td>
                    <button type="button" style={linkBtn} onClick={() => setSelDoc(on ? null : o.doc_id)} aria-pressed={on} data-testid={`mx-doc-${o.doc_id}`}>
                      {o.doc_id}
                    </button>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span aria-hidden="true" style={{ display: 'inline-block', width: 9, height: 9, background: DOM_COLOR[o.domain], marginRight: 5 }} />
                    {DOM_NAME[o.domain]}
                  </td>
                  <td>{o.pass}</td>
                  <td>{o.tokens}</td>
                  <td>{exposure[i] === 1 ? t(c.first) : `${exposure[i]} · ${t(c.repeatMark)}`}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{on ? t(c.selMark) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </LabFrame>
  );
}
