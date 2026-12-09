import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';

export const panels: PanelDef[] = [
  {
    id: 'f.pipeline',
    lab: 'f',
    slug: 'pipeline',
    title: l('Pipeline schedule 与 bubble', 'Pipeline schedule and bubble'),
    blurb: l('p 个 stage、m 个 micro-batch 的任务时间线：实测利用率与 bubble 对照公式，并比较 GPipe 式与 1F1B 的 in-flight activations。', 'Task timeline for p stages and m micro-batches: measured utilisation and bubble against the formula, and in-flight activations of GPipe-style versus 1F1B.'),
    load: () => import('./Pipeline'),
  },
  {
    id: 'f.timeline',
    lab: 'f',
    slug: 'timeline',
    title: l('Rank 时间线与 Explain this wait', 'Rank timeline and Explain this wait'),
    blurb: l('多个 DP replica 的离散事件时间线：数据等待、通信重叠、同步等待、checkpoint 暂停与 critical path；点击任何等待查看它在等什么。', 'Discrete-event timeline of several DP replicas: data wait, communication overlap, synchronisation wait, checkpoint pauses and the critical path; click any wait to see what it waits for.'),
    load: () => import('./RankTimeline'),
  },
  {
    id: 'f.scaling',
    lab: 'f',
    slug: 'scaling',
    title: l('容量、MFU 与 strong / weak scaling', 'Capacity, MFU and strong / weak scaling'),
    blurb: l('从显式分量时间计算 speedup 与效率，区分 strong 与 weak scaling；F ≈ 6PT、MFU 与可选的 GPU 费用估计。', 'Speedup and efficiency from explicit component times, with strong and weak scaling kept apart; F ≈ 6PT, MFU and an optional GPU cost estimate.'),
    load: () => import('./Scaling'),
  },
];
