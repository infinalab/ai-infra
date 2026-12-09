/**
 * Device grid, process groups and placement for the dense, CP = 1 teaching model.
 *
 *   world_size = DP × TP × PP
 *
 * Every rank has one coordinate per axis (dp, pp, tp). A process group of a type is the set of ranks that
 * differ only along that axis. The rank → coordinate ordering used here is a documented convention of this
 * site; frameworks order their grids differently, so never assume a rank number means the same thing in
 * two code bases.
 *
 * The cluster is fictional: `gpusPerNode` GPUs per node, one intra-node interconnect per node and one
 * uplink per node into a shared inter-node network. No statement is made about any real machine.
 */
import type { L } from '@/app/i18n';
import { batchMath, type BatchMath } from './mix';

const l = (zh: string, en: string): L => ({ zh, en });

export type Axis = 'dp' | 'tp' | 'pp';
export const AXES: readonly Axis[] = ['dp', 'pp', 'tp'];

/**
 * Rank ordering: axes listed from the fastest-varying (innermost) to the slowest-varying (outermost).
 * 'tp-pp-dp' means rank = tp + TP·(pp + PP·dp): consecutive ranks first walk a TP group.
 */
export type Order = 'tp-pp-dp' | 'tp-dp-pp' | 'pp-tp-dp' | 'pp-dp-tp' | 'dp-tp-pp' | 'dp-pp-tp';
export const ORDERS: readonly Order[] = ['tp-pp-dp', 'tp-dp-pp', 'pp-tp-dp', 'pp-dp-tp', 'dp-tp-pp', 'dp-pp-tp'];
export const DEFAULT_ORDER: Order = 'tp-pp-dp';

export const MAX_WORLD = 512;

export interface Grid {
  dp: number;
  tp: number;
  pp: number;
  order?: Order;
}
export interface Coord {
  dp: number;
  pp: number;
  tp: number;
}

const axesOf = (order: Order): Axis[] => order.split('-') as Axis[];

function check(g: Grid): { order: Order; world: number } {
  for (const a of AXES) if (!Number.isInteger(g[a]) || g[a] < 1 || g[a] > 64) throw new RangeError(`${a.toUpperCase()} must be an integer in 1..64`);
  const world = g.dp * g.tp * g.pp;
  if (world > MAX_WORLD) throw new RangeError(`world_size ${world} exceeds the supported ${MAX_WORLD}`);
  const order = g.order ?? DEFAULT_ORDER;
  if (!ORDERS.includes(order)) throw new RangeError(`unknown order ${String(order)}`);
  return { order, world };
}

/** world_size = DP × TP × PP (dense, CP = 1). */
export function worldSize(g: Grid): number {
  return check(g).world;
}

/** Coordinates of a rank under the grid's ordering convention. */
export function coordOf(g: Grid, rank: number): Coord {
  const { order, world } = check(g);
  if (!Number.isInteger(rank) || rank < 0 || rank >= world) throw new RangeError(`rank ${rank} outside 0..${world - 1}`);
  const out: Coord = { dp: 0, pp: 0, tp: 0 };
  let rest = rank;
  for (const a of axesOf(order)) {
    out[a] = rest % g[a];
    rest = Math.floor(rest / g[a]);
  }
  return out;
}

/** Inverse of `coordOf`. */
export function rankOf(g: Grid, c: Coord): number {
  const { order } = check(g);
  let rank = 0;
  let stride = 1;
  for (const a of axesOf(order)) {
    if (!Number.isInteger(c[a]) || c[a] < 0 || c[a] >= g[a]) throw new RangeError(`${a} coordinate ${c[a]} outside 0..${g[a] - 1}`);
    rank += c[a] * stride;
    stride *= g[a];
  }
  return rank;
}

/** Members of the group of type `axis` that contains `rank`, ordered by their coordinate along `axis`. */
export function groupOf(g: Grid, rank: number, axis: Axis): number[] {
  const c = coordOf(g, rank);
  return Array.from({ length: g[axis] }, (_, i) => rankOf(g, { ...c, [axis]: i }));
}

/** All groups of one type. They partition the world: world_size / size(axis) groups of size(axis) ranks. */
export function groupsOf(g: Grid, axis: Axis): number[][] {
  const { world } = check(g);
  const seen = new Set<number>();
  const out: number[][] = [];
  for (let r = 0; r < world; r++) {
    if (seen.has(r)) continue;
    const members = groupOf(g, r, axis);
    for (const m of members) seen.add(m);
    out.push(members);
  }
  return out;
}

/** What a group of each type exchanges, and how often, in the dense decoder-only main line. */
export const GROUP_TRAFFIC: Record<Axis, { what: L; when: L; pattern: L }> = {
  tp: {
    what: l('层内的 activations / 部分结果（以及 backward 中对应的梯度）', 'Activations and partial results inside a layer (and the matching gradients in backward)'),
    when: l('每次 forward 和 backward、每个被分片的层都发生', 'In every forward and backward pass, for every sharded layer'),
    pattern: l('组内 collective（所有成员一起）', 'A collective among all members'),
  },
  pp: {
    what: l('相邻 stage 之间的边界 activations（forward）与边界梯度（backward）', 'Boundary activations (forward) and boundary gradients (backward) between neighbouring stages'),
    when: l('每个 micro-batch 经过 stage 边界时', 'Whenever a micro-batch crosses a stage boundary'),
    pattern: l('相邻 stage 之间点对点', 'Point-to-point between neighbouring stages'),
  },
  dp: {
    what: l('梯度（DDP 风格），或分片的参数 / 梯度（ZeRO / FSDP 风格）', 'Gradients (DDP style), or sharded parameters and gradients (ZeRO / FSDP style)'),
    when: l('每个 optimizer step 一次；分片模式下还包括计算前后的 gather / scatter', 'Once per optimizer step; with sharding also the gather / scatter around computation'),
    pattern: l('组内 collective（所有成员一起）', 'A collective among all members'),
  },
};

// ---------------------------------------------------------------------------------------------
// Placement on a fictional cluster
// ---------------------------------------------------------------------------------------------

export interface Slot {
  rank: number;
  node: number;
  /** GPU index inside the node. */
  gpu: number;
  coord: Coord;
}

export interface Placement {
  gpusPerNode: number;
  nodes: number;
  slots: Slot[];
  /** GPUs left empty on the last node. */
  unusedGpus: number;
}

/**
 * Place ranks on nodes in rank order: rank r runs on node ⌊r / G⌋, GPU r mod G. Combined with the rank
 * ordering this decides which axis stays inside a node: with 'tp-pp-dp' a TP group occupies TP consecutive
 * ranks, so it stays on one node whenever G is a multiple of TP.
 * @param gpusPerNode G, GPUs per node (1..64)
 */
export function place(g: Grid, gpusPerNode: number): Placement {
  const { world } = check(g);
  if (!Number.isInteger(gpusPerNode) || gpusPerNode < 1 || gpusPerNode > 64) throw new RangeError('gpusPerNode must be an integer in 1..64');
  const slots = Array.from({ length: world }, (_, rank): Slot => ({ rank, node: Math.floor(rank / gpusPerNode), gpu: rank % gpusPerNode, coord: coordOf(g, rank) }));
  const nodes = Math.ceil(world / gpusPerNode);
  return { gpusPerNode, nodes, slots, unusedGpus: nodes * gpusPerNode - world };
}

export type LinkClass = 'none' | 'intra' | 'inter' | 'mixed';

export interface Hop {
  from: number;
  to: number;
  link: 'intra' | 'inter';
}

export interface GroupLinks {
  axis: Axis;
  members: number[];
  /** Distinct nodes the members sit on, ascending. */
  nodes: number[];
  /**
   * 'none': a group of one rank has nothing to exchange. 'intra': all members on one node.
   * 'inter': every member on a different node. 'mixed': some members share a node, but the group spans nodes.
   */
  cls: LinkClass;
  /** Nodes whose intra-node interconnect carries traffic of this group (≥ 2 members on the node). */
  intraNodes: number[];
  /** Nodes whose uplink to the inter-node network carries traffic of this group. */
  uplinkNodes: number[];
  /** For PP only: the neighbour-to-neighbour hops along the stage chain. Empty for collectives (TP, DP). */
  hops: Hop[];
}

/**
 * Which links the traffic of one group uses under a placement. For the collectives of TP and DP groups no
 * algorithm is assumed: the model only says which link types must be involved. For PP the traffic is
 * point-to-point between neighbouring stages, so each hop is classified individually.
 */
export function groupLinks(g: Grid, placement: Placement, rank: number, axis: Axis): GroupLinks {
  const members = groupOf(g, rank, axis);
  const nodeOf = (r: number) => placement.slots[r].node;
  const perNode = new Map<number, number>();
  for (const m of members) perNode.set(nodeOf(m), (perNode.get(nodeOf(m)) ?? 0) + 1);
  const nodes = [...perNode.keys()].sort((a, b) => a - b);
  const hops: Hop[] = [];
  if (axis === 'pp') for (let i = 0; i + 1 < members.length; i++) hops.push({ from: members[i], to: members[i + 1], link: nodeOf(members[i]) === nodeOf(members[i + 1]) ? 'intra' : 'inter' });
  let intraNodes: number[];
  let uplinkNodes: number[];
  if (axis === 'pp') {
    intraNodes = [...new Set(hops.filter((h) => h.link === 'intra').map((h) => nodeOf(h.from)))].sort((a, b) => a - b);
    uplinkNodes = [...new Set(hops.filter((h) => h.link === 'inter').flatMap((h) => [nodeOf(h.from), nodeOf(h.to)]))].sort((a, b) => a - b);
  } else {
    intraNodes = nodes.filter((n) => (perNode.get(n) ?? 0) >= 2);
    uplinkNodes = nodes.length >= 2 ? nodes : [];
  }
  const cls: LinkClass = members.length < 2 ? 'none' : nodes.length === 1 ? 'intra' : intraNodes.length === 0 ? 'inter' : 'mixed';
  return { axis, members, nodes, cls, intraNodes, uplinkNodes, hops };
}

/** How many groups of a type fall into each link class under a placement. */
export function linkSummary(g: Grid, placement: Placement, axis: Axis): Record<LinkClass, number> {
  const out: Record<LinkClass, number> = { none: 0, intra: 0, inter: 0, mixed: 0 };
  for (const members of groupsOf(g, axis)) out[groupLinks(g, placement, members[0], axis).cls]++;
  return out;
}

/**
 * Batch arithmetic for a grid (see `batchMath` in engine/mix.ts): the global batch counts DP replicas only;
 * TP and PP ranks cooperate on the same samples.
 * @param p.microBatch sequences per DP replica per micro-batch
 * @param p.accumulation gradient-accumulation steps per optimizer step
 * @param p.seqLen token slots per sequence
 */
export function gridBatch(g: Grid, p: { microBatch: number; accumulation: number; seqLen: number }): BatchMath {
  check(g);
  return batchMath({ dp: g.dp, tp: g.tp, pp: g.pp, ...p });
}

// ---------------------------------------------------------------------------------------------
// Strategy table
// ---------------------------------------------------------------------------------------------

export type StrategyId = 'dp' | 'zero' | 'tp' | 'pp' | 'cp' | 'sp' | 'ep';

/**
 * How a strategy relates to world_size in THIS site's model.
 * 'factor': an axis of the dense CP = 1 grid (DP, TP, PP).
 * 'grid-extension': needs its own explicitly defined device-grid axis before it can be multiplied in (CP).
 * 'not-a-factor': changes what existing ranks store or exchange; it does not add ranks by itself.
 */
export type WorldRole = 'factor' | 'grid-extension' | 'not-a-factor';

export interface Strategy {
  id: StrategyId;
  name: string;
  split: L;
  replicated: L;
  communicated: L;
  memory: L;
  cost: L;
  /** What a device holds between computations. */
  atRest: L;
  /** What a device additionally obtains for a computation, and what is left afterwards. */
  gathered: L;
  world: WorldRole;
  worldNote: L;
  /** Source ids in content/sources.ts that support the row. */
  sources: string[];
}

export const STRATEGIES: Strategy[] = [
  {
    id: 'dp',
    name: 'Data Parallel (DDP-style)',
    split: l('batch：每个 DP replica 处理不同的样本', 'The batch: each DP replica processes different samples'),
    replicated: l('完整模型、梯度与 optimizer state，每个 replica 一份', 'The full model, gradients and optimizer state, one copy per replica'),
    communicated: l('每个 optimizer step 的梯度（AllReduce，bucket 为单位）', 'Gradients once per optimizer step (AllReduce, bucket by bucket)'),
    memory: l('不减少单卡模型状态；只把样本分摊到更多设备', 'None for model state; it only spreads samples over more devices'),
    cost: l('梯度通信量与模型大小成正比；global batch 随 DP 变大，优化行为随之改变', 'Gradient traffic proportional to model size; the global batch grows with DP, which changes optimisation behaviour'),
    atRest: l('完整参数 + 完整 optimizer state', 'Full parameters + full optimizer state'),
    gathered: l('无需取回任何东西；backward 后本地有完整梯度，AllReduce 后仍是完整梯度', 'Nothing to fetch; after backward there is a full local gradient, and still a full gradient after AllReduce'),
    world: 'factor',
    worldNote: l('DP 是设备网格的一个轴，也是唯一让独立样本数变多的轴。', 'DP is an axis of the device grid, and the only one that multiplies the number of independent samples.'),
    sources: ['ddp', 'megatron'],
  },
  {
    id: 'zero',
    name: 'ZeRO / FSDP',
    split: l('模型状态本身：optimizer state（stage 1）、再加梯度（stage 2）、再加参数（stage 3 / FSDP），沿 DP 组分片', 'Model state itself: optimizer state (stage 1), plus gradients (stage 2), plus parameters (stage 3 / FSDP), sharded across the DP group'),
    replicated: l('计算仍是每个 replica 跑完整的 forward / backward；未被分片的状态仍然每卡一份', 'Computation is still a full forward / backward per replica; state that is not sharded remains one copy per device'),
    communicated: l('计算前 all-gather 参数分片，计算后 reduce-scatter 梯度；通信对象是参数和梯度，不是层内 activations', 'All-gather parameter shards before computing, reduce-scatter gradients afterwards; the payload is parameters and gradients, not in-layer activations'),
    memory: l('持久的模型状态（参数、梯度、optimizer state）', 'Persistent model state (parameters, gradients, optimizer state)'),
    cost: l('每步多出参数的 gather 通信；gather 期间有完整参数的临时内存峰值；activation 内存不变', 'Extra parameter-gather traffic every step; a transient peak while full parameters are materialised; activation memory is unchanged'),
    atRest: l('每个 rank 只存 1/D 的被分片状态', 'Each rank stores 1/D of the sharded state'),
    gathered: l('计算某个单元前取回它的完整参数；算完释放，只留下自己的 1/D 梯度分片', 'Fetch the full parameters of a unit before computing it; free them afterwards and keep only its own 1/D gradient shard'),
    world: 'not-a-factor',
    worldNote: l('ZeRO stage 改变的是 DP 组内“谁存什么”，不增加 rank：world_size 不乘以 stage。', 'A ZeRO stage changes who stores what inside the DP group; it adds no ranks, so world_size is not multiplied by it.'),
    sources: ['fsdp2', 'deepspeed-zero', 'playbook'],
  },
  {
    id: 'tp',
    name: 'Tensor Parallel',
    split: l('单个层内部的张量 / 算子（例如把权重矩阵按列或按行分给 TP 组成员）', 'Tensors and operators inside one layer (for example a weight matrix split by columns or rows across the TP group)'),
    replicated: l('同一批样本：TP 组的所有 rank 共同计算同一个 DP replica 的样本', 'The same samples: all ranks of a TP group compute one DP replica\'s samples together'),
    communicated: l('层内的 activations / 部分结果，每层、每次 forward 和 backward', 'Activations and partial results inside layers, per layer, in every forward and backward'),
    memory: l('被分片层的权重、梯度、optimizer state，以及部分 activations', 'Weights, gradients and optimizer state of the sharded layers, and part of the activations'),
    cost: l('通信位于计算的关键路径上，频率高、难以与计算重叠；对组内链路的延迟和带宽敏感', 'Communication sits on the critical path, happens often and is hard to overlap with compute; sensitive to latency and bandwidth inside the group'),
    atRest: l('每个 rank 永久持有被分片层的 1/TP', 'Each rank permanently holds 1/TP of the sharded layers'),
    gathered: l('不会把完整权重取到一张卡上；交换的是计算中间结果', 'Full weights are never gathered on one device; what is exchanged is intermediate results'),
    world: 'factor',
    worldNote: l('TP 是设备网格的一个轴，但不增加独立样本数。', 'TP is an axis of the device grid but does not add independent samples.'),
    sources: ['megatron', 'playbook'],
  },
  {
    id: 'pp',
    name: 'Pipeline Parallel',
    split: l('模型的层按深度分成若干 stage，每个 stage 在不同 rank 上', 'The model\'s layers by depth into stages, each on different ranks'),
    replicated: l('没有复制：每一层只在一个 stage 上；micro-batch 依次流过各 stage', 'Nothing: each layer lives on one stage; micro-batches flow through the stages in turn'),
    communicated: l('stage 边界的 activations（forward）与梯度（backward），点对点', 'Activations (forward) and gradients (backward) at stage boundaries, point-to-point'),
    memory: l('每卡只放一部分层的参数与其状态', 'Each device holds the parameters and state of only some layers'),
    cost: l('需要调度：填充与排空阶段 stage 空闲（bubble）；在途 micro-batch 的 activations 需要保留', 'Needs a schedule: stages idle during fill and drain (the bubble); activations of in-flight micro-batches must be kept'),
    atRest: l('本 stage 的层的完整参数', 'Full parameters of this stage\'s layers'),
    gathered: l('只收发边界张量；不取回其他 stage 的参数', 'Only boundary tensors are sent and received; other stages\' parameters are never fetched'),
    world: 'factor',
    worldNote: l('PP 是设备网格的一个轴，但不增加独立样本数。', 'PP is an axis of the device grid but does not add independent samples.'),
    sources: ['megatron', 'gpipe', 'playbook'],
  },
  {
    id: 'cp',
    name: 'Context Parallel',
    split: l('长序列的上下文（sequence）维度：整个模型里每个 rank 处理序列的一段', 'The context (sequence) dimension of long sequences: across the whole model each rank handles one segment'),
    replicated: l('模型参数', 'Model parameters'),
    communicated: l('attention 需要的跨段信息（例如其他段的 key / value）', 'The cross-segment information attention needs (for example other segments\' keys and values)'),
    memory: l('随序列长度增长的 activations', 'Activations that grow with sequence length'),
    cost: l('每个 attention 层都要交换信息；因果 mask 下各段负载不一定均衡', 'Information exchange in every attention layer; under a causal mask the segments are not necessarily balanced'),
    atRest: l('完整参数；序列的 1/CP 段的 activations', 'Full parameters; activations for 1/CP of the sequence'),
    gathered: l('attention 时取得其他段的必要张量', 'Obtains the needed tensors of the other segments during attention'),
    world: 'grid-extension',
    worldNote: l('本站核心模型固定 CP = 1。引入 CP 必须先明确扩展后的设备网格，再谈 world_size。', 'The core model here fixes CP = 1. Adding CP requires an explicitly defined extended device grid before world_size is discussed.'),
    sources: ['megatron', 'playbook'],
  },
  {
    id: 'sp',
    name: 'Sequence Parallelism (Megatron-style)',
    split: l('TP 未覆盖区域（LayerNorm、Dropout）的 activations，沿 sequence 维度分给 TP 组成员', 'Activations in the regions TP does not cover (LayerNorm, Dropout), split along the sequence dimension across the TP group'),
    replicated: l('与 TP 相同；它复用 TP 组，不建立新的组', 'Same as TP; it reuses the TP group and creates no new group'),
    communicated: l('进出 TP 区域时的 gather / scatter，替换原有的 TP 通信', 'Gather / scatter when entering and leaving the TP regions, in place of the plain TP communication'),
    memory: l('LayerNorm / Dropout 处的 activation 内存', 'Activation memory at LayerNorm / Dropout'),
    cost: l('与 TP 紧耦合，只能在有 TP 时使用', 'Tightly coupled to TP; only meaningful when TP is in use'),
    atRest: l('与 TP 相同', 'Same as TP'),
    gathered: l('在 TP 区域入口取得完整序列的 activations，出口重新按序列分片', 'Obtains full-sequence activations at the entry of a TP region and re-shards by sequence at the exit'),
    world: 'not-a-factor',
    worldNote: l('SP 是 TP 组内的一种做法，不是新的轴；不要和 CP 混为一谈。', 'SP is a technique inside the TP group, not a new axis; do not confuse it with CP.'),
    sources: ['megatron', 'playbook'],
  },
  {
    id: 'ep',
    name: 'Expert Parallel (MoE)',
    split: l('MoE 层的 experts：不同 rank 持有不同的 expert', 'The experts of MoE layers: different ranks hold different experts'),
    replicated: l('非 expert 的层', 'The non-expert layers'),
    communicated: l('token dispatch：把 token 送到其被路由到的 expert 所在 rank，再把结果送回', 'Token dispatch: tokens are sent to the rank holding the expert they were routed to, and results are sent back'),
    memory: l('expert 参数及其状态', 'Expert parameters and their state'),
    cost: l('流量取决于路由结果，可能不均衡；属于 MoE 拓展，不在 dense 主线内', 'Traffic depends on routing and can be unbalanced; an MoE extension outside the dense main line'),
    atRest: l('本 rank 的 experts + 共享层', 'This rank\'s experts + the shared layers'),
    gathered: l('收到路由给本地 experts 的 token，算完送回', 'Receives the tokens routed to its local experts and returns the results'),
    world: 'not-a-factor',
    worldNote: l('Megatron 文档自己的约定写作 Total GPUs = TP × PP × CP × EP × DP，但该页没有说明 EP 与 DP 的关系，且其自身一个示例行与该乘积不符；本站因此不把 EP 当作可无条件相乘的因子。', 'Megatron\'s guide writes Total GPUs = TP × PP × CP × EP × DP as its own convention, but the page does not explain how EP relates to DP and one of its own example rows does not satisfy the product; this site therefore does not treat EP as a factor that can always be multiplied in.'),
    sources: ['megatron'],
  },
];

export const strategyById = (id: StrategyId): Strategy => STRATEGIES.find((s) => s.id === id)!;

export interface Residency {
  /** Fraction of the strategy's target state a device holds between computations. */
  atRest: number;
  /** Fraction it holds while computing the unit in question. */
  duringCompute: number;
  /** Fraction left afterwards. */
  afterCompute: number;
  /** What "the state" means for this strategy. */
  subject: L;
}

/**
 * Per-device share of the state a strategy targets, for a group of `degree` devices, before / during /
 * after computing one unit. Idealised: equal shards, no padding, no buffers.
 * @param degree group size along the strategy's axis (1..1024)
 */
export function residency(id: StrategyId, degree: number): Residency {
  if (!Number.isInteger(degree) || degree < 1 || degree > 1024) throw new RangeError('degree must be an integer in 1..1024');
  const f = 1 / degree;
  switch (id) {
    case 'dp':
      return { atRest: 1, duringCompute: 1, afterCompute: 1, subject: l('模型参数', 'model parameters') };
    case 'zero':
      return { atRest: f, duringCompute: 1, afterCompute: f, subject: l('当前计算单元的参数（fully sharded / stage 3）', 'parameters of the unit being computed (fully sharded / stage 3)') };
    case 'tp':
      return { atRest: f, duringCompute: f, afterCompute: f, subject: l('被分片层的权重', 'weights of the sharded layers') };
    case 'pp':
      return { atRest: f, duringCompute: f, afterCompute: f, subject: l('模型的层（各 stage 层数均衡时）', 'the model\'s layers (with balanced stages)') };
    case 'cp':
      return { atRest: f, duringCompute: f, afterCompute: f, subject: l('沿序列维度的 activations（参数仍是完整一份）', 'activations along the sequence dimension (parameters stay full)') };
    case 'sp':
      return { atRest: f, duringCompute: 1, afterCompute: f, subject: l('LayerNorm / Dropout 区域的 activations；进入 TP 区域时为完整序列', 'activations in the LayerNorm / Dropout regions; full sequence when entering a TP region') };
    case 'ep':
      return { atRest: f, duringCompute: f, afterCompute: f, subject: l('expert 参数（共享层仍是完整一份）', 'expert parameters (shared layers stay full)') };
  }
}
