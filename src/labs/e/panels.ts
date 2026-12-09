import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';
import { panels as panels2 } from './panels2';

export const panels: PanelDef[] = [
  {
    id: 'e.step',
    lab: 'e',
    slug: 'step',
    title: l('一个训练步，逐阶段', 'One training step, phase by phase'),
    blurb: l('在一个可以手算的小模型上单步执行 fetch → forward → loss → backward → optimizer step → zero_grad，看 tensor 的 shape、数值和内存块的出现与释放。', 'Step through fetch → forward → loss → backward → optimizer step → zero_grad on a model small enough to check by hand, watching tensor shapes, values and memory blocks appear and go.'),
    load: () => import('./Step'),
  },
  {
    id: 'e.memory',
    lab: 'e',
    slug: 'memory',
    title: l('训练显存估算器', 'Training memory estimator'),
    blurb: l('按参数量、dtype、optimizer、分片模式与 activations 拆解每个 device 的显存：常驻什么、计算前 gather 什么、峰值在哪里。', 'Break per-device memory down by parameter count, dtypes, optimizer, sharding mode and activations: what is resident, what is gathered before compute, where the peak is.'),
    load: () => import('./Memory'),
  },
  ...panels2,
];
