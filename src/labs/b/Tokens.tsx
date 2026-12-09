import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { fill, l, num, useT } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { defaultRun } from '@/engine/run';
import { attentionMask, encode, IGNORE, pack, pieceOf, TOKENIZER_VERSION, VOCAB_SIZE, type Token } from '@/engine/tokens';
import { Callout, DataTable, NumField, Rich, Select, Stat, Stats } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';

/** Kept documents of the default run offered in the picker: English prose, Chinese, Python, SQL, math, Chinese math, Spanish. */
const DOC_IDS = ['doc_001', 'doc_013', 'doc_021', 'doc_024', 'doc_033', 'doc_035', 'doc_015'] as const;
const MAX_TEXT = 200;
const DEFAULT_TEXT = 'Zürich ☃ 你好, tokenizer v2!';
/** Characters the teaching tokenizer uses as display markers for space, newline and indentation; they are not accepted as input. */
const RESERVED = /[▁⏎⇥]/g;

const SCHEMA = {
  source: enumF([...DOC_IDS, 'custom'] as const, 'doc_001'),
  seqLen: numF(8, 32, 12, true),
  start: numF(0, MAX_TEXT * 4, 0, true),
};

const c = {
  title: l('从文本到训练目标：token、labels 与 mask', 'From text to training targets: tokens, labels and masks'),
  intro: l('选一篇通过筛选的文档或自己输入一段文字。先看它被切成哪些 token，再看一个定长窗口里模型真正拿到的五个张量。', 'Pick a kept document or type some text. First see which tokens it becomes, then the five tensors the model actually receives for one fixed-length window.'),
  source: l('文本来源', 'Text source'),
  custom: l('自由输入（实时 tokenize）', 'Free text (tokenized live)'),
  text: l('自由文本（最多 {n} 个字符）', 'Free text (at most {n} characters)'),
  textHint: l('不属于词表的片段会退回到逐字节 token。▁ ⏎ ⇥ 是本 tokenizer 的显示标记，输入时会被去掉。自由文本不写入分享链接。', 'Pieces outside the vocabulary fall back to one token per byte. ▁ ⏎ ⇥ are display markers of this tokenizer and are removed from input. Free text is not written into the share link.'),
  seqLen: l('训练窗口长度（slots）', 'Training window length (slots)'),
  start: l('窗口起点（文档内 token 序号）', 'Window start (token index in the document)'),
  sChars: l('字符（code points）', 'Characters (code points)'),
  sBytes: l('UTF-8 字节', 'UTF-8 bytes'),
  sWords: l('空白分隔的词', 'Whitespace-separated words'),
  sTokens: l('Tokens', 'Tokens'),
  sFallback: l('其中 byte-fallback', 'of which byte-fallback'),
  sRatio: l('字节 / token', 'Bytes per token'),
  version: l('这些 id 只属于本站的教学 tokenizer `{v}`（词表 {n} 项），与任何真实模型的词表无关。tokenizer 是数据集 release 的版本化依赖：release `{r}` 记录了它；换一个词表，同一段文本会得到不同的 id、不同的长度和不同的 packing 结果。', 'These ids belong only to this site\'s teaching tokenizer `{v}` ({n} vocabulary entries) and say nothing about any real model\'s vocabulary. The tokenizer is a versioned dependency of a dataset release: release `{r}` records it; with another vocabulary the same text gets different ids, a different length and a different packing.'),
  hSource: l('源文本（选中 token 的 span 被标出）', 'Source text (the selected token\'s span is marked)'),
  hStrip: l('Token 序列（下边框 = 落在训练窗口内；点击 token 查看）', 'Token sequence (bottom border = inside the training window; click a token)'),
  hTable: l('完整 token 表：序号、piece、id、字符 span', 'Full token table: index, piece, id, character span'),
  hTrain: l('训练视图：窗口内逐位对齐的五个张量', 'Training view: the five tensors of the window, aligned by position'),
  hMask: l('Causal attention mask：第 i 行第 j 列亮 = 位置 i 可以看到位置 j', 'Causal attention mask: row i, column j lit = position i may attend to position j'),
  hControls: l('每个张量控制什么', 'What each tensor controls'),
  colIdx: l('序号', 'index'),
  colByte: l('byte-fallback', 'byte-fallback'),
  yes: l('是', 'yes'),
  no: l('否', 'no'),
  rSlot: l('slot', 'slot'),
  rPiece: l('输入 piece', 'input piece'),
  rLabelPiece: l('label piece', 'label piece'),
  rLossMask: l('loss mask', 'loss mask'),
  rAttn: l('可见位置数', 'visible positions'),
  ignore: l('IGNORE', 'IGNORE'),
  tensor: l('张量', 'Tensor'),
  controls: l('控制什么', 'Controls'),
  here: l('本窗口', 'In this window'),
  cInput: l('模型在每个位置读到哪个 token（查 embedding 表的下标）。', 'Which token the model reads at each position (the row looked up in the embedding table).'),
  cLabels: l('每个位置应当预测的答案：下一个位置的 input id。它只进入 loss，不进入模型输入。', 'The answer each position should predict: the next position\'s input id. It enters the loss only, never the model input.'),
  cAttn: l('位置 i 计算表示时可以读取哪些位置 j。causal 表示只能看 j ≤ i；padding 既不看别人也不被看。', 'Which positions j position i may read when computing its representation. Causal means only j ≤ i; padding neither attends nor is attended to.'),
  cLoss: l('哪些位置的预测计入 loss。这里由 labels 是否为 {ig} 表达。它不改变模型看到什么。', 'Which positions\' predictions count in the loss. Expressed here by labels being {ig} or not. It does not change what the model sees.'),
  cPos: l('告诉模型每个 token 在序列中的位置；attention 本身不含顺序信息。', 'Tells the model where each token sits in the sequence; attention by itself carries no order.'),
  vInput: l('{n} 个真实 token，{e} 个 EOS，{p} 个 padding', '{n} real tokens, {e} EOS, {p} padding'),
  vLabels: l('{ok} / {t} 个有效 label 等于右移一位的 input id', '{ok} of {t} valid labels equal the input id one position to the right'),
  vAttn: l('{n} 个可见 (i, j) 对，下三角', '{n} visible (i, j) pairs, lower triangle'),
  vLoss: l('{t} 个位置计入 loss，{i} 个被忽略', '{t} positions count, {i} are ignored'),
  vPos: l('0 … {n}', '0 … {n}'),
  none: l('点击任一 token 或训练视图中的一列', 'Click any token or a column of the training view'),
  iTok: l('文档内 token 序号', 'Token index in document'),
  iSpan: l('字符 span [start, end)', 'Character span [start, end)'),
  iText: l('对应源文本', 'Source text covered'),
  iByte: l('byte-fallback token', 'Byte-fallback token'),
  iByteNote: l('是：这个片段不在词表中，按 UTF-8 逐字节编码；同一片段的各字节共用一个 span', 'yes: the piece is not in the vocabulary and is encoded byte by byte; bytes of one piece share its span'),
  iSlot: l('窗口 slot', 'Window slot'),
  iKind: l('slot 类型', 'Slot kind'),
  iOutside: l('不在当前窗口内', 'outside the current window'),
  iSees: l('可见位置', 'Attends to'),
  iWhyIgnore: l('label 为何是 IGNORE', 'Why the label is IGNORE'),
  whyPad: l('这是 padding：没有内容可学', 'this is padding: nothing to learn'),
  whyNextPad: l('下一个 slot 是 padding：没有答案', 'the next slot is padding: no answer exists'),
  whyEnd: l('窗口到此结束：下一个 token 不在这条 sequence 里', 'the window ends here: the next token is not in this sequence'),
  empty: l('没有可 tokenize 的内容。', 'Nothing to tokenize.'),
  r1: l('这段文本是 **{chars} 个字符 = {bytes} 个 UTF-8 字节 = {words} 个空白分隔的词 = {tokens} 个 token**（其中 {fb} 个是 byte-fallback）。四种计数互不相等，训练预算和 sequence length 只按 token 计。', 'This text is **{chars} characters = {bytes} UTF-8 bytes = {words} whitespace-separated words = {tokens} tokens** ({fb} of them byte-fallback). The four counts differ, and training budgets and sequence length are counted in tokens only.'),
  r2: l('窗口有 {L} 个 slot：{t} 个位置有 label，全部满足 `labels[i] = input_ids[i+1]`；{ig} 个位置是 {IG}（{why}）。所以这条 sequence 贡献的是 {t} 个 loss target，不是 {L} 个。', 'The window has {L} slots: {t} positions have a label, and all of them satisfy `labels[i] = input_ids[i+1]`; {ig} positions are {IG} ({why}). So this sequence contributes {t} loss targets, not {L}.'),
  whyTrunc: l('窗口在文档中途截断，最后一个 slot 没有下一个 token', 'the window cuts the document mid-way, so the last slot has no next token'),
  whyEos: l('文档在窗口内结束：EOS 之后没有答案，padding 不参与', 'the document ends inside the window: nothing follows EOS, and padding takes no part'),
  whyFull: l('文档恰好在窗口末尾结束，最后一个 slot 没有下一个 token', 'the document ends exactly at the window\'s end, so the last slot has no next token'),
  a1: l('教学 tokenizer 是基于规则的：按空白、字母串（每 5 个字母切一段）、单个数字、单个 CJK 字符和单个符号切分，词表来自教学语料；它不是 BPE，也不代表任何真实 tokenizer 的切分方式。', 'The teaching tokenizer is rule-based: it splits on whitespace, letter runs (cut every 5 letters), single digits, single CJK characters and single symbols, with a vocabulary built from the teaching corpus. It is not BPE and does not represent how any real tokenizer splits text.'),
  a2: l('训练视图把从窗口起点开始的 token 放进一条 sequence（policy = pad，超长截断）。文档在窗口内结束时追加一个 EOS；被截断的窗口不加 EOS。', 'The training view places the tokens from the window start into one sequence (policy = pad, over-long input truncated). An EOS is appended when the document ends inside the window; a truncated window gets none.'),
  a3: l('loss mask 用 labels 中的 {ig} 表达，这是常见的交叉熵约定；也有系统使用独立的 0/1 张量，含义相同。', 'The loss mask is expressed by {ig} in labels, a common cross-entropy convention; some systems use a separate 0/1 tensor with the same meaning.'),
  a4: l('文档文本是清洗与归一化之后的版本；自由文本不经过归一化，直接 tokenize。「字符」按 Unicode code point 计，span 是字符串下标。', 'Document text is the cleaned and normalized version; free text is tokenized as typed, without normalization. "Characters" are Unicode code points; spans are string offsets.'),
};

const isByte = (id: number) => pieceOf(id).startsWith('<0x');
const cellBtn: CSSProperties = { background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', fontFamily: 'var(--mono)', whiteSpace: 'pre' };
const mono: CSSProperties = { fontFamily: 'var(--mono)', fontSize: '0.82rem', whiteSpace: 'pre' };
const selCol: CSSProperties = { background: 'rgba(255,255,255,0.14)' };

export default function Tokens() {
  const t = useT();
  const lab = useLabConfig('b.tokens', '/labs/b/tokens', SCHEMA);
  const { cfg, set } = lab;
  const [custom, setCustom] = useState(DEFAULT_TEXT);
  const [selTok, setSelTok] = useState<number | null>(null);
  const [selSlot, setSelSlot] = useState<number | null>(null);
  const clear = () => {
    setSelTok(null);
    setSelSlot(null);
  };

  const run = defaultRun();
  const docs = useMemo(() => DOC_IDS.flatMap((id) => run.curation.kept.filter((r) => r.doc.doc_id === id)), [run]);
  const rec = cfg.source === 'custom' ? null : (docs.find((r) => r.doc.doc_id === cfg.source) ?? null);
  const text = rec ? rec.text : custom;
  const docId = rec ? rec.doc.doc_id : 'free_text';
  const tokens: Token[] = useMemo(() => encode(text), [text]);

  const start = Math.min(cfg.start, Math.max(0, tokens.length - 1));
  const packed = useMemo(
    () => pack([{ occurrence_id: 'occ_view', doc_id: docId, ids: tokens.slice(start).map((x) => x.id) }], { seqLen: cfg.seqLen, policy: 'pad', overflow: 'truncate', dropLast: false, maskBoundaryTarget: false }),
    [tokens, start, cfg.seqLen, docId],
  );
  const seq = packed.sequences[0];
  const mask = useMemo(() => attentionMask(seq, 'pad'), [seq]);
  const L = cfg.seqLen;

  const chars = [...text].length;
  const nBytes = new TextEncoder().encode(text).length;
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
  const fb = tokens.filter((x) => isByte(x.id)).length;
  const targets = packed.stats.lossTargets;
  const shifted = seq.labels.filter((lab2, i) => lab2 !== IGNORE && lab2 === seq.input_ids[i + 1]).length;
  const nEos = packed.stats.eosInserted;
  const nPad = packed.stats.padSlots;
  const visible = mask.reduce((s, row) => s + row.filter(Boolean).length, 0);
  const why = packed.stats.truncatedTokens > 0 ? c.whyTrunc : nPad > 0 ? c.whyEos : c.whyFull;

  const pickTok = (i: number) => {
    setSelTok(i);
    const s = i - start;
    setSelSlot(s >= 0 && s < L && seq.slots[s].kind === 'tok' ? s : null);
  };
  const pickSlot = (s: number) => {
    setSelSlot(s);
    setSelTok(seq.slots[s].kind === 'tok' ? start + s : null);
  };
  const tok = selTok !== null ? tokens[selTok] : undefined;
  const slot = selSlot !== null ? seq.slots[selSlot] : undefined;
  const ignoreWhy = (s: number) => (seq.slots[s].kind === 'pad' ? c.whyPad : s + 1 >= L ? c.whyEnd : c.whyNextPad);

  const row = (label: string, cell: (i: number) => string, code = true) => (
    <tr>
      <th scope="row">{code ? <code>{label}</code> : label}</th>
      {seq.slots.map((_, i) => (
        <td key={i} style={{ ...mono, ...(selSlot === i ? selCol : {}) }}>
          {cell(i)}
        </td>
      ))}
    </tr>
  );

  return (
    <LabFrame
      id="b.tokens"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, { zh: fill(c.a3.zh, { ig: IGNORE }), en: fill(c.a3.en, { ig: IGNORE }) }, c.a4]}
      config={lab}
      onReset={() => {
        clear();
        setCustom(DEFAULT_TEXT);
      }}
      controls={
        <>
          <Select
            label={t(c.source)}
            value={cfg.source}
            onChange={(v) => {
              set({ source: v, start: 0 });
              clear();
            }}
            testId="tk-source"
            options={[...docs.map((r) => ({ value: r.doc.doc_id as (typeof DOC_IDS)[number], label: `${r.doc.doc_id} · ${r.doc.domain} · ${r.doc.language}` })), { value: 'custom' as const, label: t(c.custom) }]}
          />
          {cfg.source === 'custom' && (
            <div className="field">
              <label htmlFor="tk-text">{t(c.text, { n: MAX_TEXT })}</label>
              <textarea
                id="tk-text"
                data-testid="tk-text"
                rows={4}
                maxLength={MAX_TEXT}
                value={custom}
                style={{ width: '100%', padding: '6px 8px', fontFamily: 'var(--mono)', fontSize: '0.84rem' }}
                onChange={(e) => {
                  setCustom(e.target.value.replace(RESERVED, '').slice(0, MAX_TEXT));
                  clear();
                }}
              />
              <p className="hint">{t(c.textHint)}</p>
            </div>
          )}
          <NumField
            label={t(c.seqLen)}
            value={cfg.seqLen}
            min={8}
            max={32}
            onChange={(v) => {
              set({ seqLen: v });
              clear();
            }}
            testId="tk-seqlen"
          />
          <NumField
            label={t(c.start)}
            value={start}
            min={0}
            max={Math.max(0, tokens.length - 1)}
            onChange={(v) => {
              set({ start: v });
              clear();
            }}
            testId="tk-start"
          />
        </>
      }
      inspector={
        tok || slot ? (
          <KV
            rows={[
              ...(tok && selTok !== null
                ? ([
                    [t(c.iTok), String(selTok)],
                    ['id', String(tok.id)],
                    ['piece', <code key="p">{tok.piece}</code>],
                    [t(c.iSpan), `[${tok.start}, ${tok.end})`],
                    [t(c.iText), <code key="s">{JSON.stringify(text.slice(tok.start, tok.end))}</code>],
                    [t(c.iByte), isByte(tok.id) ? t(c.iByteNote) : t(c.no)],
                  ] as [string, ReactNode][])
                : []),
              ...(slot && selSlot !== null
                ? ([
                    [t(c.iSlot), String(selSlot)],
                    [t(c.iKind), slot.kind],
                    ['input_id', `${seq.input_ids[selSlot]} ${pieceOf(seq.input_ids[selSlot])}`],
                    ['label', seq.labels[selSlot] === IGNORE ? `${IGNORE} (${t(c.ignore)})` : `${seq.labels[selSlot]} ${pieceOf(seq.labels[selSlot])}`],
                    ...(seq.labels[selSlot] === IGNORE ? ([[t(c.iWhyIgnore), t(ignoreWhy(selSlot))]] as [string, ReactNode][]) : []),
                    ['position_id', String(seq.position_ids[selSlot])],
                    [t(c.iSees), slot.kind === 'pad' ? '0' : `0 … ${selSlot} (${mask[selSlot].filter(Boolean).length})`],
                  ] as [string, ReactNode][])
                : ([[t(c.iSlot), t(c.iOutside)]] as [string, ReactNode][])),
            ]}
          />
        ) : (
          <p className="muted">{t(c.none)}</p>
        )
      }
      result={
        <>
          <p>
            <Rich s={c.r1} vars={{ chars, bytes: nBytes, words, tokens: tokens.length, fb }} />
          </p>
          <p>
            <Rich s={c.r2} vars={{ L, t: targets, ig: L - targets, IG: String(IGNORE), why: t(why) }} />
          </p>
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sChars)} value={chars} testId="tk-chars" />
        <Stat label={t(c.sBytes)} value={nBytes} testId="tk-bytes" />
        <Stat label={t(c.sWords)} value={words} testId="tk-words" />
        <Stat label={t(c.sTokens)} value={tokens.length} note={`${t(c.sFallback)}: ${fb}`} tone={fb > 0 ? 'warn' : undefined} testId="tk-tokens" />
        <Stat label={t(c.sRatio)} value={tokens.length ? num(nBytes / tokens.length, 2) : '–'} />
      </Stats>
      <Callout testId="tk-version">
        <Rich s={c.version} vars={{ v: TOKENIZER_VERSION, n: VOCAB_SIZE, r: run.curation.manifest.release_id }} />
      </Callout>

      <h4>{t(c.hSource)}</h4>
      <p data-testid="tk-text-view" style={{ fontFamily: 'var(--mono)', fontSize: '0.86rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: '#0f141b', padding: '8px 10px', borderRadius: 6 }}>
        {tok ? (
          <>
            {text.slice(0, tok.start)}
            <mark style={{ background: '#f0a04b', color: '#111', borderRadius: 2, outline: '1px solid #fff' }}>{text.slice(tok.start, tok.end)}</mark>
            {text.slice(tok.end)}
          </>
        ) : (
          text || t(c.empty)
        )}
      </p>

      <h4>{t(c.hStrip)}</h4>
      <div className="tokstrip" data-testid="tk-strip">
        {tokens.map((x, i) => {
          const inWin = i >= start && i < start + L;
          return (
            <button key={i} type="button" className={`tok${inWin ? ' doc d0' : ''}${selTok === i ? ' sel' : ''}`} style={isByte(x.id) ? { borderStyle: 'dashed' } : undefined} onClick={() => pickTok(i)} aria-pressed={selTok === i} aria-label={`token ${i}: ${x.piece}, id ${x.id}`} data-testid={`tk-tok-${i}`}>
              {x.piece}
            </button>
          );
        })}
      </div>
      <details>
        <summary>{t(c.hTable)}</summary>
        <DataTable compact head={[t(c.colIdx), 'piece', 'id', t(c.iSpan), t(c.iText), t(c.colByte)]} rows={tokens.map((x, i) => [i, <code key="p">{x.piece}</code>, x.id, `[${x.start}, ${x.end})`, <code key="s">{JSON.stringify(text.slice(x.start, x.end))}</code>, isByte(x.id) ? t(c.yes) : t(c.no)])} />
      </details>

      <h4>{t(c.hTrain)}</h4>
      <div className="table-wrap">
        <table className="compact" data-testid="tk-train">
          <thead>
            <tr>
              <th scope="col">{t(c.rSlot)}</th>
              {seq.slots.map((_, i) => (
                <th key={i} scope="col" style={selSlot === i ? selCol : undefined}>
                  <button type="button" style={cellBtn} onClick={() => pickSlot(i)} aria-pressed={selSlot === i} aria-label={`slot ${i}`} data-testid={`tk-slot-${i}`}>
                    {i}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {row(t(c.rPiece), (i) => pieceOf(seq.input_ids[i]), false)}
            {row('input_ids', (i) => String(seq.input_ids[i]))}
            {row('labels', (i) => String(seq.labels[i]).replace('-', '−'))}
            {row(t(c.rLabelPiece), (i) => (seq.labels[i] === IGNORE ? '·' : pieceOf(seq.labels[i])), false)}
            {row(t(c.rLossMask), (i) => (seq.labels[i] === IGNORE ? '0' : '1'), false)}
            {row('position_ids', (i) => String(seq.position_ids[i]))}
            {row(t(c.rAttn), (i) => String(mask[i].filter(Boolean).length), false)}
          </tbody>
        </table>
      </div>

      <h4>{t(c.hMask)}</h4>
      <div className="maskgrid" style={{ gridTemplateColumns: `repeat(${L}, 10px)` }} role="img" aria-label={`${t(c.hMask)}. ${t(c.vAttn, { n: visible })}`} data-testid="tk-mask">
        {mask.flatMap((r, i) => r.map((on, j) => <span key={`${i}-${j}`} className={`${on ? 'on' : seq.slots[i].kind === 'pad' || seq.slots[j].kind === 'pad' ? 'pad' : ''}${selSlot === i ? ' hl' : ''}`} />))}
      </div>

      <DataTable
        compact
        caption={t(c.hControls)}
        head={[t(c.tensor), t(c.controls), t(c.here)]}
        rows={[
          [<code key="k">input_ids</code>, t(c.cInput), t(c.vInput, { n: packed.stats.placedTokens, e: nEos, p: nPad })],
          [<code key="k">labels</code>, t(c.cLabels), <span key="v" data-testid="tk-shift">{t(c.vLabels, { ok: shifted, t: targets })}</span>],
          [<code key="k">attention mask</code>, t(c.cAttn), t(c.vAttn, { n: visible })],
          [<code key="k">loss mask</code>, t(c.cLoss, { ig: String(IGNORE) }), <span key="v" data-testid="tk-targets">{t(c.vLoss, { t: targets, i: L - targets })}</span>],
          [<code key="k">position_ids</code>, t(c.cPos), t(c.vPos, { n: L - 1 })],
        ]}
      />
    </LabFrame>
  );
}
