import { useMemo, useState, type CSSProperties } from 'react';
import { l, num, useT } from '@/app/i18n';
import { boolF, enumF, numF, useLabConfig } from '@/app/labconfig';
import { batchMath, shard } from '@/engine/mix';
import { Callout, DataTable, NumField, Rich, Segmented, Stat, Stats, Toggle } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';
import { ui } from '@/content/common';

const SCHEMA = {
  n: numF(4, 96, 22, true),
  dp: numF(1, 8, 4, true),
  tp: numF(1, 4, 2, true),
  workers: numF(1, 4, 2, true),
  tail: enumF(['drop', 'pad', 'uneven'] as const, 'pad'),
  rankMode: enumF(['strided', 'unsharded'] as const, 'strided'),
  workerMode: enumF(['sharded', 'replicated'] as const, 'sharded'),
  shuffle: boolF(true),
  seed: numF(1, 9999, 5, true),
  epoch: numF(0, 9, 0, true),
};

const c = {
  title: l('DP 分片：每个 replica 读到哪些样本', 'Data-parallel sharding: which samples each replica reads'),
  intro: l(
    '一个 epoch 的 sample id 被分给各个 DP replica，再分给 replica 内的 loader workers。合同是“并集 = 全集，交集 = 空”；尾部的丢弃或补齐必须是显式策略。',
    'The sample ids of one epoch are split across DP replicas and then across the loader workers of each replica. The contract is "union = everything, intersections = empty"; dropping or padding the tail must be an explicit policy.',
  ),
  n: l('本 epoch 的 sample 数 n', 'Samples in the epoch, n'),
  dp: l('DP replicas', 'DP replicas'),
  tp: l('每个 replica 内的 TP ranks', 'TP ranks inside each replica'),
  workers: l('每个 replica 的 loader workers', 'Loader workers per replica'),
  tail: l('尾部策略（n 不能被 dp 整除时）', 'Tail policy (when dp does not divide n)'),
  tDrop: l('drop：丢弃余数', 'drop the remainder'),
  tPad: l('pad：重复开头补齐', 'pad by repeating'),
  tUneven: l('uneven：允许不等长', 'leave uneven'),
  rankMode: l('Rank 级分片', 'Rank-level sharding'),
  optStrided: l('按 rank 取 stride', 'stride by rank'),
  optUnsharded: l('未分片（错误）', 'unsharded (bug)'),
  workerMode: l('Worker 级分片', 'Worker-level sharding'),
  wSharded: l('workers 分摊', 'workers split'),
  wReplicated: l('每个 worker 读全部（错误）', 'each worker reads all (bug)'),
  shuffle: l('每个 epoch 重新 shuffle', 'Reshuffle every epoch'),
  epoch: l('Epoch', 'Epoch'),
  sConsumed: l('消费次数', 'Consumptions'),
  sDistinct: l('不同 sample / n', 'Distinct samples / n'),
  sDup: l('非预期重复', 'Unintended duplicates'),
  sPad: l('显式补齐', 'Explicit padded repeats'),
  sDrop: l('被丢弃', 'Dropped'),
  sWorld: l('World ranks（DP × TP）', 'World ranks (DP × TP)'),
  contract: l('合同检查', 'Contract check'),
  cUnion: l('并集（加上显式丢弃的）= 全部 n 个 sample', 'Union (plus explicitly dropped) = all n samples'),
  cInter: l('不同 replica 之间交集为空（显式补齐除外）', 'Intersections between replicas are empty (explicit padding aside)'),
  cWorker: l('同一 replica 内的 workers 互不重叠', 'Workers inside one replica do not overlap'),
  cLen: l('各 replica 的长度相同（同步训练每步各需一个 batch）', 'All replicas have the same length (synchronous training needs one batch each per step)'),
  ok: l('成立', 'holds'),
  broken: l('不成立', 'broken'),
  strips: l('各 DP replica 按顺序消费的 sample id（点击查看）', 'Sample ids each DP replica consumes, in order (click to inspect)'),
  lgDup: l('✕ 非预期重复', '✕ unintended duplicate'),
  lgPad: l('+ 显式补齐', '+ explicit padding'),
  lgWorker: l('下边框 = loader worker', 'bottom border = loader worker'),
  replica: l('DP replica {r} · world ranks {w}（{tp} 个 TP rank 共用这一份 batch）· {k} 个 sample', 'DP replica {r} · world ranks {w} ({tp} TP ranks share this one batch) · {k} samples'),
  replica1: l('DP replica {r} · world rank {w} · {k} 个 sample', 'DP replica {r} · world rank {w} · {k} samples'),
  dropped: l('被显式丢弃的 sample：{ids}', 'Explicitly dropped samples: {ids}'),
  inspNone: l('点击任一 sample id。', 'Click any sample id.'),
  kSample: l('Sample id', 'Sample id'),
  kWhere: l('位置', 'Where'),
  whereV: l('replica {r} · worker {w} · 第 {i} 个', 'replica {r} · worker {w} · position {i}'),
  kPermPos: l('在本 epoch permutation 中的位置', 'Position in this epoch\'s permutation'),
  kAll: l('所有消费记录', 'All consumptions'),
  kKind: l('性质', 'Kind'),
  kindOk: l('唯一一次消费', 'the only consumption'),
  kindPad: l('显式补齐的重复（策略允许）', 'explicit padded repeat (allowed by policy)'),
  kindDup: l('非预期重复', 'unintended duplicate'),
  kindPadded: l('另有一次显式补齐', 'also repeated once as explicit padding'),
  rOk: l(
    '**合同成立。** {total} 次消费覆盖 {distinct} 个不同 sample，非预期重复 0。每个 replica 取同一个 permutation（seed {seed}，epoch {epoch}）的第 r, r+{dp}, … 位。',
    '**The contract holds.** {total} consumptions cover {distinct} distinct samples with 0 unintended duplicates. Each replica takes positions r, r+{dp}, … of one shared permutation (seed {seed}, epoch {epoch}).',
  ),
  rPad: l(' 尾部：n mod dp = {rem}，补齐了 {pad} 个重复 sample，被标为显式补齐——它们会被多算一次梯度，这是声明过的代价。', ' Tail: n mod dp = {rem}, so {pad} samples were repeated and marked as explicit padding — they contribute one extra gradient each, a declared cost.'),
  rDrop: l(' 尾部：n mod dp = {rem}，{drop} 个 sample 本 epoch 被丢弃（下一个 epoch 的 permutation 不同，被丢的会换一批）。', ' Tail: n mod dp = {rem}, so {drop} samples are dropped this epoch (the next epoch\'s permutation differs, so different ones are dropped).'),
  rUneven: l(' 尾部：n mod dp = {rem}，replica 长度不等（{lens}）。无重复无遗漏，但最后一步有的 replica 没有 batch，同步训练需要额外处理。', ' Tail: n mod dp = {rem}, so replicas have unequal lengths ({lens}). Nothing is repeated or lost, but at the last step some replicas have no batch, which synchronous training must handle.'),
  rUnsharded: l(
    '**Rank 级未分片。** 每个 replica 都读完整的 permutation：{total} 次消费只覆盖 {distinct} 个不同 sample，{dup} 次是非预期重复。各 replica 的序列逐位相同——global batch 名义上是 {dp} 倍，独立样本并没有增加。换 seed 只会改变顺序。',
    '**No rank-level sharding.** Every replica reads the whole permutation: {total} consumptions cover only {distinct} distinct samples and {dup} are unintended duplicates. The replicas\' sequences are identical — the global batch is nominally {dp}× larger while the number of independent samples is not. Changing the seed only changes the order.',
  ),
  rReplicated: l(
    '**Worker 级未分片。** 每个 worker 都读了所属 replica 的全部 sample，所以每个 sample 在 replica 内被读 {w} 次：{dup} 次非预期重复。Replica 之间的交集仍然为空——只看 rank 级的检查发现不了这个错误。',
    '**No worker-level sharding.** Every worker reads all samples of its replica, so each sample is read {w} times inside the replica: {dup} unintended duplicates. Intersections between replicas are still empty — a check at rank level alone would miss this bug.',
  ),
  rBoth: l('**Rank 级与 worker 级都未分片。** {total} 次消费只覆盖 {distinct} 个 sample，{dup} 次非预期重复。', '**Neither rank-level nor worker-level sharding.** {total} consumptions cover only {distinct} samples, with {dup} unintended duplicates.'),
  rTp: l(
    '分片单位是 DP replica：world size = {dp} × {tp} = {world}，但独立消费数据的只有 {dp} 个 replica。若 micro-batch 为 4 条 sequence，global batch = 4 × {dp} = {gb} 条，不乘 TP。',
    'The unit of sharding is the DP replica: world size = {dp} × {tp} = {world}, but only {dp} replicas consume data independently. With a micro-batch of 4 sequences the global batch is 4 × {dp} = {gb} sequences; TP does not multiply it.',
  ),
  a1: l('使用本站的 `shard()` 引擎：所有 replica 用相同的 seed 与 epoch 构造同一个 permutation，再按 rank 取 stride。这是常见做法的教学版，不代表任何具体 sampler 的实现细节。', 'Uses this site\'s `shard()` engine: all replicas build one permutation from the same seed and epoch and then stride by rank. It is a teaching version of a common scheme and does not describe the internals of any particular sampler.'),
  a2: l('“未分片”与“每个 worker 读全部”是两种故意保留的错误配置，用来观察它们的指纹。', '"Unsharded" and "each worker reads all" are two misconfigurations kept on purpose so that their fingerprints can be observed.'),
  a3: l('只展示 DP × TP。PP / CP ranks 与 TP 一样在 replica 内协同处理同一份输入，不单独取数据；本面板不模拟它们。', 'Only DP × TP is shown. PP / CP ranks, like TP, work on the same input inside a replica and do not take data of their own; this panel does not simulate them.'),
  a4: l('这里的 sample 是 epoch 内的一个位置（一条 sequence）。有意的 oversampling 发生在更上游的数据混合阶段，并带有各自的 occurrence id（见 Lab B）。', 'A sample here is one position of the epoch (one sequence). Intended oversampling happens upstream in data mixing and carries its own occurrence ids (see Lab B).'),
};

const WORKER_COLORS = ['var(--k-data)', 'var(--k-control)', 'var(--k-comm)', 'var(--k-compute)'];

export default function Shards() {
  const t = useT();
  const lab = useLabConfig('c.shards', '/labs/c/shards', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<{ rank: number; idx: number } | null>(null);
  const r = useMemo(() => shard({ n: cfg.n, dp: cfg.dp, seed: cfg.seed, epoch: cfg.epoch, shuffle: cfg.shuffle, tail: cfg.tail, rankMode: cfg.rankMode, workersPerRank: cfg.workers, workerMode: cfg.workerMode }), [cfg]);
  const bm = batchMath({ dp: cfg.dp, tp: cfg.tp, pp: 1, microBatch: 4, accumulation: 1, seqLen: 1 });

  const info = useMemo(() => {
    const real = new Map<number, number>();
    const pad = new Map<number, number>();
    for (const a of r.perRank.flat()) (a.padded ? pad : real).set(a.item, ((a.padded ? pad : real).get(a.item) ?? 0) + 1);
    const rankSets = r.perRank.map((as) => new Set(as.filter((a) => !a.padded).map((a) => a.item)));
    let crossRank = 0;
    for (const item of real.keys()) if (rankSets.filter((s) => s.has(item)).length > 1) crossRank++;
    let workerOverlap = 0;
    r.perRank.forEach((as) => {
      const seen = new Map<number, Set<number>>();
      for (const a of as) {
        if (a.padded) continue;
        if (!seen.has(a.item)) seen.set(a.item, new Set());
        seen.get(a.item)!.add(a.worker);
      }
      for (const s of seen.values()) if (s.size > 1) workerOverlap++;
    });
    const lens = r.perRank.map((a) => a.length);
    return { real, pad, crossRank, workerOverlap, lens, equalLen: lens.every((x) => x === lens[0]), union: r.distinctItems + r.droppedItems.filter((d) => !real.has(d)).length === cfg.n };
  }, [r, cfg.n]);

  const rem = cfg.n % cfg.dp;
  const vars = { total: r.totalConsumed, distinct: r.distinctItems, dup: r.unintendedDuplicates, dp: cfg.dp, tp: cfg.tp, w: cfg.workers, seed: cfg.seed, epoch: cfg.epoch, rem, pad: r.paddedRepeats, drop: r.droppedItems.length, lens: info.lens.join(', '), world: bm.worldSize, gb: bm.globalBatchSequences };
  const rankBug = cfg.rankMode === 'unsharded' && cfg.dp > 1;
  const workerBug = cfg.workerMode === 'replicated' && cfg.workers > 1;
  const selA = sel ? r.perRank[sel.rank]?.[sel.idx] : undefined;
  const check = (ok: boolean, detail: string) => (
    <span style={{ color: ok ? 'var(--k-control)' : 'var(--k-fault)' }}>
      {ok ? '✓ ' : '✕ '}
      {t(ok ? c.ok : c.broken)}
      {detail ? ` · ${detail}` : ''}
    </span>
  );

  return (
    <LabFrame
      id="c.shards"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(null)}
      controls={
        <>
          <NumField label={t(c.n)} value={cfg.n} min={4} max={96} onChange={(v) => { set({ n: v }); setSel(null); }} testId="sh-n" />
          <NumField label={t(c.dp)} value={cfg.dp} min={1} max={8} onChange={(v) => { set({ dp: v }); setSel(null); }} testId="sh-dp" />
          <NumField label={t(c.tp)} value={cfg.tp} min={1} max={4} onChange={(v) => set({ tp: v })} testId="sh-tp" />
          <NumField label={t(c.workers)} value={cfg.workers} min={1} max={4} onChange={(v) => { set({ workers: v }); setSel(null); }} testId="sh-workers" />
          <Segmented label={t(c.tail)} value={cfg.tail} onChange={(v) => { set({ tail: v }); setSel(null); }} testId="sh-tail" options={[{ value: 'drop', label: t(c.tDrop) }, { value: 'pad', label: t(c.tPad) }, { value: 'uneven', label: t(c.tUneven) }]} />
          <Segmented label={t(c.rankMode)} value={cfg.rankMode} onChange={(v) => { set({ rankMode: v }); setSel(null); }} testId="sh-rankmode" options={[{ value: 'strided', label: t(c.optStrided) }, { value: 'unsharded', label: t(c.optUnsharded) }]} />
          <Segmented label={t(c.workerMode)} value={cfg.workerMode} onChange={(v) => { set({ workerMode: v }); setSel(null); }} testId="sh-workermode" options={[{ value: 'sharded', label: t(c.wSharded) }, { value: 'replicated', label: t(c.wReplicated) }]} />
          <Toggle label={t(c.shuffle)} checked={cfg.shuffle} onChange={(v) => set({ shuffle: v })} testId="sh-shuffle" />
          <NumField label={t(ui.seed)} value={cfg.seed} min={1} max={9999} onChange={(v) => set({ seed: v })} testId="sh-seed" />
          <NumField label={t(c.epoch)} value={cfg.epoch} min={0} max={9} onChange={(v) => set({ epoch: v })} testId="sh-epoch" />
        </>
      }
      inspector={
        selA && sel ? (
          <KV
            rows={[
              [t(c.kSample), String(selA.item)],
              [t(c.kWhere), t(c.whereV, { r: selA.rank, w: selA.worker, i: sel.idx })],
              [t(c.kPermPos), String(r.permutation.indexOf(selA.item))],
              [t(c.kKind), selA.padded ? t(c.kindPad) : (info.real.get(selA.item) ?? 0) > 1 ? t(c.kindDup) : info.pad.has(selA.item) ? `${t(c.kindOk)} · ${t(c.kindPadded)}` : t(c.kindOk)],
              [
                t(c.kAll),
                r.perRank
                  .flat()
                  .filter((a) => a.item === selA.item)
                  .map((a) => `r${a.rank}/w${a.worker}${a.padded ? ' (pad)' : ''}`)
                  .join(', '),
              ],
            ]}
          />
        ) : (
          <p className="muted">{t(c.inspNone)}</p>
        )
      }
      result={
        <div data-testid="sh-result">
          <p>
            <Rich s={rankBug && workerBug ? c.rBoth : rankBug ? c.rUnsharded : workerBug ? c.rReplicated : c.rOk} vars={vars} />
            {!rankBug && rem !== 0 && <Rich s={cfg.tail === 'pad' ? c.rPad : cfg.tail === 'drop' ? c.rDrop : c.rUneven} vars={vars} />}
          </p>
          <p>
            <Rich s={c.rTp} vars={vars} />
          </p>
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sConsumed)} value={r.totalConsumed} testId="sh-consumed" />
        <Stat label={t(c.sDistinct)} value={`${r.distinctItems} / ${cfg.n}`} tone={r.distinctItems === cfg.n ? undefined : 'warn'} testId="sh-distinct" />
        <Stat label={t(c.sDup)} value={r.unintendedDuplicates} tone={r.unintendedDuplicates > 0 ? 'bad' : 'good'} testId="sh-dup" />
        <Stat label={t(c.sPad)} value={r.paddedRepeats} tone={r.paddedRepeats > 0 ? 'warn' : undefined} testId="sh-pad" />
        <Stat label={t(c.sDrop)} value={r.droppedItems.length} tone={r.droppedItems.length > 0 ? 'warn' : undefined} testId="sh-drop" />
        <Stat label={t(c.sWorld)} value={`${cfg.dp} × ${cfg.tp} = ${bm.worldSize}`} testId="sh-world" />
      </Stats>
      <div data-testid="sh-contract">
        <DataTable
          compact
          caption={t(c.contract)}
          head={['', '']}
          rows={[
            [t(c.cUnion), check(info.union, `${r.distinctItems} + ${r.droppedItems.length} / ${cfg.n}`)],
            [t(c.cInter), check(info.crossRank === 0, `${info.crossRank}`)],
            [t(c.cWorker), check(info.workerOverlap === 0, `${info.workerOverlap}`)],
            [t(c.cLen), check(info.equalLen, info.lens.join(', '))],
          ]}
        />
      </div>
      <h4>{t(c.strips)}</h4>
      <div className="legend">
        <span style={{ color: 'var(--k-fault)' }}>{t(c.lgDup)}</span>
        <span style={{ color: 'var(--k-compute)' }}>{t(c.lgPad)}</span>
        <span className="muted">
          {t(c.lgWorker)}: {Array.from({ length: cfg.workers }, (_, w) => (
            <span key={w} style={{ boxShadow: `inset 0 -3px 0 ${WORKER_COLORS[w]}`, marginRight: 6, paddingBottom: 3 }}>
              w{w}
            </span>
          ))}
        </span>
      </div>
      {r.perRank.map((as, rank) => {
        const world = Array.from({ length: cfg.tp }, (_, k) => rank * cfg.tp + k).join(', ');
        return (
          <div key={rank} data-testid={`sh-rank-${rank}`}>
            <p className="muted" style={{ margin: '8px 0 4px' }}>
              {t(cfg.tp > 1 ? c.replica : c.replica1, { r: rank, w: world, tp: cfg.tp, k: as.length })}
            </p>
            <div className="tokstrip">
              {as.map((a, i) => {
                const dup = !a.padded && (info.real.get(a.item) ?? 0) > 1;
                const same = selA && selA.item === a.item;
                const style: CSSProperties = { boxShadow: `inset 0 -3px 0 ${WORKER_COLORS[a.worker % WORKER_COLORS.length]}`, paddingBottom: 4 };
                if (dup) Object.assign(style, { border: '1px solid var(--k-fault)', color: 'var(--k-fault)' });
                if (a.padded) Object.assign(style, { border: '1px dashed var(--k-compute)', color: 'var(--k-compute)' });
                if (same) style.outline = '2px solid #fff';
                return (
                  <button key={i} type="button" className="tok" style={style} onClick={() => setSel({ rank, idx: i })} aria-pressed={sel?.rank === rank && sel.idx === i} data-dup={dup ? '1' : undefined} data-pad={a.padded ? '1' : undefined} aria-label={`sample ${a.item}, replica ${rank}, worker ${a.worker}${dup ? ', unintended duplicate' : ''}${a.padded ? ', explicit padding' : ''}`}>
                    {dup ? '✕' : a.padded ? '+' : ''}
                    {a.item}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {r.droppedItems.length > 0 && <Callout tone="warn" testId="sh-dropped">{t(c.dropped, { ids: r.droppedItems.join(', ') })}</Callout>}
      <DataTable compact head={['replica', 'world ranks', t(c.sConsumed), 'first ids']} rows={r.perRank.map((as, rank) => [`r${rank}`, Array.from({ length: cfg.tp }, (_, k) => rank * cfg.tp + k).join(', '), num(as.length, 0), as.slice(0, 6).map((a) => a.item).join(' ')])} />
    </LabFrame>
  );
}
