import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';

export const panels: PanelDef[] = [
  {
    id: 'd.lifecycle',
    lab: 'd',
    slug: 'lifecycle',
    title: l('作业生命周期与 run manifest', 'Job lifecycle and run manifest'),
    blurb: l('Submitted → Queued → Admitted → Initializing → Running 的显式状态机，带 Retry / Resume 分支；checkpoint 是 Running 中的并发活动。', 'An explicit Submitted → Queued → Admitted → Initializing → Running state machine with Retry and Resume branches; checkpointing is an activity concurrent with Running.'),
    load: () => import('./Lifecycle'),
  },
  {
    id: 'd.placement',
    lab: 'd',
    slug: 'placement',
    title: l('Quota、gang 与拓扑 placement', 'Quota, gang and topology placement'),
    blurb: l('空闲 GPU 总量足够，作业为什么仍在排队；立即跨 domain 运行与等待紧凑 placement 的完成时间对比。', 'Why a job stays queued although enough GPUs are free in total; completion time of running now across domains versus waiting for a compact placement.'),
    load: () => import('./Placement'),
  },
  {
    id: 'd.checkpoint',
    lab: 'd',
    slug: 'checkpoint',
    title: l('Checkpoint、故障与恢复', 'Checkpoint, failure and resume'),
    blurb: l('同步 / 异步写入、写到一半的故障、四种恢复方式：回滚多少 step，哪些样本被重复或漏读。', 'Sync and async writes, a failure half-way through a write, four ways to resume: how many steps roll back and which samples are duplicated or skipped.'),
    load: () => import('./Checkpoint'),
  },
];
