import { useMemo } from 'react';
import { l, pct, useT } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { residency, STRATEGIES, strategyById, type WorldRole } from '@/engine/parallel';
import { Callout, DataTable, NumField, Rich, Segmented } from '@/ui/basic';
import { Bars } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  strategy: enumF(['dp', 'zero', 'tp', 'pp', 'cp', 'sp', 'ep'] as const, 'dp'),
  degree: numF(1, 16, 4, true),
};

const ROLE: Record<WorldRole, ReturnType<typeof l>> = {
  factor: l('是：设备网格的一个轴', 'yes: an axis of the device grid'),
  'grid-extension': l('需要先定义扩展后的设备网格（本站核心模型 CP = 1）', 'only after an extended device grid is defined (CP = 1 in the core model)'),
  'not-a-factor': l('否：不单独增加 rank', 'no: adds no ranks by itself'),
};

const c = {
  title: l('并行策略对照：切什么、复制什么、通信什么', 'Parallelism strategies compared: what is split, replicated, communicated'),
  intro: l('选一种策略，看一个设备在“平时、计算时、计算后”各持有多少目标状态，以及它为此要通信什么。', 'Pick a strategy and see how much of its target state one device holds at rest, during computation and afterwards, and what it must communicate for that.'),
  strategy: l('策略', 'Strategy'),
  degree: l('该策略的组大小 D', 'Group size D for this strategy'),
  split: l('切什么', 'What is split'),
  replicated: l('复制什么', 'What is replicated'),
  communicated: l('通信什么', 'What is communicated'),
  memory: l('释放哪类内存', 'Which memory it relieves'),
  cost: l('引入的代价', 'Cost it adds'),
  atRest: l('平时存什么', 'Stored at rest'),
  gathered: l('计算前取什么 / 计算后留什么', 'Fetched before / left after computing'),
  world: l('是 world_size 的因子吗', 'A factor of world_size?'),
  bars: l('单个设备持有的份额：{subject}', 'Share held by one device: {subject}'),
  bRest: l('平时', 'at rest'),
  bDuring: l('计算该单元时', 'while computing the unit'),
  bAfter: l('计算后', 'afterwards'),
  all: l('全部策略一览', 'All strategies at a glance'),
  name: l('策略', 'strategy'),
  result: l('**{name}**，D = {d}：一个设备平时持有 {rest} 的{subject}，计算时 {during}，计算后 {after}。{verdict}', '**{name}**, D = {d}: one device holds {rest} of the {subject} at rest, {during} while computing and {after} afterwards. {verdict}'),
  vGather: l('“计算时”高于“平时”：需要的东西是临时取回的，这段峰值内存和取回的通信就是代价。', 'More during computation than at rest: what is needed is fetched temporarily, and that transient peak plus the fetch traffic is the price.'),
  vFlat: l('三者相同：这种策略不需要把目标状态临时取回一张卡上。', 'All three are equal: this strategy never needs to fetch its target state back onto one device.'),
  vFull: l('始终是完整一份：没有为单卡省下这类状态。', 'Always a full copy: no saving of this state per device.'),
  zeroVsTp: l('ZeRO / FSDP 与 TP 平时都只存 1/D，但做法不同：前者计算前把参数 all-gather 成完整的，每个 rank 独立算完整的 forward / backward；后者从不取回完整权重，而是让组内 rank 合作完成同一层的计算，通信的是 activations。', 'ZeRO / FSDP and TP both store 1/D at rest, but differently: the former all-gathers parameters into full ones and every rank computes a full forward / backward on its own; the latter never fetches full weights and instead has the group compute one layer together, exchanging activations.'),
  spVsCp: l('SP 复用 TP 组，只处理 TP 没覆盖的 LayerNorm / Dropout 处的 activations；CP 在整个模型上沿序列维度切分输入，attention 需要跨段交换信息。两者不是一回事。', 'SP reuses the TP group and only handles activations at LayerNorm / Dropout that TP leaves untouched; CP splits the input along the sequence dimension across the whole model, and attention needs cross-segment exchange. They are not the same thing.'),
  a1: l('份额是理想化的：等分、无 padding、无缓冲区。ZeRO / FSDP 一行描述的是 fully sharded（stage 3）下“当前被计算的那个单元”的参数；stage 1 / 2 只分片 optimizer state / 梯度。', 'Shares are idealised: equal shards, no padding, no buffers. The ZeRO / FSDP row describes the parameters of the unit currently being computed under full sharding (stage 3); stages 1 and 2 shard only optimizer state / gradients.'),
  a2: l('表中各行只陈述来源文档记录的事实与一般概念；不比较任何策略在真实硬件上的速度。', 'Each row states only what the cited documents record plus general concepts; no strategy\'s speed on real hardware is compared.'),
  a3: l('EP 属于 MoE 拓展，不在本站 dense decoder-only 主线内；Megatron 文档写有 Total GPUs = TP × PP × CP × EP × DP 的约定，但未说明 EP 与 DP 的关系，本站不把 EP、SP、ZeRO stage 当作 world_size 的独立因子。', 'EP is an MoE extension outside this site\'s dense decoder-only main line; Megatron\'s guide writes Total GPUs = TP × PP × CP × EP × DP as its convention but does not explain how EP relates to DP, and this site does not treat EP, SP or ZeRO stages as independent factors of world_size.'),
};

export default function Strategies() {
  const t = useT();
  const lab = useLabConfig('e.strategies', '/labs/e/strategies', SCHEMA);
  const { cfg, set } = lab;
  const s = strategyById(cfg.strategy);
  const res = useMemo(() => residency(cfg.strategy, cfg.degree), [cfg.strategy, cfg.degree]);
  const verdict = res.duringCompute > res.atRest ? c.vGather : res.atRest === 1 && cfg.degree > 1 ? c.vFull : c.vFlat;
  return (
    <LabFrame
      id="e.strategies"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3]}
      config={lab}
      controls={
        <>
          <Segmented label={t(c.strategy)} value={cfg.strategy} onChange={(v) => set({ strategy: v })} testId="str-pick" options={STRATEGIES.map((x) => ({ value: x.id, label: x.id === 'zero' ? 'ZeRO / FSDP' : x.id.toUpperCase() }))} />
          <NumField label={t(c.degree)} value={cfg.degree} min={1} max={16} onChange={(v) => set({ degree: v })} testId="str-degree" />
        </>
      }
      inspector={
        <KV
          rows={[
            [t(c.atRest), t(s.atRest)],
            [t(c.gathered), t(s.gathered)],
            [t(c.world), t(ROLE[s.world])],
            ['sources', s.sources.join(', ')],
          ]}
        />
      }
      result={
        <>
          <p data-testid="str-result">
            <Rich s={c.result} vars={{ name: s.name, d: cfg.degree, rest: pct(res.atRest), during: pct(res.duringCompute), after: pct(res.afterCompute), subject: t(res.subject), verdict: t(verdict) }} />
          </p>
          <p>
            <Rich s={s.worldNote} />
          </p>
        </>
      }
    >
      <h4>{s.name}</h4>
      <KV
        rows={[
          [t(c.split), t(s.split)],
          [t(c.replicated), t(s.replicated)],
          [t(c.communicated), t(s.communicated)],
          [t(c.memory), t(s.memory)],
          [t(c.cost), t(s.cost)],
        ]}
      />
      <h4 style={{ marginTop: 14 }}>{t(c.bars, { subject: t(res.subject) })}</h4>
      <Bars
        testId="str-bars"
        max={1}
        format={(v) => pct(v)}
        items={[
          { label: t(c.bRest), value: res.atRest, kind: 'data' },
          { label: t(c.bDuring), value: res.duringCompute, kind: res.duringCompute > res.atRest ? 'comm' : 'compute' },
          { label: t(c.bAfter), value: res.afterCompute, kind: 'data' },
        ]}
      />
      {(cfg.strategy === 'zero' || cfg.strategy === 'tp') && <Callout>{t(c.zeroVsTp)}</Callout>}
      {(cfg.strategy === 'sp' || cfg.strategy === 'cp') && <Callout>{t(c.spVsCp)}</Callout>}
      <DataTable compact caption={t(c.all)} head={[t(c.name), t(c.split), t(c.communicated), t(c.memory)]} rows={STRATEGIES.map((x) => [x.name, t(x.split), t(x.communicated), t(x.memory)])} />
    </LabFrame>
  );
}
