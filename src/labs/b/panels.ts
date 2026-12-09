import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';

export const panels: PanelDef[] = [
  {
    id: 'b.tokens',
    lab: 'b',
    slug: 'tokens',
    title: l('从文本到训练目标', 'From text to training targets'),
    blurb: l('字符、字节、词与 token 的计数；每个 token 的 id 与 span；一个窗口里的 input_ids、shifted labels、attention mask、loss mask 和 position ids。', 'Counts of characters, bytes, words and tokens; each token\'s id and span; and the input_ids, shifted labels, attention mask, loss mask and position ids of one window.'),
    load: () => import('./Tokens'),
  },
  {
    id: 'b.packing',
    lab: 'b',
    slug: 'packing',
    title: l('Packing 与 mask', 'Packing and masks'),
    blurb: l('把几篇文档装进定长 sequence，对比 padding、文档边界、attention mask 与 loss target。', 'Fit a few documents into fixed-length sequences and compare padding, boundaries, attention masks and loss targets.'),
    load: () => import('./Packing'),
  },
  {
    id: 'b.mixing',
    lab: 'b',
    slug: 'mixing',
    title: l('Mixing：按文档还是按 token', 'Mixing: by document or by token'),
    blurb: l('同一组 mixture weights 按文档和按 token 预算抽样的实际比例、重复曝光、耗尽与 occurrence_id。', 'Realised shares of the same mixture weights sampled by document and by token budget, with repeat exposures, exhaustion and occurrence ids.'),
    load: () => import('./Mixing'),
  },
];
