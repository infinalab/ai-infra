import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';

export const panels: PanelDef[] = [
  {
    id: 'c.feed',
    lab: 'c',
    slug: 'feed',
    title: l('Feed the GPUs：供给队列与等待原因', 'Feed the GPUs: the supply queue and why the GPU waits'),
    blurb: l('远端读取 → CPU 解码 → 有界队列 → H2D → GPU 的离散事件模拟；点击任何一段 GPU 等待，回溯它在等哪个上游环节。', 'A discrete-event simulation of remote read → CPU decode → bounded queue → H2D → GPU; click any GPU wait to trace which upstream stage it waited for.'),
    load: () => import('./Feed'),
  },
  {
    id: 'c.shards',
    lab: 'c',
    slug: 'shards',
    title: l('DP 分片合同', 'The data-parallel sharding contract'),
    blurb: l('每个 DP replica 与 loader worker 读到哪些 sample：并集、交集、尾部补齐与两种分片错误的指纹。', 'Which samples each DP replica and loader worker reads: union, intersections, tail padding and the fingerprints of two sharding bugs.'),
    load: () => import('./Shards'),
  },
  {
    id: 'c.shuffle',
    lab: 'c',
    slug: 'shuffle',
    title: l('Shuffle buffer 与恢复状态', 'Shuffle buffer and resume state'),
    blurb: l('Shuffle buffer 与全局 shuffle 的局部性对比，以及中途恢复必须保存的 buffer、RNG 与游标。', 'Locality of a shuffle buffer versus a global shuffle, and the buffer, RNG and cursor a mid-epoch resume must save.'),
    load: () => import('./Shuffle'),
  },
];
