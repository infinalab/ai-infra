import { useMemo, useState, type CSSProperties } from 'react';
import { l, num, pct, useT, type L } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { resumeShuffle, shuffleStream, type ResumePolicy } from '@/engine/loader';
import { Callout, NumField, Rich, Segmented, Select, Stat, Stats } from '@/ui/basic';
import { LineChart } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';
import { ui } from '@/content/common';

const POLICIES = ['exact', 'drop_prefetched', 'cursor_only', 'count_only', 'reseed'] as const;
const SCHEMA = {
  shards: numF(2, 6, 6, true),
  perShard: numF(4, 24, 16, true),
  buffer: numF(1, 144, 12, true),
  mode: enumF(['buffer', 'global'] as const, 'buffer'),
  seed: numF(1, 9999, 11, true),
  epoch: numF(0, 9, 0, true),
  consumed: numF(0, 144, 30, true),
  prefetch: numF(0, 16, 4, true),
  policy: enumF(POLICIES, 'exact'),
};

const c = {
  title: l('Shuffle buffer 与全局 shuffle，以及恢复时要存什么', 'Shuffle buffer vs global shuffle, and what a resume must save'),
  intro: l(
    '数据按 shard 顺序读出（同一 shard 的样本相邻）。Shuffle buffer 只能在一个窗口内打乱；全局 shuffle 需要随机访问。下半部分在中途“崩溃”，比较不同的恢复状态会丢什么、重复什么。',
    'Data is read shard by shard (samples of one shard are adjacent). A shuffle buffer can only mix within a window; a global shuffle needs random access. The lower half "crashes" mid-epoch and compares what different saved states lose or repeat.',
  ),
  shards: l('Shards', 'Shards'),
  perShard: l('每个 shard 的 sample 数', 'Samples per shard'),
  mode: l('Shuffle 方式', 'Shuffle method'),
  mBuffer: l('顺序读 + shuffle buffer', 'sequential read + shuffle buffer'),
  mGlobal: l('全局 permutation', 'global permutation'),
  buffer: l('Shuffle buffer 大小', 'Shuffle-buffer size'),
  epoch: l('Epoch', 'Epoch'),
  consumed: l('崩溃前训练已消费的 sample 数', 'Samples consumed by training before the crash'),
  prefetch: l('已预取但未消费的 sample 数', 'Samples prefetched but not consumed'),
  policy: l('恢复时还原了什么', 'What the resume restores'),
  p: {
    exact: l('buffer + RNG 位置 + 游标（按已消费位置）', 'buffer + RNG position + cursor (at the consumed position)'),
    drop_prefetched: l('shuffler 自身状态；预取队列丢弃', 'the shuffler\'s own state; prefetch queue discarded'),
    cursor_only: l('只有流游标，没有 buffer 内容', 'the stream cursor only, no buffer contents'),
    count_only: l('只有已消费计数，当作流位置', 'only the consumed count, used as stream position'),
    reseed: l('buffer + 游标，但 RNG 重新播种', 'buffer + cursor, but the RNG is re-seeded'),
  } as Record<ResumePolicy, L>,
  sDisp: l('平均位移', 'Mean displacement'),
  sDispNote: l('占 n 的 {p}（均匀 permutation ≈ 33%）', '{p} of n (a uniform permutation ≈ 33%)'),
  sEarly: l('最大提前量', 'Largest move forward'),
  sEarlyNote: l('buffer 的上限是 B − 1 = {b}', 'a buffer caps it at B − 1 = {b}'),
  sWindow: l('每 {w} 个连续样本中的 shard 数', 'Shards among {w} consecutive samples'),
  sAdj: l('相邻样本同 shard 的比例', 'Adjacent pairs from one shard'),
  stream: l('流顺序（下边框颜色 = shard）', 'Stream order (bottom border colour = shard)'),
  out: l('输出顺序（点击查看一个样本移动了多远）', 'Output order (click a sample to see how far it moved)'),
  chart: l('输出位置 → 流位置（越贴近对角线，局部性越强）', 'Output position → stream position (the closer to the diagonal, the more local)'),
  chartX: l('输出位置', 'output position'),
  chartY: l('流位置（sample id）', 'stream position (sample id)'),
  sOut: l('输出', 'output'),
  sDiag: l('不打乱', 'no shuffle'),
  resume: l('中途恢复', 'Resume mid-epoch'),
  ckpt: l('崩溃时刻的完整 loader 状态', 'Complete loader state at the crash'),
  kCursor: l('流游标（下一个要读的位置）', 'Stream cursor (next position to read)'),
  kDraws: l('RNG 已抽取次数', 'RNG draws so far'),
  kBuffer: l('Shuffle buffer 内容', 'Shuffle-buffer contents'),
  kPrefetched: l('已预取未消费', 'Prefetched, not consumed'),
  after: l('崩溃前消费的 {k} 个 + 恢复后消费的 {m} 个', '{k} consumed before the crash + {m} after the resume'),
  lgBefore: l('崩溃前', 'before the crash'),
  lgDup: l('✕ 重复消费', '✕ consumed twice'),
  sMissing: l('遗漏', 'Missing'),
  sDupR: l('重复', 'Duplicated'),
  sSame: l('与不中断的运行一致', 'Same as the uninterrupted run'),
  yes: l('是', 'yes'),
  no: l('否', 'no'),
  missingIds: l('本 epoch 再也不会出现的 sample：{ids}', 'Samples that never appear in this epoch: {ids}'),
  globalNote: l(
    '全局 permutation 由 (seed, epoch) 完全决定，恢复只需要这两个值加上“已消费到第几个”。代价是需要随机访问：必须有稳定的 sample id 与索引，或一个可以按任意顺序读取的存储布局。预取未消费的部分仍要按已消费位置回退。',
    'A global permutation is fully determined by (seed, epoch), so a resume needs only those two values and the consumed position. The price is random access: stable sample ids with an index, or a storage layout that can be read in any order. Prefetched-but-unconsumed items still require rolling back to the consumed position.',
  ),
  inspNone: l('点击输出顺序中的一个 sample。', 'Click a sample in the output order.'),
  kSample: l('Sample id（= 流位置）', 'Sample id (= stream position)'),
  kShard: l('Shard', 'Shard'),
  kOutPos: l('输出位置', 'Output position'),
  kMove: l('位移', 'Displacement'),
  rBuffer: l(
    '**Shuffle buffer（B = {b}）：** 平均位移 {disp} 个位置（n 的 {norm}），任何样本最多提前 {early} 位。每 {w} 个连续样本平均只来自 {spw} 个 shard（共 {shards} 个）：buffer 小于一个 shard（{per} 个样本）时，同一 shard 的样本仍然扎堆出现。',
    '**Shuffle buffer (B = {b}):** mean displacement is {disp} positions ({norm} of n) and no sample moves forward by more than {early}. {w} consecutive samples come from only {spw} shards on average (of {shards}): with a buffer smaller than one shard ({per} samples), samples of one shard still arrive in clumps.',
  ),
  rBufferBig: l(
    '**Shuffle buffer（B = {b}）：** 平均位移 {disp} 个位置（n 的 {norm}），每 {w} 个连续样本平均来自 {spw} 个 shard（共 {shards} 个）。Buffer 覆盖了 {cover} 个 shard，混合程度接近全局 shuffle，但要在内存里放 {b} 个样本，而且恢复时必须把它们存下来。',
    '**Shuffle buffer (B = {b}):** mean displacement is {disp} positions ({norm} of n) and {w} consecutive samples come from {spw} shards on average (of {shards}). The buffer spans {cover} shards, so mixing approaches a global shuffle — at the cost of holding {b} samples in memory and having to save them for a resume.',
  ),
  rGlobal: l(
    '**全局 shuffle：** 平均位移 {disp} 个位置（n 的 {norm}），每 {w} 个连续样本平均来自 {spw} 个 shard（共 {shards} 个）。没有局部性，也就没有顺序读：每个样本都可能落在不同的 shard。',
    '**Global shuffle:** mean displacement is {disp} positions ({norm} of n) and {w} consecutive samples come from {spw} shards on average (of {shards}). There is no locality and hence no sequential read: every sample may live in a different shard.',
  ),
  rr: {
    exact: l('**恢复：** 还原 buffer（{nb} 个样本）、RNG 位置（{draws}）与游标（{cursor}），并把预取的 {pf} 个样本重新生产。后续顺序与不中断的运行逐位相同：0 遗漏，0 重复。', '**Resume:** restoring the buffer ({nb} samples), the RNG position ({draws}) and the cursor ({cursor}), and producing the {pf} prefetched samples again, gives exactly the order of the uninterrupted run: 0 missing, 0 duplicated.'),
    drop_prefetched: l('**恢复：** shuffler 的状态是对的，但它已经走到了“已生产”的位置。队列里那 {pf} 个已预取未消费的样本随进程消失：遗漏 {miss} 个，0 重复。', '**Resume:** the shuffler\'s state is right, but it stands at the produced position. The {pf} samples that were prefetched and not consumed vanished with the process: {miss} missing, 0 duplicated.'),
    cursor_only: l('**恢复：** 游标（{cursor}）之前的数据被认为“已读过”，可其中 {nb} 个还躺在 buffer 里没有输出。它们全部丢失：遗漏 {miss} 个。', '**Resume:** everything before the cursor ({cursor}) counts as "already read", yet {nb} of those samples were still sitting in the buffer. All of them are lost: {miss} missing.'),
    count_only: l('**恢复：** 把“已消费 {k} 个”当成流位置重新开始。流的第 {k} 位之后有些样本其实已经输出过（重复 {dup} 个），而之前仍在 buffer 中的样本被跳过（遗漏 {miss} 个）。总数看起来正确，内容却不对。', '**Resume:** restarting with "consumed {k}" as the stream position. Some samples after stream position {k} had already been emitted ({dup} duplicated), while samples before it that were still in the buffer are skipped ({miss} missing). The total looks right; the content is not.'),
    reseed: l('**恢复：** buffer 与游标都在，所以 0 遗漏、0 重复；但 RNG 从另一个种子开始，后续顺序与不中断的运行不同。覆盖正确，只是这次运行不再能按原配置复现。', '**Resume:** buffer and cursor are intact, so 0 missing and 0 duplicated; but the RNG starts from another seed and the remaining order differs from the uninterrupted run. Coverage is right, but the run can no longer be reproduced from its original configuration.'),
  } as Record<ResumePolicy, L>,
  a1: l('教学用 shuffle buffer：填满 buffer，均匀抽一个输出，用流中的下一个样本补位。随机数由 (seed, epoch, 抽取序号) 决定，所以“RNG 状态”就是抽取次数。', 'A teaching shuffle buffer: fill the buffer, emit one element chosen uniformly, refill from the stream. Random numbers are a function of (seed, epoch, draw index), so the "RNG state" is just the draw count.'),
  a2: l('流顺序固定为 shard 0, 1, 2, …；真实系统通常还会打乱 shard 的顺序，并让多个 worker 交错读取，这会增加混合程度。', 'The stream order is fixed as shard 0, 1, 2, …; real systems usually also shuffle shard order and interleave several workers, which increases mixing.'),
  a3: l('只比较顺序的统计性质与恢复时的覆盖。打乱不充分对模型训练的影响取决于数据与任务，本模型不作判断。', 'Only statistical properties of the order and coverage on resume are compared. How insufficient shuffling affects training depends on data and task; this model takes no position.'),
  a4: l('恢复策略是五种概念性的状态组合，不对应任何具体库的行为。', 'The resume policies are five conceptual combinations of state and do not describe the behaviour of any particular library.'),
};

const chip = (shard: number): string => `tok doc d${shard % 6}`;

export default function Shuffle() {
  const t = useT();
  const lab = useLabConfig('c.shuffle', '/labs/c/shuffle', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<number | null>(null);
  const stream = useMemo(() => ({ shards: cfg.shards, perShard: cfg.perShard, buffer: cfg.buffer, mode: cfg.mode, seed: cfg.seed, epoch: cfg.epoch }), [cfg.shards, cfg.perShard, cfg.buffer, cfg.mode, cfg.seed, cfg.epoch]);
  const s = useMemo(() => shuffleStream(stream), [stream]);
  const n = s.n;
  const consumed = Math.min(cfg.consumed, n);
  const res = useMemo(() => resumeShuffle(stream, { consumed, prefetch: cfg.prefetch, policy: cfg.policy }), [stream, consumed, cfg.prefetch, cfg.policy]);
  const B = Math.min(cfg.buffer, n);
  const outPos = useMemo(() => new Map(s.order.map((id, pos) => [id, pos])), [s]);
  const dupSet = new Set(res.duplicates);
  const vars = {
    b: B,
    disp: num(s.meanDisplacement, 1),
    norm: pct(s.normDisplacement),
    early: s.maxEarly,
    w: s.window,
    spw: num(s.shardsPerWindow, 1),
    shards: cfg.shards,
    per: cfg.perShard,
    cover: num(B / cfg.perShard, 1),
    nb: res.checkpoint.shuffleBuffer.length,
    draws: res.checkpoint.rngDraws,
    cursor: res.checkpoint.cursor,
    pf: res.checkpoint.prefetched.length,
    miss: res.missing.length,
    dup: res.duplicates.length,
    k: consumed,
  };
  const selStyle: CSSProperties = { outline: '2px solid #fff' };

  return (
    <LabFrame
      id="c.shuffle"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(null)}
      controls={
        <>
          <Segmented label={t(c.mode)} value={cfg.mode} onChange={(v) => set({ mode: v })} testId="sf-mode" options={[{ value: 'buffer', label: t(c.mBuffer) }, { value: 'global', label: t(c.mGlobal) }]} />
          <NumField label={t(c.buffer)} value={cfg.buffer} min={1} max={144} onChange={(v) => set({ buffer: v })} testId="sf-buffer" />
          <NumField label={t(c.shards)} value={cfg.shards} min={2} max={6} onChange={(v) => { set({ shards: v }); setSel(null); }} testId="sf-shards" />
          <NumField label={t(c.perShard)} value={cfg.perShard} min={4} max={24} onChange={(v) => { set({ perShard: v }); setSel(null); }} testId="sf-pershard" />
          <NumField label={t(ui.seed)} value={cfg.seed} min={1} max={9999} onChange={(v) => set({ seed: v })} testId="sf-seed" />
          <NumField label={t(c.epoch)} value={cfg.epoch} min={0} max={9} onChange={(v) => set({ epoch: v })} testId="sf-epoch" />
          {cfg.mode === 'buffer' && (
            <>
              <h4>{t(c.resume)}</h4>
              <NumField label={t(c.consumed)} value={consumed} min={0} max={n} onChange={(v) => set({ consumed: v })} testId="sf-consumed" />
              <NumField label={t(c.prefetch)} value={cfg.prefetch} min={0} max={16} onChange={(v) => set({ prefetch: v })} testId="sf-prefetch" />
              <Select label={t(c.policy)} value={cfg.policy} onChange={(v) => set({ policy: v })} testId="sf-policy" options={POLICIES.map((p) => ({ value: p, label: t(c.p[p]) }))} />
            </>
          )}
        </>
      }
      inspector={
        sel !== null && sel < n ? (
          <KV
            rows={[
              [t(c.kSample), String(sel)],
              [t(c.kShard), String(Math.floor(sel / cfg.perShard))],
              [t(c.kOutPos), String(outPos.get(sel) ?? '–')],
              [t(c.kMove), num((outPos.get(sel) ?? sel) - sel, 0)],
            ]}
          />
        ) : (
          <p className="muted">{t(c.inspNone)}</p>
        )
      }
      result={
        <div data-testid="sf-result">
          <p>
            <Rich s={cfg.mode === 'global' ? c.rGlobal : B >= cfg.perShard * 2 ? c.rBufferBig : c.rBuffer} vars={vars} />
          </p>
          {cfg.mode === 'buffer' ? (
            <p data-testid="sf-resume-result" data-policy={cfg.policy}>
              <Rich s={c.rr[cfg.policy]} vars={vars} />
            </p>
          ) : (
            <p>
              <Rich s={c.globalNote} />
            </p>
          )}
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sDisp)} value={num(s.meanDisplacement, 1)} note={t(c.sDispNote, { p: pct(s.normDisplacement) })} testId="sf-disp" />
        <Stat label={t(c.sEarly)} value={s.maxEarly} note={cfg.mode === 'buffer' ? t(c.sEarlyNote, { b: B - 1 }) : undefined} testId="sf-early" />
        <Stat label={t(c.sWindow, { w: s.window })} value={`${num(s.shardsPerWindow, 1)} / ${cfg.shards}`} testId="sf-window" />
        <Stat label={t(c.sAdj)} value={pct(s.sameShardAdjacent)} testId="sf-adj" />
      </Stats>
      <h4>{t(c.stream)}</h4>
      <div className="tokstrip" aria-label={t(c.stream)}>
        {Array.from({ length: n }, (_, id) => (
          <span key={id} className={chip(Math.floor(id / cfg.perShard))} style={sel === id ? selStyle : undefined}>
            {id}
          </span>
        ))}
      </div>
      <h4>{t(c.out)}</h4>
      <div className="tokstrip" data-testid="sf-order">
        {s.order.map((id, pos) => (
          <button key={pos} type="button" className={chip(Math.floor(id / cfg.perShard))} style={sel === id ? selStyle : undefined} onClick={() => setSel(id)} aria-pressed={sel === id} aria-label={`sample ${id}, shard ${Math.floor(id / cfg.perShard)}, output position ${pos}`}>
            {id}
          </button>
        ))}
      </div>
      <LineChart
        series={[
          { name: t(c.sOut), points: s.order.map((id, pos) => [pos, id] as [number, number]), kind: 'data' },
          { name: t(c.sDiag), points: [[0, 0], [n - 1, n - 1]], kind: 'wait', dash: true },
        ]}
        xLabel={t(c.chartX)}
        yLabel={t(c.chartY)}
        height={200}
        testId="sf-chart"
        ariaLabel={t(c.chart)}
      />
      <p className="muted">{t(c.chart)}</p>
      {cfg.mode === 'buffer' && (
        <>
          <h4>{t(c.ckpt)}</h4>
          <div data-testid="sf-ckpt">
            <KV
              rows={[
                ['epoch / seed', `${res.checkpoint.epoch} / ${res.checkpoint.seed}`],
                [t(c.kCursor), String(res.checkpoint.cursor)],
                [t(c.kDraws), String(res.checkpoint.rngDraws)],
                [t(c.kBuffer), res.checkpoint.shuffleBuffer.join(' ') || '—'],
                [t(c.kPrefetched), res.checkpoint.prefetched.join(' ') || '—'],
              ]}
            />
          </div>
          <Stats>
            <Stat label={t(c.sMissing)} value={res.missing.length} tone={res.missing.length > 0 ? 'bad' : 'good'} testId="sf-missing" />
            <Stat label={t(c.sDupR)} value={res.duplicates.length} tone={res.duplicates.length > 0 ? 'bad' : 'good'} testId="sf-dup" />
            <Stat label={t(c.sSame)} value={t(res.sameOrder ? c.yes : c.no)} tone={res.sameOrder ? 'good' : 'warn'} testId="sf-same" />
          </Stats>
          <h4>{t(c.after, { k: res.consumedBefore, m: res.actual.length - res.consumedBefore })}</h4>
          <div className="legend">
            <span className="muted" style={{ opacity: 0.6 }}>{t(c.lgBefore)}</span>
            <span style={{ color: 'var(--k-fault)' }}>{t(c.lgDup)}</span>
          </div>
          <div className="tokstrip" data-testid="sf-actual">
            {res.actual.map((id, pos) => {
              const dup = dupSet.has(id);
              const style: CSSProperties = { opacity: pos < res.consumedBefore ? 0.55 : 1 };
              if (dup) Object.assign(style, { color: 'var(--k-fault)', outline: '1px solid var(--k-fault)', opacity: 1 });
              if (pos === res.consumedBefore) style.marginLeft = 14;
              return (
                <span key={pos} className={chip(Math.floor(id / cfg.perShard))} style={style} data-dup={dup ? '1' : undefined}>
                  {dup ? '✕' : ''}
                  {id}
                </span>
              );
            })}
          </div>
          {res.missing.length > 0 && <Callout tone="bad" testId="sf-missing-ids">{t(c.missingIds, { ids: res.missing.join(', ') })}</Callout>}
        </>
      )}
    </LabFrame>
  );
}
