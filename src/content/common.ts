import { l, type L } from '@/app/i18n';
import type { LabId, PathId } from './types';

export const ui = {
  share: l('复制配置链接', 'Copy config link'),
  copied: l('已复制', 'Copied'),
  copyLink: l('复制此链接', 'Copy this link'),
  reset: l('重置', 'Reset'),
  play: l('播放', 'Play'),
  pause: l('暂停', 'Pause'),
  step: l('单步 ▸', 'Step ▸'),
  stepBack: l('◂ 后退', '◂ Back'),
  rewind: l('回到开头', 'Rewind'),
  speed: l('速度', 'Speed'),
  playback: l('播放控制', 'Playback controls'),
  inspector: l('Inspector', 'Inspector'),
  whatChanged: l('结果与原因', 'Result and why'),
  assumptions: l('模型假设与模拟范围', 'Model assumptions and scope'),
  assumeFooter: l('所有数值是教学模型的预测或合成事件，不是真实硬件的 benchmark。', 'All numbers are teaching-model predictions or synthetic events, not benchmarks of real hardware.'),
  degraded: l('此链接来自另一版本的配置格式；无法识别的参数已替换为默认值。', 'This link was written by a different version of the configuration format; parameters that could not be read were replaced by defaults.'),
  loading: l('正在加载实验…', 'Loading the experiment…'),
  openLab: l('在实验室中打开', 'Open in the lab'),
  seed: l('随机种子', 'Random seed'),
};

export const PATHS: Record<PathId, { title: L; short: L }> = {
  data: { title: l('Data Infrastructure', 'Data Infrastructure'), short: l('数据基础设施', 'Data') },
  pretrain: { title: l('Pretraining Data Infrastructure', 'Pretraining Data Infrastructure'), short: l('预训练数据', 'Pretraining data') },
  platform: { title: l('ML / Training Platform', 'ML / Training Platform'), short: l('训练平台', 'Platform') },
  distributed: { title: l('Distributed Training Infrastructure', 'Distributed Training Infrastructure'), short: l('分布式训练', 'Distributed training') },
};

export const LABS: Record<LabId, { title: L; blurb: L }> = {
  a: { title: l('Lab A — Corpus Workbench', 'Lab A — Corpus Workbench'), blurb: l('存储分片、处理流水线、质量过滤与去重。', 'Storage layout, processing pipeline, quality filtering and deduplication.') },
  b: { title: l('Lab B — Token Factory', 'Lab B — Token Factory'), blurb: l('token、packing、文档边界、attention / loss mask 与数据混合。', 'Tokens, packing, document boundaries, attention and loss masks, and data mixing.') },
  c: { title: l('Lab C — Feed the GPUs', 'Lab C — Feed the GPUs'), blurb: l('生产者 / 消费者队列、预取、CPU 解码、缓存与 DP 分片。', 'Producer / consumer queues, prefetch, CPU decode, cache and data-parallel sharding.') },
  d: { title: l('Lab D — Training Control Room', 'Lab D — Training Control Room'), blurb: l('作业生命周期、配额与 placement、run 元数据、checkpoint 与恢复。', 'Job lifecycle, quota and placement, run metadata, checkpoints and resume.') },
  e: { title: l('Lab E — GPU & Parallelism Workbench', 'Lab E — GPU & Parallelism Workbench'), blurb: l('显存拆解、模型状态分片、rank group 与小数组 collective。', 'Memory breakdown, model-state sharding, rank groups and small-array collectives.') },
  f: { title: l('Lab F — Training Timeline & Incident Room', 'Lab F — Training Timeline & Incident Room'), blurb: l('microbatch、pipeline stage、通信重叠与系统故障时间线。', 'Micro-batches, pipeline stages, communication overlap and failure timelines.') },
};
