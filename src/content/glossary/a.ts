import { l } from '@/app/i18n';
import type { Term } from '../types';

export const terms: Term[] = [
  {
    term: 'Object storage',
    zh: '对象存储',
    def: l(
      '按 key 存取整个对象的存储服务，容量大、成本低，每次访问是一个带固定开销的请求。它是存储服务这一层，不是文件格式，也不是表格式。',
      'A storage service that reads and writes whole objects by key: large, cheap, and every access is a request with a fixed overhead. It is the storage-service layer, not a file format and not a table format.',
    ),
    chapter: 'c01',
    notSameAs: ['File format', 'Table format'],
  },
  {
    term: 'File format',
    zh: '文件格式',
    def: l(
      '一个文件内部如何编码数据的约定，例如 JSONL（逐行文本）或 Parquet（列式，row group + column chunk）。它不决定哪些文件组成一个数据集。',
      'The convention for how data is encoded inside one file, e.g. JSONL (text lines) or Parquet (columnar; row groups and column chunks). It does not decide which files make up a dataset.',
    ),
    chapter: 'c01',
    notSameAs: ['Table format', 'Object storage'],
  },
  {
    term: 'Table format',
    zh: '表格式',
    def: l(
      '在文件之上的一层元数据，说明哪些文件在哪个快照里共同构成一张表（例如 Iceberg 这一类）。它可以与任意文件格式、任意存储服务组合。',
      'A metadata layer above files stating which files together form a table in which snapshot (the Iceberg family, for example). It combines with any file format and any storage service.',
    ),
    chapter: 'c01',
    notSameAs: ['File format', 'Manifest'],
  },
  {
    term: 'Data shard',
    zh: '数据分片',
    def: l(
      '为并行读取与分发而切出的一份数据，通常是一个或一组文件。切的是样本；与切分模型参数、梯度、optimizer state 的模型状态分片无关。',
      'A piece of a dataset cut for parallel reading and distribution, usually one file or a group of files. It cuts samples and has nothing to do with model-state sharding, which cuts parameters, gradients and optimizer state.',
    ),
    chapter: 'c01',
    notSameAs: ['Model-state shard', 'Partition'],
  },
  {
    term: 'Data release',
    zh: '数据版本 / release',
    def: l(
      '一份发布后不再修改的数据集版本，由一个 id 引用。修数据等于发布新的 release，而不是改旧的。',
      'A version of a dataset that is never modified after publication and is referred to by an id. Fixing data means publishing a new release, not editing an old one.',
    ),
    chapter: 'c01',
    notSameAs: ['Checkpoint'],
  },
  {
    term: 'Manifest',
    zh: 'Manifest（数据合同）',
    def: l(
      '一个 release 的合同：shard 列表及各自的 checksum、schema / tokenizer 版本、生成配置、转换记录与统计。只列路径的清单不是 manifest。',
      'The contract of a release: the shard list with a checksum each, schema / tokenizer versions, the producing configuration, the transformation record and statistics. A bare list of paths is not a manifest.',
    ),
    chapter: 'c01',
    notSameAs: ['Table format'],
  },
  {
    term: 'Exact dedup',
    zh: '精确去重',
    def: l(
      '删除规范化之后逐字符相同的文档，用内容哈希判断。便宜、无误判，但差一个词就抓不到。',
      'Removing documents that are character-for-character identical after normalisation, decided by a content hash. Cheap and free of false positives, but a single differing word escapes it.',
    ),
    chapter: 'c02',
    notSameAs: ['Near dedup', 'Semantic dedup'],
  },
  {
    term: 'Near dedup',
    zh: '近似去重',
    def: l(
      '删除“几乎相同”的文档：以某个相似度（常用 shingle 集合的 Jaccard）超过阈值为准。阈值带来召回与误删的取舍，模板文本和代码尤其敏感。',
      'Removing "almost identical" documents: those whose similarity (commonly Jaccard over shingle sets) exceeds a threshold. The threshold trades recall against wrongful deletion; templated text and code are especially sensitive.',
    ),
    chapter: 'c02',
    notSameAs: ['Exact dedup', 'Semantic dedup'],
  },
  {
    term: 'Semantic dedup',
    zh: '语义去重',
    def: l(
      '用 embedding 与聚类找出意思相同但字面不同的文档（改写、翻译）。成本更高、更难审计；本站只作概念讲解，没有实现。',
      'Finding documents that mean the same with different wording (paraphrases, translations) through embeddings and clustering. Costlier and harder to audit; explained as a concept only on this site, not implemented.',
    ),
    chapter: 'c02',
    notSameAs: ['Near dedup'],
  },
  {
    term: 'Shingle',
    zh: 'Shingle（k-gram 片段）',
    def: l(
      '文档中连续 k 个单元（这里是词）组成的片段。一篇文档被表示为它的 shingle 集合；改动一个词大约会影响 k 个 shingle。',
      'A run of k consecutive units (words here) of a document. A document is represented as the set of its shingles; changing one word affects about k of them.',
    ),
    chapter: 'c02',
    notSameAs: ['Token'],
  },
  {
    term: 'Jaccard similarity',
    zh: 'Jaccard 相似度',
    def: l(
      '两个集合的交集大小除以并集大小，|A ∩ B| / |A ∪ B|，范围 0 到 1。它是可以精确计算的量。',
      'The size of the intersection of two sets divided by the size of their union, |A ∩ B| / |A ∪ B|, between 0 and 1. It is a quantity that can be computed exactly.',
    ),
    chapter: 'c02',
    notSameAs: ['MinHash'],
  },
  {
    term: 'MinHash',
    zh: 'MinHash',
    def: l(
      '用 n 个哈希函数下各自的最小哈希值组成的签名。两个签名中相等位置的比例是 Jaccard 的无偏估计，标准差约为 √(J(1−J)/n)——是估计，不是精确值。',
      'A signature made of the minimum hash value under each of n hash functions. The share of agreeing positions of two signatures is an unbiased estimate of Jaccard with standard deviation about √(J(1−J)/n): an estimate, not the exact value.',
    ),
    chapter: 'c02',
    notSameAs: ['Jaccard similarity', 'LSH'],
  },
  {
    term: 'LSH',
    zh: '局部敏感哈希（LSH banding）',
    def: l(
      '把 MinHash 签名切成 b 个 band、每个 r 行；任一 band 完全相同的文档对成为候选。相似度为 s 的文档对被提名的概率是 1 − (1 − s^r)^b。它是候选检索，不是相似度判定，漏检是静默的。',
      'Cut a MinHash signature into b bands of r rows; pairs agreeing on any whole band become candidates. A pair of similarity s is proposed with probability 1 − (1 − s^r)^b. It is candidate search, not a similarity verdict, and its misses are silent.',
    ),
    chapter: 'c02',
    notSameAs: ['MinHash'],
  },
  {
    term: 'Eval contamination',
    zh: '评测污染',
    def: l(
      '评测题或其副本出现在训练语料中，使评测分数失真。它与训练集内部的重复是不同问题，不能靠集合内去重或随机划分解决。',
      'Evaluation items or copies of them appearing in the training corpus, which distorts evaluation scores. It is a different problem from duplicates inside the training set and is not solved by in-set dedup or by a random split.',
    ),
    chapter: 'c02',
    notSameAs: ['Near dedup'],
  },
  {
    term: 'Provenance',
    zh: '来源记录',
    def: l(
      '样本从哪里来、经过哪些转换的记录：source、licence 标记、敏感信息处理记录与 transformation history。它让“这篇文档为什么在 / 不在训练集里”可以被查询。',
      'The record of where a sample came from and which transformations it went through: source, licence tag, record of sensitive-data handling and transformation history. It makes "why is this document in or out of the training set?" a query.',
    ),
    chapter: 'c02',
  },
];
