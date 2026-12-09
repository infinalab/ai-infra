import { useMemo, useState } from 'react';
import { l, num, pct, useT } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig } from '@/app/labconfig';
import { defaultRun } from '@/engine/run';
import { attentionMask, checkConservation, IGNORE, pack, pieceOf, type PackInput } from '@/engine/tokens';
import { Callout, DataTable, NumField, Rich, Segmented, Stat, Stats, Toggle } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  seqLen: numF(16, 96, 48, true),
  policy: enumF(['pad', 'concat', 'pack_isolated'] as const, 'pad'),
  overflow: enumF(['truncate', 'split'] as const, 'split'),
  dropLast: boolF(false),
  maskBoundary: boolF(false),
  docs: numF(3, 8, 6, true),
  seq: numF(0, 40, 0, true),
};

const c = {
  title: l('Packing 与 mask：把文档装进定长 sequence', 'Packing and masks: fitting documents into fixed-length sequences'),
  intro: l('同样几篇文档，三种装法。观察 padding、有效 loss target、文档边界和 attention mask 如何一起变化。', 'The same few documents, three ways to pack them. Watch padding, loss targets, document boundaries and the attention mask change together.'),
  seqLen: l('Sequence length（slots）', 'Sequence length (slots)'),
  policy: l('Packing policy', 'Packing policy'),
  pPad: l('每文档一条 + padding', 'One doc per sequence + padding'),
  pConcat: l('跨文档连续拼接', 'Concatenate across documents'),
  pIso: l('多文档装箱，互相隔离', 'Pack several docs, isolated'),
  overflow: l('超长文档', 'Over-long document'),
  oTrunc: l('截断', 'Truncate'),
  oSplit: l('切成多段', 'Split into pieces'),
  dropLast: l('丢弃最后不满的一条（仅 concat）', 'Drop the final partial sequence (concat only)'),
  maskBoundary: l('屏蔽文档边界处的 target（仅 concat）', 'Ignore the target at document boundaries (concat only)'),
  docs: l('文档数量', 'Number of documents'),
  seqPick: l('查看第几条 sequence', 'Sequence to inspect'),
  sSeqs: l('Sequences', 'Sequences'),
  sPad: l('Padding 占比', 'Padding share'),
  sTargets: l('有效 loss targets', 'Loss targets'),
  sCross: l('跨文档 targets', 'Cross-document targets'),
  sTrunc: l('被截断的 token', 'Truncated tokens'),
  sLost: l('无 target 的 slot', 'Slots without a target'),
  strip: l('Token 拼装条（下边框颜色 = 所属文档；点击 token 查看）', 'Token strip (bottom border colour = source document; click a token)'),
  mask: l('Attention mask：第 i 行第 j 列亮 = 位置 i 可以看到位置 j', 'Attention mask: row i, column j lit = position i may attend to position j'),
  conservation: l('守恒检查', 'Conservation check'),
  ok: l('全部成立', 'all hold'),
  rowSel: l('选中位置', 'Selected position'),
  none: l('点击上方任一 token', 'Click any token above'),
  ignore: l('IGNORE（不计 loss）', 'IGNORE (no loss)'),
  resultPad: l('**Pad**：每条 sequence 只有一篇文档，mask 是一个下三角；{pad} 的 slot 是 padding，既不被看到也不产生 loss。', '**Pad**: one document per sequence and a single lower-triangular mask; {pad} of the slots are padding, which is neither attended to nor trained on.'),
  resultConcat: l('**Concat**：padding 降到 {pad}，但 mask 是一个完整下三角——后一篇文档能看到前一篇，EOS 只是一个 token，不隔离 attention。{cross} 个 target 的输入和答案来自不同文档。', '**Concat**: padding falls to {pad}, but the mask is one full lower triangle — a later document can see the earlier one; EOS is only a token and does not isolate attention. {cross} targets have their input and their answer in different documents.'),
  resultIso: l('**Pack + isolate**：padding 是 {pad}，mask 变成 block-diagonal：每个文档只看自己，position 从 0 重新计数，边界处的 target 被忽略。', '**Pack + isolate**: padding is {pad} and the mask becomes block-diagonal: each document sees only itself, positions restart at 0, and targets at boundaries are ignored.'),
  resultNote: l('注意有效 loss targets（{targets}）并不随 padding 下降而自动增加：它由 labels 与 mask 逐位决定。', 'Note that loss targets ({targets}) do not rise just because padding fell: they are decided position by position by labels and masks.'),
  a1: l('文档来自 Atlas 教学语料中通过筛选的前几篇；token 来自本站的教学 tokenizer，不是任何真实模型的词表。', 'Documents are the first few kept documents of the Atlas teaching corpus; tokens come from this site\'s teaching tokenizer, not from any real model\'s vocabulary.'),
  a2: l('装箱使用 first-fit decreasing；真实系统可能按长度分桶、在线装箱或使用其他启发式。', 'Packing uses first-fit decreasing; real systems may bucket by length, pack online or use other heuristics.'),
  a3: l('这里只比较计数与 mask。哪种训练目标对模型质量更好，取决于任务和数据，本模型不作判断。', 'Only counts and masks are compared here. Which objective gives a better model depends on task and data; this model takes no position.'),
};

export default function Packing() {
  const t = useT();
  const lab = useLabConfig('b.packing', '/labs/b/packing', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<number | null>(null);
  const inputs: PackInput[] = useMemo(() => {
    const run = defaultRun();
    return [...run.tokenized.values()].slice(0, cfg.docs).map((d, i) => ({ occurrence_id: `occ_${i}`, doc_id: d.doc_id, ids: d.tokens.map((x) => x.id) }));
  }, [cfg.docs]);
  const packed = useMemo(() => pack(inputs, { seqLen: cfg.seqLen, policy: cfg.policy, overflow: cfg.overflow, dropLast: cfg.dropLast, maskBoundaryTarget: cfg.maskBoundary }), [inputs, cfg]);
  const s = packed.stats;
  const si = Math.min(cfg.seq, Math.max(0, packed.sequences.length - 1));
  const seq = packed.sequences[si];
  const mask = useMemo(() => (seq ? attentionMask(seq, cfg.policy) : []), [seq, cfg.policy]);
  const docIndex = new Map(inputs.map((d, i) => [d.doc_id, i]));
  const bad = checkConservation(packed);
  const selSlot = seq && sel !== null ? seq.slots[sel] : null;
  const vars = { pad: pct(s.padFraction), cross: s.crossDocTargets, targets: s.lossTargets };
  return (
    <LabFrame
      id="b.packing"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3]}
      config={lab}
      onReset={() => setSel(null)}
      controls={
        <>
          <Segmented label={t(c.policy)} value={cfg.policy} onChange={(v) => set({ policy: v, seq: 0 })} testId="pk-policy" options={[{ value: 'pad', label: t(c.pPad) }, { value: 'concat', label: t(c.pConcat) }, { value: 'pack_isolated', label: t(c.pIso) }]} />
          <NumField label={t(c.seqLen)} value={cfg.seqLen} min={16} max={96} step={4} onChange={(v) => set({ seqLen: v, seq: 0 })} testId="pk-seqlen" />
          <NumField label={t(c.docs)} value={cfg.docs} min={3} max={8} onChange={(v) => set({ docs: v, seq: 0 })} />
          <Segmented label={t(c.overflow)} value={cfg.overflow} onChange={(v) => set({ overflow: v })} options={[{ value: 'truncate', label: t(c.oTrunc) }, { value: 'split', label: t(c.oSplit) }]} />
          <Toggle label={t(c.dropLast)} checked={cfg.dropLast} onChange={(v) => set({ dropLast: v })} />
          <Toggle label={t(c.maskBoundary)} checked={cfg.maskBoundary} onChange={(v) => set({ maskBoundary: v })} testId="pk-maskb" />
          <NumField label={t(c.seqPick)} value={si} min={0} max={Math.max(0, packed.sequences.length - 1)} onChange={(v) => { set({ seq: v }); setSel(null); }} />
        </>
      }
      inspector={
        selSlot && seq && sel !== null ? (
          <KV
            rows={[
              [t(c.rowSel), `${seq.seq_id} · slot ${sel}`],
              ['kind', selSlot.kind],
              ['input_id', `${seq.input_ids[sel]} ${pieceOf(seq.input_ids[sel])}`],
              ['label', seq.labels[sel] === IGNORE ? t(c.ignore) : `${seq.labels[sel]} ${pieceOf(seq.labels[sel])}`],
              ['position_id', String(seq.position_ids[sel])],
              ['doc_id', selSlot.doc_id ?? '—'],
              ['occurrence_id', selSlot.occurrence_id ?? '—'],
              ['doc position', selSlot.docPos === undefined ? '—' : String(selSlot.docPos)],
              ['attends to', `${mask[sel].filter(Boolean).length} slots`],
            ]}
          />
        ) : (
          <p className="muted">{t(c.none)}</p>
        )
      }
      result={
        <>
          <p>
            <Rich s={cfg.policy === 'pad' ? c.resultPad : cfg.policy === 'concat' ? c.resultConcat : c.resultIso} vars={vars} />
          </p>
          <p>
            <Rich s={c.resultNote} vars={vars} />
          </p>
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sSeqs)} value={s.sequences} testId="pk-seqs" />
        <Stat label={t(c.sPad)} value={pct(s.padFraction)} testId="pk-pad" />
        <Stat label={t(c.sTargets)} value={num(s.lossTargets, 0)} testId="pk-targets" />
        <Stat label={t(c.sCross)} value={s.crossDocTargets} tone={s.crossDocTargets > 0 ? 'warn' : undefined} testId="pk-cross" />
        <Stat label={t(c.sTrunc)} value={s.truncatedTokens + s.droppedTailTokens} tone={s.truncatedTokens + s.droppedTailTokens > 0 ? 'warn' : undefined} />
        <Stat label={t(c.sLost)} value={s.untargetedSlots} />
      </Stats>
      {seq && (
        <>
          <h4>{t(c.strip)}</h4>
          <div className="tokstrip" data-testid="pk-strip">
            {seq.slots.map((sl, i) => (
              <button key={i} type="button" className={`tok ${sl.kind === 'pad' ? 'pad' : sl.kind === 'eos' ? 'eos doc' : 'doc'} d${(docIndex.get(sl.doc_id ?? '') ?? 0) % 6}${sel === i ? ' sel' : ''}`} onClick={() => setSel(i)} aria-pressed={sel === i} aria-label={`slot ${i}: ${pieceOf(sl.id)}${sl.doc_id ? `, ${sl.doc_id}` : ''}`}>
                {pieceOf(sl.id)}
              </button>
            ))}
          </div>
          <h4>{t(c.mask)}</h4>
          <div className="maskgrid" style={{ gridTemplateColumns: `repeat(${cfg.seqLen}, 10px)` }} role="img" aria-label={t(c.mask)} data-testid="pk-mask">
            {mask.flatMap((row, i) => row.map((on, j) => <span key={`${i}-${j}`} className={`${on ? 'on' : seq.slots[i].kind === 'pad' || seq.slots[j].kind === 'pad' ? 'pad' : ''}${sel === i ? ' hl' : ''}`} />))}
          </div>
        </>
      )}
      <DataTable
        compact
        caption={`${t(c.conservation)}: ${bad.length === 0 ? t(c.ok) : bad.join('; ')}`}
        head={['identity', 'left', 'right']}
        rows={[
          ['source tokens = placed + truncated + dropped tail', s.sourceTokens, `${s.placedTokens} + ${s.truncatedTokens} + ${s.droppedTailTokens}`],
          ['slots = placed + EOS + padding', s.slots, `${s.placedTokens} + ${s.eosInserted} + ${s.padSlots}`],
          ['placed + EOS = loss targets + untargeted', s.placedTokens + s.eosInserted, `${s.lossTargets} + ${s.untargetedSlots}`],
        ]}
      />
      {cfg.policy === 'concat' && !cfg.maskBoundary && s.crossDocTargets > 0 && <Callout tone="warn">{t(l('跨文档 target：模型被训练在 EOS 之后预测一篇无关文档的第一个 token。是否保留它，是训练目标的选择，不是 packing 效率问题。', 'Cross-document targets: after EOS the model is trained to predict the first token of an unrelated document. Keeping that target is a choice about the objective, not about packing efficiency.'))}</Callout>}
    </LabFrame>
  );
}
