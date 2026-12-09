import { l } from '@/app/i18n';
import type { PanelDef } from '@/content/types';

export const panels: PanelDef[] = [
  {
    id: 'a.storage',
    lab: 'a',
    slug: 'storage',
    title: l('文件布局与读取', 'File layout and reads'),
    blurb: l('同样的数据量切成不同数量的文件，用不同并发读取：请求开销、有效吞吐与重试粒度的取舍。', 'The same data volume cut into different numbers of files and read at different concurrency: request overhead, effective throughput and retry granularity.'),
    load: () => import('./Storage'),
  },
  {
    id: 'a.pipeline',
    lab: 'a',
    slug: 'pipeline',
    title: l('语料加工台', 'Curation workbench'),
    blurb: l('40 篇合成文档走过提取、规范化、过滤、去重与污染检查；逐篇查看转换历史，核对 manifest。', 'Forty synthetic documents through extraction, normalisation, filtering, dedup and contamination checks; inspect each history and audit the manifest.'),
    load: () => import('./Pipeline'),
  },
  {
    id: 'a.dedup',
    lab: 'a',
    slug: 'dedup',
    title: l('Jaccard、MinHash 与 LSH', 'Jaccard, MinHash and LSH'),
    blurb: l('手算一对文档的 shingle 与精确 Jaccard，再看 MinHash 估计、LSH banding 和 S 曲线如何提名候选。', 'Compute shingles and exact Jaccard for one pair by hand, then see how MinHash estimates, LSH banding and the S-curve propose candidates.'),
    load: () => import('./Dedup'),
  },
];
