import { useMemo } from 'react';
import { l, num, pct, useT } from '@/app/i18n';
import { numF, useLabConfig } from '@/app/labconfig';
import { curate, DEFAULT_CURATION, estimateJaccard, jaccard, lshCandidateProbability, makeHashFns, minhash, shingles } from '@/engine/corpus';
import { Btn, Callout, DataTable, NumField, Rich, Select, Stat, Stats } from '@/ui/basic';
import { LineChart } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';
import { ui } from '@/content/common';

const SCHEMA = {
  a: numF(1, 40, 1, true),
  b: numF(1, 40, 3, true),
  k: numF(1, 5, DEFAULT_CURATION.shingleK, true),
  bands: numF(1, 32, DEFAULT_CURATION.bands, true),
  rows: numF(1, 6, DEFAULT_CURATION.rows, true),
  threshold: numF(0.3, 1, DEFAULT_CURATION.nearThreshold),
  seed: numF(1, 999, DEFAULT_CURATION.seed, true),
  /** Selected hash function (0-based index into the signature). */
  fn: numF(0, 191, 0, true),
};

const PRESETS: { a: number; b: number; label: ReturnType<typeof l> }[] = [
  { a: 1, b: 3, label: l('001 / 003 多一个词', '001 / 003 one word added') },
  { a: 10, b: 11, label: l('010 / 011 模板', '010 / 011 template') },
  { a: 10, b: 12, label: l('010 / 012 模板', '010 / 012 template') },
  { a: 21, b: 22, label: l('021 / 022 代码改名', '021 / 022 renamed variable') },
  { a: 31, b: 32, label: l('031 / 032 数学', '031 / 032 math') },
  { a: 4, b: 5, label: l('004 / 005 完全相同', '004 / 005 identical') },
  { a: 1, b: 13, label: l('001 / 013 跨语言', '001 / 013 cross-language') },
];

const c = {
  title: l('Shingle、Jaccard、MinHash 与 LSH：手算一对文档', 'Shingles, Jaccard, MinHash and LSH: one pair by hand'),
  intro: l('选两篇文档。先用集合直接算出**精确 Jaccard**；再看 MinHash 如何用 n 个最小哈希值去**估计**它，以及 LSH banding 怎样只把“可能相似”的文档对送去验证。', 'Pick two documents. First compute the **exact Jaccard** straight from the sets; then see how MinHash **estimates** it from n minimum hashes, and how LSH banding sends only "probably similar" pairs to verification.'),
  docA: l('文档 A', 'Document A'),
  docB: l('文档 B', 'Document B'),
  k: l('Shingle 大小 k（词）', 'Shingle size k (words)'),
  bands: l('Bands b', 'Bands b'),
  rows: l('每个 band 的 rows r', 'Rows per band r'),
  nHint: l('签名长度 n = b × r = {n}', 'Signature length n = b × r = {n}'),
  thr: l('Near-dup 阈值', 'Near-dup threshold'),
  presets: l('示例文档对', 'Example pairs'),
  step1: l('1 · 精确 Jaccard：数集合', '1 · Exact Jaccard: count the sets'),
  onlyA: l('只在 A 中（{n}）', 'Only in A ({n})'),
  both: l('两边都有 A ∩ B（{n}）', 'In both, A ∩ B ({n})'),
  onlyB: l('只在 B 中（{n}）', 'Only in B ({n})'),
  empty: l('（空）', '(none)'),
  sA: l('|A|', '|A|'),
  sB: l('|B|', '|B|'),
  sI: l('|A ∩ B|', '|A ∩ B|'),
  sU: l('|A ∪ B| = |A| + |B| − |A ∩ B|', '|A ∪ B| = |A| + |B| − |A ∩ B|'),
  sJ: l('精确 Jaccard', 'Exact Jaccard'),
  sEst: l('MinHash 估计', 'MinHash estimate'),
  sEstNote: l('{m} / {n} 个位置相等', '{m} of {n} positions equal'),
  sErr: l('估计 − 精确', 'Estimate − exact'),
  sErrNote: l('标准误 √(J(1−J)/n) = {se}', 'standard error √(J(1−J)/n) = {se}'),
  sP: l('P(成为候选)', 'P(candidate)'),
  sPNote: l('1 − (1 − s^r)^b，s = 精确 J', '1 − (1 − s^r)^b at s = exact J'),
  sCand: l('这一对是候选吗', 'Is this pair a candidate'),
  yes: l('是（{n} 个 band 相同）', 'yes ({n} bands agree)'),
  no: l('否（没有 band 完全相同）', 'no (no band agrees fully)'),
  step2: l('2 · MinHash 签名与 LSH bands（点击任一数值查看该哈希函数）', '2 · MinHash signature and LSH bands (click any value to inspect that hash function)'),
  hBand: l('Band', 'Band'),
  hSigA: l('A 的签名', 'Signature of A'),
  hSigB: l('B 的签名', 'Signature of B'),
  hEq: l('相等的 rows', 'Rows equal'),
  hBucket: l('同一个 bucket？', 'Same bucket?'),
  bucketYes: l('▲ 是 → 候选', '▲ yes → candidate'),
  bucketNo: l('否', 'no'),
  step3: l('3 · S 曲线：相似度为 s 的文档对被 LSH 提名的概率', '3 · The S-curve: probability that LSH proposes a pair of similarity s'),
  curve: l('P(候选) = 1 − (1 − s^{r})^{b}', 'P(candidate) = 1 − (1 − s^{r})^{b}'),
  pairMark: l('当前文档对（精确 J = {j}）', 'Current pair (exact J = {j})'),
  thrMark: l('竖线 = near-dup 阈值 {t}；该处 P = {p}', 'Vertical line = near-dup threshold {t}; P there = {p}'),
  xl: l('Jaccard 相似度 s', 'Jaccard similarity s'),
  yl: l('P(候选)', 'P(candidate)'),
  curveAria: l('LSH 候选概率随 Jaccard 相似度变化的 S 曲线', 'S-curve of LSH candidate probability against Jaccard similarity'),
  step4: l('4 · 在整个 fixture 上：谁被提名，谁被漏掉', '4 · On the whole fixture: who was proposed, who was missed'),
  corpusNote: l('near-dedup 阶段有 {live} 篇文档，全部两两比较需要 {all} 次；LSH 提名了 {cand} 对，只对它们做精确 Jaccard 验证。', '{live} documents reach the near-dedup stage, so all pairs would take {all} comparisons; LSH proposed {cand} pairs and only those are verified with exact Jaccard.'),
  hPair: l('文档对', 'Pair'),
  hExact: l('精确 J', 'Exact J'),
  hEst: l('MinHash 估计', 'MinHash estimate'),
  hP: l('P(候选)', 'P(candidate)'),
  hCand: l('LSH 候选', 'LSH candidate'),
  hVerdict: l('结论', 'Verdict'),
  vFound: l('■ 真 near-dup，已找到', '■ true near-dup, found'),
  vMissed: l('✕ 真 near-dup，被漏掉', '✕ true near-dup, MISSED'),
  vRejected: l('● 候选，精确验证后排除', '● candidate, rejected by the exact check'),
  noPairs: l('没有候选，也没有超过阈值的文档对。', 'No candidates and no pair above the threshold.'),
  iFn: l('哈希函数', 'Hash function'),
  iForm: l('h(x) = (a·x + b) mod p', 'h(x) = (a·x + b) mod p'),
  iArgA: l('A 中取到最小值的 shingle', 'Shingle of A that attains the minimum'),
  iArgB: l('B 中取到最小值的 shingle', 'Shingle of B that attains the minimum'),
  iEq: l('两个最小值相等？', 'Do the two minima agree?'),
  iEqYes: l('是：并集里哈希最小的 shingle 同时属于 A 和 B', 'yes: the smallest-hash shingle of the union lies in both A and B'),
  iEqNo: l('否：并集里哈希最小的 shingle 只属于一边', 'no: the smallest-hash shingle of the union lies in only one side'),
  iWhy: l('对一个随机哈希函数，并集中每个 shingle 成为最小者的机会均等，所以“相等”的概率正是 |A∩B| / |A∪B| = J。n 个函数的相等比例就是 J 的估计。', 'For a random hash function every shingle of the union is equally likely to be the smallest, so the chance of agreement is exactly |A∩B| / |A∪B| = J. The share of agreeing functions among n is the estimate of J.'),
  rExact: l('`{a}` 与 `{b}`：|A| = {na}，|B| = {nb}，交集 {i}，并集 {u}，所以精确 Jaccard = {i} / {u} = **{j}**。', '`{a}` and `{b}`: |A| = {na}, |B| = {nb}, intersection {i}, union {u}, so the exact Jaccard = {i} / {u} = **{j}**.'),
  rEst: l('MinHash 用 n = {n} 个哈希函数，{m} 个位置相等，估计值 = {m} / {n} = **{e}**，与精确值相差 {d}（单次估计的标准误约 {se}）。估计值不是精确值：换一个 seed 它就会变，而精确值不变。', 'MinHash with n = {n} hash functions agrees on {m} positions, so the estimate = {m} / {n} = **{e}**, off by {d} from the exact value (standard error of one estimate ≈ {se}). The estimate is not the exact value: another seed changes it, while the exact value stays.'),
  rLsh: l('LSH（{b} bands × {r} rows）对 J = {j} 的文档对有 {p} 的概率提名；这一对本次{cand}。在整个 fixture 上，LSH 提名 {nc} 对（全部两两是 {all} 对），找到了 {found} 对真 near-dup，漏掉 {missed} 对，另有 {rej} 对候选被精确验证排除。', 'LSH ({b} bands × {r} rows) proposes a pair of J = {j} with probability {p}; this pair {cand} this time. Across the fixture LSH proposed {nc} pairs (all pairs would be {all}), found {found} true near-duplicates, missed {missed}, and {rej} further candidates were rejected by the exact check.'),
  rCandYes: l('被提名了', 'was proposed'),
  rCandNo: l('没有被提名', 'was not proposed'),
  rMissed: l('被漏掉的：{list}。rows 越多、bands 越少，S 曲线越靠右，漏掉的越多、要验证的越少。', 'Missed: {list}. More rows and fewer bands push the S-curve to the right: more misses, fewer pairs to verify.'),
  semTitle: l('概念拓展：semantic dedup（本站未实现）', 'Concept card: semantic dedup (not implemented here)'),
  sem: l('`doc_001` 与 `doc_013` 讲的是同一件事（一段英文、一段中文），但它们没有任何共同 shingle：精确 Jaccard = {j}。exact dedup 与 MinHash 都看不见这种重复。Semantic dedup 的思路是把文档映射成 embedding，再对向量聚类；它依赖具体的 embedding 模型和相似度阈值，本面板不运行任何 embedding 模型，也不对其效果作出断言。', '`doc_001` and `doc_013` say the same thing (one in English, one in Chinese) yet share no shingle at all: exact Jaccard = {j}. Neither exact dedup nor MinHash can see this kind of duplicate. Semantic dedup maps documents to embeddings and clusters the vectors; it depends on the embedding model and the similarity threshold chosen. This panel runs no embedding model and makes no claim about what one would find.'),
  a1: l('Shingle 是规范化文本上的词级 k-gram（标点各算一个单元、CJK 按单字），集合语义：同一个 shingle 出现多次只算一次。', 'Shingles are word k-grams over normalised text (each punctuation mark is a unit, CJK is split per character) with set semantics: a repeated shingle counts once.'),
  a2: l('MinHash 用 n 个 (a·x + b) mod p 形式的哈希函数作用在 shingle 的 32 位 FNV-1a 值上，由 seed 生成。这是教学实现，不是任何库的实现。', 'MinHash applies n hash functions of the form (a·x + b) mod p to the 32-bit FNV-1a value of each shingle, generated from the seed. This is a teaching implementation, not that of any library.'),
  a3: l('S 曲线公式假设各哈希函数独立；它给的是概率，单次运行的结果（是否成为候选）是确定的、由 seed 决定。', 'The S-curve formula assumes independent hash functions; it gives a probability, while a single run (candidate or not) is deterministic given the seed.'),
  a4: l('第 4 步的统计只包含到达 near-dedup 阶段的文档（exact dup 等已在更早的阶段移除），使用默认的质量过滤配置。', 'Step 4 only covers documents that reach the near-dedup stage (exact duplicates and others were removed earlier) under the default quality-filter configuration.'),
};

const idOf = (n: number) => `doc_${String(n).padStart(3, '0')}`;
const hex = (v: number) => (Number.isFinite(v) ? v.toString(16).padStart(8, '0') : '∞');

function ShingleList({ title, items, mark }: { title: string; items: string[]; mark: string }) {
  const t = useT();
  return (
    <>
      <p className="hint" style={{ margin: '6px 0 4px' }}>
        {title}
      </p>
      <div className="tokstrip">
        {items.length === 0 ? (
          <span className="muted">{t(c.empty)}</span>
        ) : (
          items.map((s) => (
            <span key={s} className="tok">
              {mark} {s}
            </span>
          ))
        )}
      </div>
    </>
  );
}

export default function Dedup() {
  const t = useT();
  const lab = useLabConfig('a.dedup', '/labs/a/dedup', SCHEMA);
  const { cfg, set } = lab;
  const base = useMemo(() => curate(), []);
  const text = (n: number) => base.records.find((x) => x.doc.doc_id === idOf(n))!.text;
  const n = cfg.bands * cfg.rows;
  const fnIdx = Math.min(cfg.fn, n - 1);

  const m = useMemo(() => {
    const A = shingles(text(cfg.a), cfg.k);
    const B = shingles(text(cfg.b), cfg.k);
    const both = [...A].filter((s) => B.has(s));
    const fns = makeHashFns(n, cfg.seed);
    const sigA = minhash(A, fns);
    const sigB = minhash(B, fns);
    const bandEq = Array.from({ length: cfg.bands }, (_, bi) => {
      let eq = 0;
      for (let ri = 0; ri < cfg.rows; ri++) if (sigA[bi * cfg.rows + ri] === sigB[bi * cfg.rows + ri]) eq++;
      return eq;
    });
    return { A, B, both, onlyA: [...A].filter((s) => !B.has(s)), onlyB: [...B].filter((s) => !A.has(s)), fns, sigA, sigB, bandEq, j: jaccard(A, B), est: estimateJaccard(sigA, sigB) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.a, cfg.b, cfg.k, cfg.seed, cfg.bands, cfg.rows, n]);

  const corpus = useMemo(() => curate({ ...DEFAULT_CURATION, shingleK: cfg.k, bands: cfg.bands, rows: cfg.rows, nearThreshold: cfg.threshold, seed: cfg.seed, nearMethod: 'minhash_lsh' }), [cfg.k, cfg.bands, cfg.rows, cfg.threshold, cfg.seed]);
  const semJ = useMemo(() => jaccard(shingles(text(1), cfg.k), shingles(text(13), cfg.k)), [cfg.k]); // eslint-disable-line react-hooks/exhaustive-deps

  const union = m.A.size + m.B.size - m.both.length;
  const matches = Math.round(m.est * n);
  const se = Math.sqrt((m.j * (1 - m.j)) / n);
  const pCand = lshCandidateProbability(m.j, cfg.bands, cfg.rows);
  const bandsAgree = m.bandEq.filter((e) => e === cfg.rows).length;
  const live = corpus.counts.find((s) => s.stage === 'near_dedup')!.in;
  const pairs = [...corpus.pairs].sort((x, y) => y.jaccard - x.jaccard);
  const found = pairs.filter((p) => p.jaccard >= cfg.threshold && p.candidate);
  const rejected = pairs.filter((p) => p.jaccard < cfg.threshold && p.candidate);
  const missed = corpus.missedPairs;

  // The shingle that attains the minimum under the selected hash function, found through the public API.
  const argmin = (set: Set<string>) => {
    let best = { s: '—', v: Infinity };
    for (const s of set) {
      const v = minhash(new Set([s]), [m.fns[fnIdx]])[0];
      if (v < best.v) best = { s, v };
    }
    return best;
  };
  const minA = argmin(m.A);
  const minB = argmin(m.B);

  const sig = (side: 'A' | 'B', bi: number) => (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
      {Array.from({ length: cfg.rows }, (_, ri) => {
        const i = bi * cfg.rows + ri;
        const eq = m.sigA[i] === m.sigB[i];
        return (
          <button key={ri} type="button" className={`tok${fnIdx === i ? ' sel' : ''}`} style={{ cursor: 'pointer', color: 'inherit', opacity: eq ? 1 : 0.6 }} aria-pressed={fnIdx === i} aria-label={`h${i} ${side} ${hex((side === 'A' ? m.sigA : m.sigB)[i])}${eq ? ' =' : ' ≠'}`} onClick={() => set({ fn: i })} data-testid={side === 'A' ? `dd-sig-${i}` : undefined}>
            {eq ? '= ' : '≠ '}
            {hex((side === 'A' ? m.sigA : m.sigB)[i])}
          </button>
        );
      })}
    </span>
  );

  const docOptions = base.records.map((x, i) => ({ value: String(i + 1), label: `${x.doc.doc_id} · ${x.doc.domain} · ${x.doc.language} · ${x.doc.role}` }));
  const vars = {
    a: idOf(cfg.a),
    b: idOf(cfg.b),
    na: m.A.size,
    nb: m.B.size,
    i: m.both.length,
    u: union,
    j: num(m.j, 2),
    n,
    m: matches,
    e: num(m.est, 2),
    d: num(m.est - m.j, 2),
    se: num(se, 2),
    r: cfg.rows,
    p: pct(pCand),
    cand: t(bandsAgree > 0 ? c.rCandYes : c.rCandNo),
    nc: corpus.comparisons,
    all: corpus.allPairsCount,
    found: found.length,
    missed: missed.length,
    rej: rejected.length,
  };

  return (
    <LabFrame
      id="a.dedup"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      controls={
        <>
          <Select label={t(c.docA)} value={String(cfg.a)} options={docOptions} onChange={(v) => set({ a: Number(v) })} testId="dd-a" />
          <Select label={t(c.docB)} value={String(cfg.b)} options={docOptions} onChange={(v) => set({ b: Number(v) })} testId="dd-b" />
          <NumField label={t(c.k)} value={cfg.k} min={1} max={5} onChange={(v) => set({ k: v })} testId="dd-k" />
          <NumField label={t(c.bands)} value={cfg.bands} min={1} max={32} onChange={(v) => set({ bands: v })} testId="dd-bands" />
          <NumField label={t(c.rows)} value={cfg.rows} min={1} max={6} onChange={(v) => set({ rows: v })} hint={t(c.nHint, { n })} testId="dd-rows" />
          <NumField label={t(c.thr)} value={cfg.threshold} min={0.3} max={1} step={0.05} onChange={(v) => set({ threshold: v })} testId="dd-threshold" />
          <NumField label={t(ui.seed)} value={cfg.seed} min={1} max={999} onChange={(v) => set({ seed: v })} testId="dd-seed" />
        </>
      }
      inspector={
        <div data-testid="dd-inspector">
          <KV
            rows={[
              [t(c.iFn), `h${fnIdx} · band ${Math.floor(fnIdx / cfg.rows)} · row ${fnIdx % cfg.rows}`],
              [t(c.iForm), `a = ${m.fns[fnIdx].a}, b = ${m.fns[fnIdx].b}, p = 4294967311`],
              [t(c.iArgA), `"${minA.s}" → ${hex(minA.v)}`],
              [t(c.iArgB), `"${minB.s}" → ${hex(minB.v)}`],
              [t(c.iEq), t(minA.v === minB.v ? c.iEqYes : c.iEqNo)],
            ]}
          />
          <p className="hint" style={{ marginTop: 8 }}>
            {t(c.iWhy)}
          </p>
        </div>
      }
      result={
        <>
          <p data-testid="dd-result">
            <Rich s={c.rExact} vars={vars} />
          </p>
          <p>
            <Rich s={c.rEst} vars={vars} />
          </p>
          <p>
            <Rich s={c.rLsh} vars={{ ...vars, b: cfg.bands }} />
            {missed.length > 0 && (
              <>
                {' '}
                <Rich s={c.rMissed} vars={{ list: missed.map((p) => `${p.a}/${p.b} (J = ${num(p.jaccard, 2)})`).join(', ') }} />
              </>
            )}
          </p>
        </>
      }
    >
      <div className="field">
        <span className="field-label">{t(c.presets)}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {PRESETS.map((p) => (
            <Btn key={`${p.a}-${p.b}`} onClick={() => set({ a: p.a, b: p.b })} pressed={cfg.a === p.a && cfg.b === p.b} testId={`dd-preset-${p.a}-${p.b}`}>
              {t(p.label)}
            </Btn>
          ))}
        </div>
      </div>

      <h4>{t(c.step1)}</h4>
      <DataTable compact head={['', 'doc_id', 'text']} rows={[['A', idOf(cfg.a), <span key="a" style={{ whiteSpace: 'pre-wrap' }}>{text(cfg.a)}</span>], ['B', idOf(cfg.b), <span key="b" style={{ whiteSpace: 'pre-wrap' }}>{text(cfg.b)}</span>]]} />
      <div data-testid="dd-shingles">
        <ShingleList title={t(c.both, { n: m.both.length })} items={m.both} mark="∩" />
        <ShingleList title={t(c.onlyA, { n: m.onlyA.length })} items={m.onlyA} mark="A" />
        <ShingleList title={t(c.onlyB, { n: m.onlyB.length })} items={m.onlyB} mark="B" />
      </div>
      <Stats>
        <Stat label={t(c.sA)} value={m.A.size} testId="dd-size-a" />
        <Stat label={t(c.sB)} value={m.B.size} testId="dd-size-b" />
        <Stat label={t(c.sI)} value={m.both.length} testId="dd-inter" />
        <Stat label={t(c.sU)} value={union} testId="dd-union" />
        <Stat label={t(c.sJ)} value={num(m.j, 3)} note={`${m.both.length} / ${union}`} tone={m.j >= cfg.threshold ? 'warn' : undefined} testId="dd-jaccard" />
        <Stat label={t(c.sEst)} value={num(m.est, 3)} note={t(c.sEstNote, { m: matches, n })} testId="dd-estimate" />
        <Stat label={t(c.sErr)} value={num(m.est - m.j, 3)} note={t(c.sErrNote, { se: num(se, 3) })} testId="dd-error" />
        <Stat label={t(c.sP)} value={pct(pCand)} note={t(c.sPNote)} testId="dd-pcand" />
        <Stat label={t(c.sCand)} value={t(bandsAgree > 0 ? c.yes : c.no, { n: bandsAgree })} tone={bandsAgree > 0 ? 'good' : undefined} testId="dd-candidate" />
      </Stats>

      <h4>{t(c.step2)}</h4>
      <div data-testid="dd-bands-table" style={{ maxHeight: 380, overflowY: 'auto' }}>
        <DataTable
          compact
          head={[t(c.hBand), t(c.hSigA), t(c.hSigB), t(c.hEq), t(c.hBucket)]}
          rows={m.bandEq.map((eq, bi) => [bi, sig('A', bi), sig('B', bi), `${eq} / ${cfg.rows}`, eq === cfg.rows ? <span key="y" className="kind k-control">{t(c.bucketYes)}</span> : t(c.bucketNo)])}
        />
      </div>

      <h4>{t(c.step3)}</h4>
      <LineChart
        testId="dd-scurve"
        ariaLabel={t(c.curveAria)}
        xLabel={t(c.xl)}
        yLabel={t(c.yl)}
        yMin={0}
        yMax={1}
        cursorX={cfg.threshold}
        series={[
          { name: t(c.curve, { r: cfg.rows, b: cfg.bands }), kind: 'data', points: Array.from({ length: 101 }, (_, i) => [i / 100, lshCandidateProbability(i / 100, cfg.bands, cfg.rows)] as [number, number]) },
          { name: t(c.pairMark, { j: num(m.j, 2) }), kind: 'compute', dash: true, points: [[m.j, 0], [m.j, pCand]] },
        ]}
      />
      <p className="hint">{t(c.thrMark, { t: num(cfg.threshold, 2), p: pct(lshCandidateProbability(cfg.threshold, cfg.bands, cfg.rows)) })}</p>

      <h4>{t(c.step4)}</h4>
      <p>{t(c.corpusNote, { live, all: corpus.allPairsCount, cand: corpus.comparisons })}</p>
      <div data-testid="dd-pairs">
        {pairs.length === 0 ? (
          <p className="muted">{t(c.noPairs)}</p>
        ) : (
          <DataTable
            compact
            head={[t(c.hPair), t(c.hExact), t(c.hEst), t(c.hP), t(c.hCand), t(c.hVerdict)]}
            rows={pairs.map((p) => {
              const [na, nb] = [Number(p.a.slice(4)), Number(p.b.slice(4))];
              const isTrue = p.jaccard >= cfg.threshold;
              return [
                <button key="b" type="button" className={`tok${cfg.a === na && cfg.b === nb ? ' sel' : ''}`} style={{ cursor: 'pointer', color: 'inherit' }} aria-pressed={cfg.a === na && cfg.b === nb} onClick={() => set({ a: na, b: nb })}>
                  {p.a.slice(4)} / {p.b.slice(4)}
                </button>,
                num(p.jaccard, 2),
                num(p.estimate, 2),
                pct(lshCandidateProbability(p.jaccard, cfg.bands, cfg.rows)),
                p.candidate ? '▲' : '–',
                <span key="v" className={`kind k-${isTrue ? (p.candidate ? 'data' : 'fault') : 'compute'}`}>{t(isTrue ? (p.candidate ? c.vFound : c.vMissed) : c.vRejected)}</span>,
              ];
            })}
          />
        )}
      </div>
      <Callout title={t(c.semTitle)} testId="dd-semantic">
        <Rich s={c.sem} vars={{ j: num(semJ, 2) }} />
      </Callout>
    </LabFrame>
  );
}
