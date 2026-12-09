import { useMemo, type CSSProperties } from 'react';
import { l, num, useT } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { coordOf, gridBatch, GROUP_TRAFFIC, groupLinks, groupsOf, linkSummary, place, type Axis, type Grid, type LinkClass } from '@/engine/parallel';
import { Callout, DataTable, NumField, Rich, Segmented, Stat, Stats } from '@/ui/basic';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  dp: numF(1, 8, 8, true),
  tp: numF(1, 8, 4, true),
  pp: numF(1, 4, 2, true),
  gpn: numF(1, 16, 8, true),
  order: enumF(['tp-pp-dp', 'pp-tp-dp', 'dp-pp-tp'] as const, 'tp-pp-dp'),
  rank: numF(0, 255, 5, true),
  axis: enumF(['tp', 'pp', 'dp'] as const, 'tp'),
  micro: numF(1, 16, 2, true),
  accum: numF(1, 32, 8, true),
  seqLen: numF(128, 8192, 2048, true),
};

const CLS: Record<LinkClass, ReturnType<typeof l>> = {
  none: l('组内只有一个 rank，无通信', 'one rank only, nothing to exchange'),
  intra: l('只走 node 内互联', 'intra-node links only'),
  inter: l('全部跨 node', 'all traffic crosses nodes'),
  mixed: l('node 内 + 跨 node', 'intra-node and inter-node'),
};

const c = {
  title: l('Rank groups 与拓扑：谁和谁通信，走哪条链路', 'Rank groups and topology: who talks to whom, over which links'),
  intro: l('world_size = DP × TP × PP。每个 rank 同时属于一个 TP 组、一个 PP 组和一个 DP 组。选一个 rank 和一种组，看它的成员落在哪些 node 上。', 'world_size = DP × TP × PP. Every rank belongs to one TP group, one PP group and one DP group at once. Pick a rank and a group type and see which nodes its members land on.'),
  gpn: l('每个 node 的 GPU 数 G', 'GPUs per node G'),
  order: l('Rank 编号顺序（最内层的轴）', 'Rank ordering (innermost axis)'),
  oTp: l('TP 最内层', 'TP innermost'),
  oPp: l('PP 最内层', 'PP innermost'),
  oDp: l('DP 最内层', 'DP innermost'),
  orderHint: l('相邻 rank 先沿最内层的轴变化，并按 rank 顺序填满 node。不同框架的约定不同。', 'Consecutive ranks vary along the innermost axis first, and nodes are filled in rank order. Frameworks use different conventions.'),
  rank: l('选中的 rank', 'Selected rank'),
  axis: l('组的类型', 'Group type'),
  micro: l('每个 DP replica 的 micro-batch（sequences）', 'Micro-batch per DP replica (sequences)'),
  accum: l('Gradient accumulation 步数', 'Gradient accumulation steps'),
  seqLen: l('Sequence length（token slots）', 'Sequence length (token slots)'),
  sWorld: l('world_size', 'world_size'),
  sNodes: l('Node 数', 'Nodes'),
  sGroup: l('该组大小', 'Group size'),
  sSpan: l('该组跨越的 node', 'Nodes spanned by the group'),
  sBatch: l('Global batch', 'Global batch'),
  sSlots: l('每 optimizer step 的 token slots', 'Token slots per optimizer step'),
  grid: l('集群（每行一个 node；◆ = 所选组的成员，★ = 选中的 rank；格内为 rank 与 (dp, pp, tp) 坐标）', 'Cluster (one row per node; ◆ = member of the chosen group, ★ = selected rank; each cell shows the rank and its (dp, pp, tp) coordinates)'),
  node: l('node', 'node'),
  linkIntra: l('node 内互联在用', 'intra-node link in use'),
  linkUp: l('上行到 node 间网络', 'uplink to inter-node network'),
  empty: l('空', 'empty'),
  members: l('{axis} 组成员（表格形式）', '{axis} group members (as a table)'),
  mIdx: l('组内序号', 'index in group'),
  mNode: l('node', 'node'),
  mGpu: l('GPU', 'GPU'),
  hops: l('PP 相邻 stage 之间的每一跳', 'Each hop between neighbouring PP stages'),
  hop: l('跳', 'hop'),
  hopLink: l('链路', 'link'),
  intra: l('node 内', 'intra-node'),
  inter: l('跨 node', 'inter-node'),
  allGroups: l('这种配置下的所有组', 'All groups under this configuration'),
  gType: l('组类型', 'group type'),
  gCount: l('组数 × 大小', 'groups × size'),
  gIntra: l('只在 node 内', 'intra-node only'),
  gMixed: l('混合', 'mixed'),
  gInter: l('全部跨 node', 'all inter-node'),
  gWhat: l('通信内容', 'what is exchanged'),
  gWhen: l('频率', 'how often'),
  result: l('rank {r} 的坐标是 (dp {d}, pp {p}, tp {tq})，位于 node {n} 的 GPU {g}。它的 **{AX} 组**有 {size} 个成员：`{members}`，分布在 {span} 个 node 上——**{cls}**。该组交换的是：{what}；{when}。', 'Rank {r} has coordinates (dp {d}, pp {p}, tp {tq}) and sits on node {n}, GPU {g}. Its **{AX} group** has {size} members: `{members}`, spread over {span} node(s) — **{cls}**. The group exchanges: {what}; {when}.'),
  resultAll: l('全部 {count} 个 {AX} 组中：{intra} 个只在 node 内、{mixed} 个混合、{inter} 个全部跨 node。改变“最内层的轴”或 G，这个分布就会变——通信内容没变，变的是它走哪类链路。', 'Of all {count} {AX} groups: {intra} stay inside a node, {mixed} are mixed and {inter} are entirely inter-node. Change the innermost axis or G and this split changes — the traffic is the same, the kind of link it uses is not.'),
  resultBatch: l('Batch 口径：global batch = {micro} × {accum} × DP {dp} = **{gb} sequences**，token slots = {gb} × {seq} = **{slots}**。TP = {tp}、PP = {pp} 没有出现在式子里：这些 rank 在合作处理同一批样本。有效 loss token 还要按 labels / mask 求和，不一定等于 slots。', 'Batch accounting: global batch = {micro} × {accum} × DP {dp} = **{gb} sequences**, token slots = {gb} × {seq} = **{slots}**. TP = {tp} and PP = {pp} do not appear in the formula: those ranks cooperate on the same samples. Valid loss tokens must still be summed from labels and masks and need not equal the slots.'),
  tpWarn: l('TP 组跨 node 了：TP 的通信发生在每一层、每次 forward / backward 的关键路径上，通常最希望它留在 node 内。这里只是指出链路类别，不预测速度。', 'TP groups cross nodes: TP communication sits on the critical path of every layer in every forward and backward pass, so it is usually the traffic one most wants to keep inside a node. This only names the link class; it predicts no speed.'),
  a1: l('Dense、CP = 1 的设备网格：world_size = DP × TP × PP。EP、SP、ZeRO stage 在本模型中不是 world_size 的额外因子。', 'Dense device grid with CP = 1: world_size = DP × TP × PP. EP, SP and ZeRO stages are not extra factors of world_size in this model.'),
  a2: l('rank → (dp, pp, tp) 的编号顺序是本站的约定，可在三种顺序间切换；真实框架各有自己的约定，rank 号不能跨框架直接对应。', 'The rank → (dp, pp, tp) ordering is this site\'s convention, switchable between three orders; real frameworks have their own, and rank numbers do not carry over between them.'),
  a3: l('集群是虚构的：每个 node 有 G 个 GPU、一套 node 内互联和一条到 node 间网络的上行链路，rank 按编号顺序填入。真实集群的互联方式、带宽和布线各不相同，这里不作任何假设。', 'The cluster is fictional: G GPUs per node, one intra-node interconnect and one uplink to an inter-node network per node, filled in rank order. Real clusters differ in interconnect, bandwidth and wiring; nothing is assumed about them here.'),
  a4: l('TP、DP 组的 collective 不假设具体算法，只标出必然涉及的链路类别；PP 是相邻 stage 点对点，所以逐跳分类。示例 64 = 8×4×2 只用来解释 group 与 batch，不是调优后的推荐配置。', 'No algorithm is assumed for the collectives of TP and DP groups; only the link classes that must be involved are marked. PP is point-to-point between neighbouring stages, so it is classified hop by hop. The 64 = 8×4×2 example only explains groups and batches; it is not a tuned recommendation.'),
};

const cellBase: CSSProperties = { fontFamily: 'var(--mono)', fontSize: '0.72rem', lineHeight: 1.25, padding: '4px 3px', borderRadius: 6, background: '#0f141b', color: 'inherit', cursor: 'pointer', textAlign: 'center', minWidth: 0 };

export default function Groups() {
  const t = useT();
  const lab = useLabConfig('e.groups', '/labs/e/groups', SCHEMA);
  const { cfg, set } = lab;
  const grid: Grid = useMemo(() => ({ dp: cfg.dp, tp: cfg.tp, pp: cfg.pp, order: cfg.order }), [cfg.dp, cfg.tp, cfg.pp, cfg.order]);
  const world = cfg.dp * cfg.tp * cfg.pp;
  const rank = Math.min(cfg.rank, world - 1);
  const pl = useMemo(() => place(grid, cfg.gpn), [grid, cfg.gpn]);
  const links = useMemo(() => groupLinks(grid, pl, rank, cfg.axis), [grid, pl, rank, cfg.axis]);
  const summary = useMemo(() => (['tp', 'pp', 'dp'] as Axis[]).map((a) => ({ axis: a, count: groupsOf(grid, a).length, s: linkSummary(grid, pl, a) })), [grid, pl]);
  const batch = useMemo(() => gridBatch(grid, { microBatch: cfg.micro, accumulation: cfg.accum, seqLen: cfg.seqLen }), [grid, cfg.micro, cfg.accum, cfg.seqLen]);
  const me = pl.slots[rank];
  const co = coordOf(grid, rank);
  const memberIdx = new Map(links.members.map((m, i) => [m, i]));
  const AX = cfg.axis.toUpperCase();
  const cur = summary.find((s) => s.axis === cfg.axis)!;
  const tpCross = summary[0].s.inter + summary[0].s.mixed > 0;
  const myGroups = (['tp', 'pp', 'dp'] as Axis[]).map((a) => groupLinks(grid, pl, rank, a));

  return (
    <LabFrame
      id="e.groups"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      controls={
        <>
          <NumField label="DP" value={cfg.dp} min={1} max={8} onChange={(v) => set({ dp: v })} testId="grp-dp" />
          <NumField label="TP" value={cfg.tp} min={1} max={8} onChange={(v) => set({ tp: v })} testId="grp-tp" />
          <NumField label="PP" value={cfg.pp} min={1} max={4} onChange={(v) => set({ pp: v })} testId="grp-pp" />
          <NumField label={t(c.gpn)} value={cfg.gpn} min={1} max={16} onChange={(v) => set({ gpn: v })} testId="grp-gpn" />
          <Segmented label={t(c.order)} value={cfg.order} onChange={(v) => set({ order: v })} testId="grp-order" hint={t(c.orderHint)} options={[{ value: 'tp-pp-dp', label: t(c.oTp) }, { value: 'pp-tp-dp', label: t(c.oPp) }, { value: 'dp-pp-tp', label: t(c.oDp) }]} />
          <Segmented label={t(c.axis)} value={cfg.axis} onChange={(v) => set({ axis: v })} testId="grp-axis" options={[{ value: 'tp', label: 'TP' }, { value: 'pp', label: 'PP' }, { value: 'dp', label: 'DP' }]} />
          <NumField label={t(c.rank)} value={rank} min={0} max={world - 1} onChange={(v) => set({ rank: v })} testId="grp-rank" />
          <NumField label={t(c.micro)} value={cfg.micro} min={1} max={16} onChange={(v) => set({ micro: v })} testId="grp-micro" />
          <NumField label={t(c.accum)} value={cfg.accum} min={1} max={32} onChange={(v) => set({ accum: v })} testId="grp-accum" />
          <NumField label={t(c.seqLen)} value={cfg.seqLen} min={128} max={8192} step={128} onChange={(v) => set({ seqLen: v })} testId="grp-seqlen" />
        </>
      }
      inspector={
        <>
          <KV
            rows={[
              ['rank', String(rank)],
              ['node / GPU', `node ${me.node} · GPU ${me.gpu}`],
              ['(dp, pp, tp)', `(${co.dp}, ${co.pp}, ${co.tp})`],
              ...myGroups.map((g): [string, string] => [`${g.axis.toUpperCase()} group`, `{${g.members.join(', ')}} — ${t(CLS[g.cls])}`]),
            ]}
          />
          <p className="muted" style={{ marginTop: 10 }}>
            <Rich s={GROUP_TRAFFIC[cfg.axis].pattern} />
          </p>
        </>
      }
      result={
        <>
          <p data-testid="grp-result">
            <Rich
              s={c.result}
              vars={{ r: rank, d: co.dp, p: co.pp, tq: co.tp, n: me.node, g: me.gpu, AX, size: links.members.length, members: links.members.join(', '), span: links.nodes.length, cls: t(CLS[links.cls]), what: t(GROUP_TRAFFIC[cfg.axis].what), when: t(GROUP_TRAFFIC[cfg.axis].when) }}
            />
          </p>
          <p>
            <Rich s={c.resultAll} vars={{ count: cur.count, AX, intra: cur.s.intra, mixed: cur.s.mixed, inter: cur.s.inter }} />
          </p>
          <p>
            <Rich s={c.resultBatch} vars={{ micro: cfg.micro, accum: cfg.accum, dp: cfg.dp, tp: cfg.tp, pp: cfg.pp, gb: num(batch.globalBatchSequences, 0), seq: cfg.seqLen, slots: num(batch.tokenSlotsPerOptimizerStep, 0) }} />
          </p>
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sWorld)} value={batch.worldSize} note={`${cfg.dp} × ${cfg.tp} × ${cfg.pp}`} testId="grp-world" />
        <Stat label={t(c.sNodes)} value={pl.nodes} testId="grp-nodes" />
        <Stat label={t(c.sGroup)} value={links.members.length} note={AX} testId="grp-size" />
        <Stat label={t(c.sSpan)} value={links.nodes.length} note={t(CLS[links.cls])} tone={links.cls === 'intra' ? 'good' : links.cls === 'none' ? undefined : 'warn'} testId="grp-span" />
        <Stat label={t(c.sBatch)} value={num(batch.globalBatchSequences, 0)} unit="seq" testId="grp-batch" />
        <Stat label={t(c.sSlots)} value={num(batch.tokenSlotsPerOptimizerStep, 0)} testId="grp-slots" />
      </Stats>

      <h4>{t(c.grid)}</h4>
      <div style={{ maxHeight: 520, overflow: 'auto', marginBottom: 12 }} data-testid="grp-grid" role="group" aria-label={t(c.grid)}>
        {Array.from({ length: pl.nodes }, (_, n) => {
          const intra = links.intraNodes.includes(n);
          const up = links.uplinkNodes.includes(n);
          return (
            <div key={n} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: '0.78rem', marginBottom: 3 }}>
                <span className="muted" style={{ fontSize: '0.8rem' }}>{`${t(c.node)} ${n}`}</span>
                {intra && <span className="pill" style={{ background: 'transparent', borderColor: 'var(--k-comm)' }}>{`◆ ${t(c.linkIntra)}`}</span>}
                {up && <span className="pill" style={{ background: 'transparent', borderColor: 'var(--k-comm)', borderStyle: 'double', borderWidth: 3 }}>{`⇅ ${t(c.linkUp)}`}</span>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cfg.gpn}, minmax(44px, 1fr))`, minWidth: cfg.gpn * 48, gap: 4, padding: 4, borderRadius: 8, border: `2px ${intra ? 'solid var(--k-comm)' : 'dashed var(--lab-line)'}` }}>
                {Array.from({ length: cfg.gpn }, (_, g) => {
                  const r = n * cfg.gpn + g;
                  if (r >= world)
                    return (
                      <span key={g} style={{ ...cellBase, cursor: 'default', opacity: 0.35, border: '1px dashed var(--lab-line)' }}>
                        {t(c.empty)}
                      </span>
                    );
                  const s = pl.slots[r];
                  const mi = memberIdx.get(r);
                  const isMember = mi !== undefined;
                  const isSel = r === rank;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => set({ rank: r })}
                      aria-pressed={isSel}
                      aria-label={`rank ${r}, node ${n} GPU ${g}, dp ${s.coord.dp} pp ${s.coord.pp} tp ${s.coord.tp}${isMember ? `, ${AX} group member ${mi}` : ''}`}
                      data-testid={`grp-cell-${r}`}
                      data-member={isMember ? '1' : '0'}
                      style={{ ...cellBase, border: isMember ? '2px solid var(--k-comm)' : '1px solid var(--lab-line)', outline: isSel ? '2px solid #fff' : undefined, opacity: isMember ? 1 : 0.62, fontWeight: isMember ? 650 : 400 }}
                    >
                      <span style={{ display: 'block' }}>
                        {isSel ? '★ ' : isMember ? <span style={{ color: 'var(--k-comm)' }}>◆ </span> : ''}
                        {`r${r}`}
                      </span>
                      <span style={{ display: 'block' }} className={isMember ? undefined : 'muted'}>{`${s.coord.dp},${s.coord.pp},${s.coord.tp}`}</span>
                      <span style={{ display: 'block', minHeight: '1.25em', color: 'var(--k-comm)' }}>{isMember ? `${AX}·${mi}` : ''}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {cfg.axis === 'tp' && tpCross && <Callout tone="warn" testId="grp-tp-warn">{t(c.tpWarn)}</Callout>}

      <DataTable
        compact
        caption={t(c.members, { axis: AX })}
        head={[t(c.mIdx), 'rank', t(c.mNode), t(c.mGpu), '(dp, pp, tp)']}
        rows={links.members.map((m, i) => {
          const s = pl.slots[m];
          return [`${AX}·${i}`, `${m}${m === rank ? ' ★' : ''}`, s.node, s.gpu, `(${s.coord.dp}, ${s.coord.pp}, ${s.coord.tp})`];
        })}
      />
      {cfg.axis === 'pp' && links.hops.length > 0 && <DataTable compact caption={t(c.hops)} head={[t(c.hop), t(c.hopLink)]} rows={links.hops.map((h) => [`rank ${h.from} → rank ${h.to}`, t(h.link === 'intra' ? c.intra : c.inter)])} />}
      <DataTable
        compact
        caption={t(c.allGroups)}
        head={[t(c.gType), t(c.gCount), t(c.gIntra), t(c.gMixed), t(c.gInter), t(c.gWhat), t(c.gWhen)]}
        rows={summary.map((s) => [s.axis.toUpperCase(), `${s.count} × ${grid[s.axis]}`, s.s.intra, s.s.mixed, s.s.inter, t(GROUP_TRAFFIC[s.axis].what), t(GROUP_TRAFFIC[s.axis].when)])}
      />
    </LabFrame>
  );
}
