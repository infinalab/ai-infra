import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';

export const panels: PanelDef[] = [
  {
    id: 'e.collectives',
    lab: 'e',
    slug: 'collectives',
    title: l('Collectives：小数组上的 AllReduce / AllGather / ReduceScatter', 'Collectives: AllReduce / AllGather / ReduceScatter on small arrays'),
    blurb: l('四个 rank、可编辑的小数组：先看正确数值，再逐步执行 ring；对比 sum 与 mean、不等 token 的 loss、迟到的 rank 和 bucket overlap。', 'Four ranks with small editable arrays: correct numbers first, then the ring step by step; compare sum and mean, uneven-token loss, a late rank and bucket overlap.'),
    load: () => import('./Collectives'),
  },
  {
    id: 'e.groups',
    lab: 'e',
    slug: 'groups',
    title: l('Rank groups 与拓扑', 'Rank groups and topology'),
    blurb: l('DP × TP × PP 设备网格：每个 rank 的坐标、它的三个组、成员落在哪些 node、通信走 node 内还是跨 node，以及 batch 口径。', 'The DP × TP × PP device grid: each rank\'s coordinates, its three groups, which nodes the members land on, intra- or inter-node traffic, and batch accounting.'),
    load: () => import('./Groups'),
  },
  {
    id: 'e.strategies',
    lab: 'e',
    slug: 'strategies',
    title: l('并行策略对照', 'Parallelism strategies compared'),
    blurb: l('DP、ZeRO / FSDP、TP、PP、CP、SP、EP：切什么、复制什么、通信什么、平时存什么、计算时取什么。', 'DP, ZeRO / FSDP, TP, PP, CP, SP, EP: what is split, replicated, communicated, stored at rest and fetched for computation.'),
    load: () => import('./Strategies'),
  },
];
