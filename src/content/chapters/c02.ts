import { l } from '@/app/i18n';
import type { Chapter } from '../types';

export const chapter: Chapter = {
  id: 'c02',
  n: 2,
  path: 'pretrain',
  title: l('语料加工、去重与质量', 'Corpus curation, deduplication and quality'),
  question: l('原始数据怎样变成可用、可追踪的训练语料？', 'How does raw data become a usable, traceable training corpus?'),

  scenario: [
    l(
      'Atlas 教学语料的原始输入是 40 篇文档：20 篇 web、10 篇 code、10 篇 math。跑完默认流水线后只剩 27 篇。评审会上有三个问题没人答得上来：少掉的 13 篇分别是为什么丢的？`doc_011`（红色水壶的商品页）为什么被当成 `doc_010`（蓝色水壶）的重复删掉了？两段只差一个变量名的代码 `doc_021` / `doc_022` 为什么反而都留着？',
      'The raw input of the Atlas teaching corpus is 40 documents: 20 web, 10 code, 10 math. After the default pipeline 27 remain. At the review three questions go unanswered: why exactly was each of the 13 missing documents dropped? Why was `doc_011` (the product page of a red kettle) deleted as a duplicate of `doc_010` (a blue kettle)? And why do `doc_021` / `doc_022`, two code snippets differing by one variable name, both survive?',
    ),
    l(
      '与此同时，评测组发现 Atlas benchmark 的两道题在训练语料里有逐字相同的副本。训练集内部已经做过去重，训练 / 验证也是随机划分的——为什么还会这样？',
      'Meanwhile the evaluation team finds verbatim copies of two Atlas benchmark items in the training corpus. The training set had been deduplicated and train / validation was split at random. How can this still happen?',
    ),
  ],

  predict: {
    prompt: l(
      '默认 near-dup 阈值是 Jaccard ≥ 0.7（3-词 shingle）。为了抓住“只改了变量名”的代码 `doc_022`，有人把阈值降到 0.6。会发生什么？',
      'The default near-dup threshold is Jaccard ≥ 0.7 (3-word shingles). To catch `doc_022`, the code with only a renamed variable, someone lowers the threshold to 0.6. What happens?',
    ),
    options: [
      {
        label: l('`doc_022` 被删掉，其他不变', '`doc_022` is removed and nothing else changes'),
        correct: false,
        feedback: l(
          '`doc_021` 与 `doc_022` 的精确 Jaccard 只有 16 / 28 = 0.57，0.6 仍然抓不到它。改一个变量名会打断所有包含它的 3-词 shingle。',
          'The exact Jaccard of `doc_021` and `doc_022` is only 16 / 28 = 0.57, so 0.6 still misses it. Renaming one variable breaks every 3-word shingle that contains it.',
        ),
      },
      {
        label: l('`doc_022` 仍然留着，但 `doc_012`（另一件商品的页面）被删了', '`doc_022` still survives, but `doc_012` (a page for a different product) is removed'),
        correct: true,
        feedback: l(
          '对。`doc_010` / `doc_012` 的 Jaccard 是 18 / 26 = 0.69：相似来自共用的模板文字，而不是内容重复。阈值没抓到目标，却多了一次误删。要到 0.55 以下才会删掉 `doc_022`。',
          'Right. `doc_010` / `doc_012` have Jaccard 18 / 26 = 0.69: the similarity comes from shared template text, not repeated content. The threshold missed its target and added one more wrongful deletion. `doc_022` only goes at 0.55 or lower.',
        ),
      },
      {
        label: l('没有任何变化', 'Nothing changes'),
        correct: false,
        feedback: l(
          '0.6 到 0.7 之间有一对文档：`doc_010` / `doc_012`（0.69）。阈值跨过它，结果就变。',
          'One pair lies between 0.6 and 0.7: `doc_010` / `doc_012` (0.69). Once the threshold crosses it, the result changes.',
        ),
      },
      {
        label: l('中文文档 `doc_013` 被当成 `doc_001` 的重复删掉', 'The Chinese document `doc_013` is removed as a duplicate of `doc_001`'),
        correct: false,
        feedback: l(
          '它们讲的是同一件事，但没有任何共同 shingle，Jaccard = 0。字面去重看不见跨语言的重复；那是 semantic dedup 试图处理的问题。',
          'They say the same thing but share no shingle at all: Jaccard = 0. Lexical dedup cannot see cross-language duplicates; that is what semantic dedup tries to address.',
        ),
      },
    ],
  },

  panels: [
    {
      id: 'a.pipeline',
      task: l(
        '① 点击 `doc_011`，在 Inspector 里读它的完整历史，找到 `cluster_of=doc_010;jaccard_to_kept=0.76`。② 把候选检索切到“全部两两比较”，把 near-dup 阈值从 0.7 逐步降到 0.5，记下每一步新删了谁。③ 恢复默认，只把 maxSymbolRatio 降到 0.1：code 的份额从 25.9% 变成多少？',
        '① Click `doc_011` and read its full history in the Inspector until you find `cluster_of=doc_010;jaccard_to_kept=0.76`. ② Switch candidate search to "All pairs" and lower the near-dup threshold step by step from 0.7 to 0.5, noting who is newly removed at each step. ③ Reset, then lower only maxSymbolRatio to 0.1: what does the code share of 25.9% become?',
      ),
    },
    {
      id: 'a.dedup',
      task: l(
        '① 选 001 / 003，数一数“只在 A 中”的 2 个和“只在 B 中”的 3 个 shingle，手算 18 / 23。② 换几个 seed，看 MinHash 估计怎样变而精确值不变。③ 把 LSH 调成 4 bands × 4 rows，观察 S 曲线右移后阈值处的候选概率，以及第 4 步里有没有真 near-dup 被漏掉。',
        '① Pick 001 / 003, count the 2 shingles "only in A" and the 3 "only in B", and work out 18 / 23 by hand. ② Try a few seeds and watch the MinHash estimate move while the exact value stays. ③ Set LSH to 4 bands × 4 rows and observe the candidate probability at the threshold after the S-curve shifts right, and whether step 4 reports a missed true near-duplicate.',
      ),
    },
  ],

  plain: [
    l(
      '语料加工是一条有顺序的处理链：**采集 / 导入 → 解析提取 → 规范化 → 语言与质量处理 → 去重 → 训练 / 评测污染检查 → 数据版本发布**。每一步要么改写文档（去掉 HTML 标签、统一空白、替换联系方式），要么丢弃文档（太短、符号太多、重复、与评测题重合）。这条链的产物不只是“剩下的文本”，还有“每一篇为什么留下或为什么被丢”的记录。',
      'Curation is an ordered chain: **collect / ingest → parse and extract → normalise → language and quality processing → deduplicate → train / eval contamination check → publish a data version**. Each step either rewrites documents (strip HTML tags, unify whitespace, replace contact strings) or drops them (too short, too many symbols, duplicate, overlapping an evaluation item). The product is not only the remaining text but also the record of why each document stayed or went.',
    ),
    l(
      '**去重有三种，回答的是三个不同的问题。** Exact dedup：两篇文档在规范化之后是否逐字符相同？用哈希就能判断，便宜且没有误判。Near dedup：两篇文档是否“几乎相同”——多了一个词、换了一个页脚？需要一个相似度（这里是 shingle 集合的 Jaccard）和一个阈值，于是有了召回与误删的取舍。Semantic dedup：两篇文档是否“意思相同但字面不同”——改写、翻译？需要 embedding 和聚类，成本与不确定性都更高。',
      '**There are three kinds of dedup, answering three different questions.** Exact dedup: are two documents character-for-character identical after normalisation? A hash decides it cheaply with no false positives. Near dedup: are two documents "almost identical", one word added or a different footer? That needs a similarity (here Jaccard over shingle sets) and a threshold, hence a trade-off between recall and wrongful deletion. Semantic dedup: do two documents mean the same with different wording, a paraphrase or a translation? That needs embeddings and clustering, at higher cost and with more uncertainty.',
    ),
    l(
      '**训练集内部的重复，和训练 / 评测之间的泄漏，是两个问题。** 前者浪费算力并让模型过度记忆某些文本；后者让评测分数失去意义。评测污染不能靠“随机划分”解决：benchmark 是外部固定的题目，它的副本会通过爬取混进训练语料；而对一个本身含有近似重复的集合做随机划分，只会把副本分到两边。所以需要一个独立的步骤，拿训练文档去和评测集逐一比对。',
      '**Duplicates inside the training set and leakage between training and evaluation are two problems.** The first wastes compute and makes the model over-memorise some text; the second makes evaluation scores meaningless. Contamination cannot be solved by "random splitting": a benchmark is a fixed external set whose copies enter the training corpus through crawling, and randomly splitting a set that already contains near-duplicates simply puts copies on both sides. A separate step has to compare training documents against the evaluation set.',
    ),
    l(
      '**过滤同时改变三样东西：数量、领域构成、语言构成。** 一条“符号占比不超过 10%”的规则，在自然语言上几乎不起作用，却会删掉大部分代码——因为代码天生符号多。“过滤更多”并不自动等于“更好的模型”：它是一个关于数据分布的决定，需要用可审计的统计来说明留下了什么，而不是用一个虚构的“质量分 → 模型能力”函数来辩护。',
      '**A filter changes three things at once: volume, domain mix and language mix.** A rule such as "symbol ratio at most 10%" hardly touches natural language yet removes most code, because code is symbol-heavy by nature. "Filtering more" is not automatically "a better model": it is a decision about the data distribution, to be justified with auditable statistics about what remains, not with an invented function from "quality score" to model ability.',
    ),
    l(
      '**每条样本都带着自己的档案。** 稳定的 `doc_id`、`source`、`domain`、`language`、使用权限标记（licence）、敏感信息处理记录、`content_hash`，以及 transformation history。有了它们，“这篇文档为什么不在训练集里”和“这个来源的数据能不能用”就是可以查询的问题，而不是考古。',
      '**Every sample carries its own file.** A stable `doc_id`, `source`, `domain`, `language`, a usage-rights tag (licence), a record of sensitive-data handling, a `content_hash` and a transformation history. With them, "why is this document not in the training set?" and "may data from this source be used?" become queries rather than archaeology.',
    ),
  ],

  deep: [
    {
      title: l('处理链与每一步的可审计计数', 'The chain and an auditable count for every step'),
      blocks: [
        {
          t: 'p',
          s: l(
            '下表是本站引擎 `curate()` 在默认配置下对 40 篇 fixture 文档的真实输出。每一行都满足“进入 = 通过 + 丢弃”，且上一行的“通过”等于下一行的“进入”——这是测试里检查的不变量。',
            'The table is the real output of this site\'s `curate()` engine on the 40 fixture documents with the default configuration. Every row satisfies "in = out + dropped", and the "out" of one row equals the "in" of the next: an invariant checked in the tests.',
          ),
        },
        {
          t: 'table',
          head: [l('Stage', 'Stage'), l('进入', 'In'), l('通过', 'Out'), l('发生了什么', 'What happened')],
          rows: [
            [l('ingest', 'ingest'), l('40', '40'), l('40', '40'), l('分配稳定的 doc_id，记录 source / domain / language / licence', 'Assign stable doc_ids; record source / domain / language / licence')],
            [l('extract', 'extract'), l('40', '40'), l('40', '40'), l('1 篇被改写：`doc_001` 去掉 `<p>` 标签', '1 modified: `<p>` tags removed from `doc_001`')],
            [l('normalize', 'normalize'), l('40', '40'), l('40', '40'), l('4 篇被改写：Unicode NFKC 与空白统一', '4 modified: Unicode NFKC and whitespace unification')],
            [l('licence', 'licence'), l('40', '40'), l('39', '39'), l('丢 1：`doc_018` licence = restricted', '1 dropped: `doc_018`, licence = restricted')],
            [l('pii', 'pii'), l('39', '39'), l('39', '39'), l('1 篇被改写：`doc_009` 的联系方式替换为 `<EMAIL>`，记录 `redacted_contacts=1`', '1 modified: the contact string in `doc_009` replaced by `<EMAIL>`, recorded as `redacted_contacts=1`')],
            [l('language', 'language'), l('39', '39'), l('39', '39'), l('默认允许 en / zh / es / de', 'en / zh / es / de allowed by default')],
            [l('quality', 'quality'), l('39', '39'), l('34', '34'), l('丢 5：太短 3（`doc_007`、`doc_028`、`doc_037`），符号占比 1（`doc_008`，0.76），重复行 1（`doc_025`）', '5 dropped: 3 too short (`doc_007`, `doc_028`, `doc_037`), 1 symbol ratio (`doc_008`, 0.76), 1 repeated lines (`doc_025`)')],
            [l('exact_dedup', 'exact_dedup'), l('34', '34'), l('32', '32'), l('丢 2：`doc_005` = `doc_004`，`doc_029` = `doc_023`', '2 dropped: `doc_005` = `doc_004`, `doc_029` = `doc_023`')],
            [l('near_dedup', 'near_dedup'), l('32', '32'), l('29', '29'), l('丢 3：`doc_003`→`doc_001`（0.78），`doc_011`→`doc_010`（0.76），`doc_032`→`doc_031`（0.86）', '3 dropped: `doc_003`→`doc_001` (0.78), `doc_011`→`doc_010` (0.76), `doc_032`→`doc_031` (0.86)')],
            [l('contamination', 'contamination'), l('29', '29'), l('27', '27'), l('丢 2：`doc_019` = eval_01，`doc_038` = eval_02（Jaccard 1.00）', '2 dropped: `doc_019` = eval_01, `doc_038` = eval_02 (Jaccard 1.00)')],
            [l('release', 'release'), l('27', '27'), l('27', '27'), l('写 manifest：web 13 / code 7 / math 7', 'Write the manifest: web 13 / code 7 / math 7')],
          ],
        },
        {
          t: 'list',
          items: [
            l('**顺序有意义。** 先规范化再去重，格式差异才不会让相同内容逃过 exact dedup；先做便宜的过滤和 exact dedup，昂贵的 near dedup 才只需处理更少的文档；污染检查放在最后，是因为它保护的是另一个数据集。', '**Order matters.** Normalising before dedup keeps formatting differences from hiding identical content from exact dedup; cheap filters and exact dedup first leave fewer documents for the expensive near dedup; the contamination check comes last because it protects a different dataset.'),
            l('**被丢弃的文档不进入下游，但保留记录。** 每篇文档的 history 写明在哪个 stage、因为什么、与谁冲突、测得的值是多少。', '**Dropped documents never reach downstream, but their record stays.** Each history states at which stage, for which reason, colliding with whom and at which measured value.'),
            l('**工具对应。** Datatrove 的 README 把流水线描述为一串 block：readers、writers、extractors、filters、stats、tokens、dedup；NeMo Curator 的文档把文本处理分为语言管理、内容处理与清洗、去重、质量评估与过滤等类别。本站的 stage 划分是教学用的，并不复刻任何一个工具的实现。', '**How tools map.** The Datatrove README describes a pipeline as a list of blocks: readers, writers, extractors, filters, stats, tokens, dedup; the NeMo Curator documentation groups text processing into language management, content processing and cleaning, deduplication, quality assessment and filtering, and more. The stages here are for teaching and do not replicate either tool\'s implementation.'),
          ],
        },
      ],
    },
    {
      title: l('手算一对文档：shingle 与精确 Jaccard（深入例子）', 'One pair by hand: shingles and exact Jaccard (worked example)'),
      blocks: [
        {
          t: 'p',
          s: l(
            '`doc_001`（规范化后）：“The river port opened in spring. Barges carried grain downstream, and the town built a market beside the quay.” `doc_003` 只多了一个词：“…built a **new** market beside the quay.”',
            '`doc_001` (after normalisation): "The river port opened in spring. Barges carried grain downstream, and the town built a market beside the quay." `doc_003` has one extra word: "…built a **new** market beside the quay."',
          ),
        },
        {
          t: 'list',
          items: [
            l('**切成词单元**：小写，每个标点各算一个单元。`doc_001` 有 22 个单元（19 个词 + 3 个标点），`doc_003` 有 23 个。', '**Split into word units**: lower-case, each punctuation mark is a unit. `doc_001` has 22 units (19 words plus 3 punctuation marks), `doc_003` has 23.'),
            l('**取 3-词 shingle 的集合**：$n$ 个单元给出 $n - 2$ 个连续三元组。$|A| = 20$，$|B| = 21$（这两篇里没有重复的三元组）。', '**Take the set of 3-word shingles**: $n$ units give $n - 2$ consecutive triples. $|A| = 20$, $|B| = 21$ (neither text repeats a triple).'),
            l('**哪些 shingle 不同**：插入 “new” 打断了跨越 “a | market” 的两个三元组——“built a market”“a market beside”只在 A 中；B 中新增三个——“built a new”“a new market”“new market beside”。', '**Which shingles differ**: inserting "new" breaks the two triples that span "a | market": "built a market" and "a market beside" exist only in A; B gains three: "built a new", "a new market", "new market beside".'),
            l('**数集合**：$|A \\cap B| = 20 - 2 = 18$，$|A \\cup B| = 20 + 21 - 18 = 23$。', '**Count the sets**: $|A \\cap B| = 20 - 2 = 18$, $|A \\cup B| = 20 + 21 - 18 = 23$.'),
          ],
        },
        {
          t: 'tex',
          tex: 'J(A,B)=\\frac{|A\\cap B|}{|A\\cup B|}=\\frac{18}{23}\\approx 0.783',
          where: [
            l('$A$、$B$：两篇文档的 shingle 集合（集合语义，重复只算一次）', '$A$, $B$: the shingle sets of the two documents (set semantics; repeats count once)'),
            l('$J$：Jaccard 相似度，无量纲，范围 0 到 1', '$J$: Jaccard similarity, dimensionless, between 0 and 1'),
          ],
        },
        {
          t: 'p',
          s: l(
            '0.783 ≥ 0.7，所以 `doc_003` 被归入 `doc_001` 的簇并删除（每个簇保留 doc_id 最小的一篇）。注意一个词的插入就让相似度掉了 0.22：一处修改会破坏 $k$ 个 shingle 并新增 $k$ 个左右，文档越短、$k$ 越大，这个效应越强。同一套算法用在其他文档对上：',
            '0.783 ≥ 0.7, so `doc_003` joins the cluster of `doc_001` and is removed (the lowest doc_id of each cluster is kept). Note that one inserted word cost 0.22 of similarity: one edit destroys $k$ shingles and adds about $k$ new ones, and the shorter the document and the larger $k$, the stronger the effect. The same procedure on other pairs gives:',
          ),
        },
        {
          t: 'table',
          head: [l('文档对', 'Pair'), l('是什么', 'What it is'), l('|A|, |B|, |A∩B|, |A∪B|', '|A|, |B|, |A∩B|, |A∪B|'), l('J', 'J'), l('阈值 0.7 下', 'At threshold 0.7')],
          rows: [
            [l('001 / 003', '001 / 003'), l('同一段文字多一个词', 'Same passage, one extra word'), l('20, 21, 18, 23', '20, 21, 18, 23'), l('0.78', '0.78'), l('删除 003——合理', '003 removed: reasonable')],
            [l('031 / 032', '031 / 032'), l('同一个证明多一个 “also”', 'Same proof with an extra "also"'), l('32, 33, 30, 35', '32, 33, 30, 35'), l('0.86', '0.86'), l('删除 032——合理', '032 removed: reasonable')],
            [l('010 / 011', '010 / 011'), l('蓝色水壶 vs 红色水壶的商品页', 'Product pages: blue kettle vs red kettle'), l('22, 22, 19, 25', '22, 22, 19, 25'), l('0.76', '0.76'), l('删除 011——**值得质疑**：不同商品，相似来自模板', '011 removed: **questionable**, different products, similarity from the template')],
            [l('010 / 012', '010 / 012'), l('蓝色水壶 vs 橡木桌', 'Blue kettle vs oak table'), l('22, 22, 18, 26', '22, 22, 18, 26'), l('0.69', '0.69'), l('保留——仅差 0.01', 'Kept, by a margin of 0.01')],
            [l('021 / 022', '021 / 022'), l('同一个函数，变量 v 改名为 x', 'Same function, variable v renamed x'), l('22, 22, 16, 28', '22, 22, 16, 28'), l('0.57', '0.57'), l('都保留——**漏掉**了一对实质重复', 'Both kept: a substantive duplicate is **missed**')],
            [l('001 / 013', '001 / 013'), l('英文段落与内容相同的中文段落', 'An English passage and a Chinese one with the same content'), l('无共同 shingle', 'no shared shingle'), l('0.00', '0.00'), l('都保留——字面方法看不见', 'Both kept: invisible to lexical methods')],
          ],
        },
        {
          t: 'note',
          s: l(
            '同一个阈值，在模板文本上**误删**（0.76 的两件不同商品），在代码上**漏删**（0.57 的同一函数）。没有一个对所有内容类型都正确的阈值；常见的应对是先剥离模板 / 页眉页脚、对代码使用不同的规范化（例如标识符归一）或不同的阈值——每一种都是又一个需要记录进配置的决定。',
            'One threshold **wrongly deletes** on template text (two different products at 0.76) and **misses** on code (one function at 0.57). No threshold is right for every content type; common responses are to strip templates, headers and footers first, or to use a different normalisation (identifier canonicalisation, say) or threshold for code. Each of these is one more decision that has to be recorded in the configuration.',
          ),
        },
      ],
    },
    {
      title: l('MinHash 与 LSH：如何不做全部两两比较', 'MinHash and LSH: how to avoid comparing every pair'),
      blocks: [
        {
          t: 'p',
          s: l(
            '精确 Jaccard 的问题不在于单次计算，而在于文档对的数量：$N$ 篇文档有 $N(N-1)/2$ 对。fixture 里进入 near-dedup 的 32 篇就是 496 对；$N$ 到十亿量级时不可能枚举。MinHash + LSH 做的是**候选检索**：用很小的代价找出“可能相似”的少量文档对，再只对它们做精确验证。',
            'The trouble with exact Jaccard is not one computation but the number of pairs: $N$ documents give $N(N-1)/2$ pairs. The 32 fixture documents reaching near-dedup already make 496; at a billion documents enumeration is impossible. MinHash + LSH perform **candidate search**: find, cheaply, a small number of "probably similar" pairs and verify only those exactly.',
          ),
        },
        {
          t: 'list',
          items: [
            l('**MinHash 签名。** 取 $n$ 个随机哈希函数 $h_1 \\dots h_n$。对文档的 shingle 集合 $A$，签名的第 $i$ 位是 $\\min_{x \\in A} h_i(x)$。一篇文档无论多长，都被压成 $n$ 个数。', '**MinHash signature.** Take $n$ random hash functions $h_1 \\dots h_n$. For a document\'s shingle set $A$, position $i$ of the signature is $\\min_{x \\in A} h_i(x)$. However long the document, it is compressed to $n$ numbers.'),
            l('**为什么能估计 Jaccard。** 对一个随机哈希函数，$A \\cup B$ 中每个 shingle 成为最小者的机会均等；两边的最小值相等，当且仅当这个最小者落在 $A \\cap B$ 里。所以 $P[\\min h(A) = \\min h(B)] = J$，签名中相等位置的比例就是 $J$ 的无偏估计。', '**Why it estimates Jaccard.** Under a random hash function every shingle of $A \\cup B$ is equally likely to be the smallest; the two minima agree exactly when that smallest element lies in $A \\cap B$. Hence $P[\\min h(A) = \\min h(B)] = J$, and the share of agreeing signature positions is an unbiased estimate of $J$.'),
            l('**LSH banding。** 把 $n$ 位签名切成 $b$ 个 band，每个 $r$ 行（$n = b \\times r$）。对每个 band，把这 $r$ 个值作为 key 放进哈希表；落进同一个 bucket 的文档互为候选。只要有一个 band 完全相同就算候选。', '**LSH banding.** Cut the $n$-position signature into $b$ bands of $r$ rows ($n = b \\times r$). For each band use the $r$ values as a key into a hash table; documents landing in the same bucket are candidates of each other. Agreeing on any one band is enough.'),
            l('**验证。** 对候选对计算精确 Jaccard，与阈值比较，再聚类、每簇保留一篇。', '**Verification.** Compute exact Jaccard for candidate pairs, compare with the threshold, then cluster and keep one document per cluster.'),
          ],
        },
        {
          t: 'tex',
          tex: '\\hat{J}=\\frac{1}{n}\\sum_{i=1}^{n}\\mathbf{1}\\!\\left[\\min h_i(A)=\\min h_i(B)\\right],\\qquad \\operatorname{sd}(\\hat J)=\\sqrt{\\frac{J(1-J)}{n}},\\qquad P_{\\text{cand}}(s)=1-\\left(1-s^{r}\\right)^{b}',
          where: [
            l('$\\hat J$：MinHash 对 Jaccard 的估计；$n$：哈希函数个数（签名长度）', '$\\hat J$: the MinHash estimate of Jaccard; $n$: number of hash functions (signature length)'),
            l('$\\operatorname{sd}(\\hat J)$：单次估计的标准差（假设哈希函数相互独立）', '$\\operatorname{sd}(\\hat J)$: standard deviation of one estimate (assuming independent hash functions)'),
            l('$s$：文档对的真实 Jaccard；$r$：每个 band 的行数；$b$：band 数；$P_{\\text{cand}}$：该文档对至少在一个 band 上完全相同的概率', '$s$: true Jaccard of the pair; $r$: rows per band; $b$: number of bands; $P_{\\text{cand}}$: probability that the pair agrees on at least one whole band'),
          ],
        },
        {
          t: 'p',
          s: l(
            '**估计不是精确值。** 默认配置（$b$ = 16，$r$ = 2，$n$ = 32，seed = 7）下，`doc_001` / `doc_003` 的签名有 30 个位置相等，$\\hat J$ = 30 / 32 = 0.94，而精确值是 0.78，相差 0.16——大约两个标准差（$\\sqrt{0.78 \\times 0.22 / 32} \\approx 0.073$）。换一个 seed，估计会变，精确值不会。因此本站的流水线只把 MinHash 用于**提名候选**，是否删除由精确 Jaccard 决定；在 `a.dedup` 面板里两者分列显示，绝不互相冒充。',
            '**The estimate is not the exact value.** With the default configuration ($b$ = 16, $r$ = 2, $n$ = 32, seed = 7) the signatures of `doc_001` / `doc_003` agree on 30 positions, so $\\hat J$ = 30 / 32 = 0.94 while the exact value is 0.78: a gap of 0.16, about two standard deviations ($\\sqrt{0.78 \\times 0.22 / 32} \\approx 0.073$). Another seed changes the estimate, never the exact value. The pipeline here therefore uses MinHash only to **propose candidates**; deletion is decided by exact Jaccard, and the `a.dedup` panel shows the two side by side and never passes one off as the other.',
          ),
        },
        {
          t: 'table',
          head: [l('配置', 'Configuration'), l('P_cand(0.3)', 'P_cand(0.3)'), l('P_cand(0.7)', 'P_cand(0.7)'), l('P_cand(0.86)', 'P_cand(0.86)'), l('含义', 'Meaning')],
          rows: [
            [l('b = 16, r = 2', 'b = 16, r = 2'), l('77.9%', '77.9%'), l('≈ 100%', '≈ 100%'), l('≈ 100%', '≈ 100%'), l('S 曲线靠左：几乎不漏，但低相似度的文档对也常被提名，验证量大', 'S-curve to the left: almost no misses, but low-similarity pairs are often proposed too, so more verification')],
            [l('b = 4, r = 4', 'b = 4, r = 4'), l('3.2%', '3.2%'), l('66.7%', '66.7%'), l('95.8%', '95.8%'), l('S 曲线靠右：验证量小，但恰在阈值处的真 near-dup 约三分之一会被漏掉', 'S-curve to the right: little verification, but about a third of true near-duplicates exactly at the threshold are missed')],
          ],
        },
        {
          t: 'p',
          s: l(
            '在 fixture 上，默认配置的 LSH 只提名 6 对（而不是 496 对），3 对真 near-dup 全部找到，另外 3 对候选（包括 0.69 的 `doc_010` / `doc_012` 和 0.57 的 `doc_021` / `doc_022`）经精确验证后排除。LSH 的漏检是**静默的**：没被提名的文档对根本不会被比较，也就不会出现在任何日志里——所以引擎专门把“精确 Jaccard 超过阈值但未被提名”的文档对单独统计出来。',
            'On the fixture the default LSH proposes only 6 pairs (instead of 496); all 3 true near-duplicates are found and 3 further candidates (including `doc_010` / `doc_012` at 0.69 and `doc_021` / `doc_022` at 0.57) are rejected by the exact check. LSH misses are **silent**: a pair that was never proposed is never compared and never appears in any log, which is why the engine counts separately the pairs whose exact Jaccard exceeds the threshold but were not proposed.',
          ),
        },
        {
          t: 'note',
          s: l(
            '工具层面：Datatrove 的示例覆盖 MinHash 去重、句子级精确去重和 exact substring 去重；NeMo Curator 的文档把精确去重描述为用哈希识别逐字符重复，模糊去重使用 MinHash 与 LSH，语义去重使用 embedding 与聚类。本站的实现是独立写的教学版本，参数与这些工具无关。',
            'At the tool level: Datatrove\'s examples cover MinHash deduplication, sentence-level exact deduplication and exact-substring deduplication; the NeMo Curator documentation describes exact dedup as hashing to find character-for-character duplicates, fuzzy dedup as MinHash with LSH, and semantic dedup as embeddings with clustering. The implementation here is an independent teaching version whose parameters have nothing to do with those tools.',
          ),
        },
      ],
    },
    {
      title: l('集合内重复 vs 训练 / 评测污染', 'Duplicates inside the set vs train / eval contamination'),
      blocks: [
        {
          t: 'table',
          head: [l('', ''), l('训练集内部重复', 'Duplicates inside the training set'), l('训练 / 评测污染', 'Train / eval contamination')],
          rows: [
            [l('比较对象', 'What is compared'), l('训练文档 vs 训练文档', 'Training document vs training document'), l('训练文档 vs 评测题', 'Training document vs evaluation item')],
            [l('后果', 'Consequence'), l('浪费 token 预算，某些文本被过度采样', 'Wasted token budget; some text is over-sampled'), l('评测分数虚高，无法反映泛化', 'Inflated scores that do not reflect generalisation')],
            [l('处理方式', 'Handling'), l('每簇保留一篇', 'Keep one per cluster'), l('从训练集中移除（保留评测题）', 'Remove from training (keep the evaluation item)')],
            [l('fixture 中的例子', 'Fixture example'), l('`doc_005` = `doc_004`', '`doc_005` = `doc_004`'), l('`doc_019` = eval_01，`doc_038` = eval_02', '`doc_019` = eval_01, `doc_038` = eval_02')],
          ],
        },
        {
          t: 'p',
          s: l(
            '`doc_019` 和 `doc_038` 在训练集里都是独一无二的——它们不与任何其他训练文档重复，所以 exact dedup 和 near dedup 都不会碰它们。只有专门拿评测集来比对的那一步才会发现它们（Jaccard = 1.00，阈值 0.8）。这就是为什么“已经去重了”不能回答“有没有泄漏”。',
            '`doc_019` and `doc_038` are each unique inside the training set: they duplicate no other training document, so neither exact nor near dedup touches them. Only the step that compares against the evaluation set finds them (Jaccard = 1.00, threshold 0.8). That is why "it has been deduplicated" does not answer "is there leakage?".',
          ),
        },
        {
          t: 'list',
          items: [
            l('**随机划分为什么不够。** 随机划分只保证“同一条记录不会同时出现在两边”。它不保证“同一内容的另一份副本”不在另一边，更管不了外部 benchmark 被爬进训练语料。', '**Why a random split is not enough.** A random split only guarantees that the same record is not on both sides. It does not guarantee that another copy of the same content is not on the other side, and it has no say over an external benchmark being crawled into the training corpus.'),
            l('**这一步自己的局限。** 本站只做字面重合检查：改写过的题目、翻译过的题目、只泄漏答案的页面都检测不到。阈值低了会把与评测题主题相近的正常文档也删掉。', '**The limits of this step itself.** Only lexical overlap is checked here: a paraphrased item, a translated item or a page leaking only the answer goes undetected. A threshold set too low also removes ordinary documents that merely share a topic with an evaluation item.'),
            l('**需要记录什么。** 比对用的评测集版本、阈值、每篇被移除文档匹配到的评测题 id。评测集更新后，旧的训练 release 是否干净需要重新回答。', '**What must be recorded.** The version of the evaluation set compared against, the threshold, and for each removed document the id of the evaluation item it matched. When the evaluation set is updated, whether an old training release is clean has to be answered again.'),
          ],
        },
      ],
    },
    {
      title: l('过滤如何改变分布；样本 metadata 记录什么', 'How filters move the distribution; what sample metadata records'),
      blocks: [
        {
          t: 'p',
          s: l(
            '下面三行都是引擎的真实输出，每次只改一个阈值。看的不是“剩多少”，而是“剩下的是什么”。',
            'The three rows below are real engine output, each changing a single threshold. The point is not how much remains but what remains.',
          ),
        },
        {
          t: 'table',
          head: [l('配置', 'Configuration'), l('保留', 'Kept'), l('web / code / math', 'web / code / math'), l('code 份额', 'Code share'), l('语言', 'Languages')],
          rows: [
            [l('默认（minWords 5，maxSymbolRatio 0.3）', 'Default (minWords 5, maxSymbolRatio 0.3)'), l('27 / 40', '27 / 40'), l('13 / 7 / 7', '13 / 7 / 7'), l('25.9%', '25.9%'), l('en 22，zh 3，es 1，de 1', 'en 22, zh 3, es 1, de 1')],
            [l('maxSymbolRatio 0.3 → 0.1', 'maxSymbolRatio 0.3 → 0.1'), l('20 / 40', '20 / 40'), l('13 / 1 / 6', '13 / 1 / 6'), l('5.0%', '5.0%'), l('en 15，zh 3，es 1，de 1', 'en 15, zh 3, es 1, de 1')],
            [l('minWords 5 → 20', 'minWords 5 → 20'), l('14 / 40', '14 / 40'), l('8 / 0 / 6', '8 / 0 / 6'), l('0%', '0%'), l('en 11，zh 3（es、de 消失）', 'en 11, zh 3 (es and de gone)')],
          ],
        },
        {
          t: 'list',
          items: [
            l('**符号占比规则几乎只打在代码上**：默认 release 中 7 篇代码文档的符号占比在 0.07–0.28 之间，自然语言大多低于 0.1。web 一篇没少，code 从 7 篇变成 1 篇。', '**The symbol-ratio rule lands almost only on code**: the 7 code documents of the default release have symbol ratios of 0.07–0.28 while natural language is mostly below 0.1. Web loses nothing; code goes from 7 documents to 1.'),
            l('**长度规则与分词方式耦合**：中文按单字计数，所以一句中文有 27–31 个“词”，而同样长度的西班牙语、德语句子只有 18–19 个——门槛提到 20，es 和 de 全部消失，zh 不受影响。同一个数字对不同语言不是同一把尺子。', '**The length rule is coupled to how words are counted**: Chinese is counted per character, so a Chinese sentence has 27–31 "words" while Spanish and German sentences of similar length have 18–19. Raise the bar to 20 and es and de vanish while zh is untouched. The same number is not the same ruler for different languages.'),
            l('**这些数字说明了什么、没说明什么**：它们说明过滤是对数据分布的修改，必须按领域、按语言审计。它们不说明哪种配置训出的模型更好——本站没有、也不会伪造“质量分 → 模型能力”的函数。', '**What these numbers show and do not show**: they show that filtering edits the data distribution and has to be audited by domain and by language. They do not show which configuration trains a better model; this site has no function from "quality score" to model ability and will not invent one.'),
          ],
        },
        {
          t: 'code',
          lang: 'json',
          kind: 'illustrative',
          caption: l('一条样本的 metadata（由引擎对 `doc_009` 的输出整理而成；来源与联系方式均为虚构）', 'Metadata of one sample (assembled from the engine\'s output for `doc_009`; source and contact string are invented)'),
          code: `{
  "doc_id": "doc_009",
  "source": "crawl/forum",              // provenance: where it came from
  "domain": "web",
  "language": "en",                     // tag declared by the source
  "licence": "permissive",              // usage-rights tag: permissive | unknown | restricted
  "content_hash": "<fnv1a-32 of the dedup key>",
  "history": [
    { "stage": "ingest",    "action": "kept" },
    { "stage": "extract",   "action": "kept" },
    { "stage": "normalize", "action": "kept" },
    { "stage": "licence",   "action": "kept" },
    { "stage": "pii",       "action": "modified", "detail": "redacted_contacts=1" },
    { "stage": "language",  "action": "kept" },
    "...",
    { "stage": "release",   "action": "kept" }
  ]
}`,
        },
        {
          t: 'list',
          items: [
            l('**Provenance**（`source`）：出了问题可以按来源整体回溯或下线。', '**Provenance** (`source`): when something goes wrong, a whole source can be traced or withdrawn.'),
            l('**使用权限标记**（`licence`）：fixture 用 permissive / unknown / restricted 三档虚构标签；默认丢弃 restricted。`unknown` 留还是不留是一个政策决定，流水线的职责是让这个决定可配置、可追溯。', '**Usage-rights tag** (`licence`): the fixture uses three invented levels, permissive / unknown / restricted, and drops restricted by default. Whether `unknown` stays is a policy decision; the pipeline\'s duty is to make that decision configurable and traceable.'),
            l('**敏感信息处理记录**：`doc_009` 中的虚构邮箱被替换为 `<EMAIL>`，并在 history 中记下替换了几处。记录“做过什么处理”与处理本身同样重要：下游才知道占位符是处理结果而不是原文。本站的规则只识别邮箱样式的字符串，是一个示意，不是 PII 检测方案。', '**Record of sensitive-data handling**: the invented e-mail address in `doc_009` is replaced by `<EMAIL>` and the history notes how many replacements were made. Recording what was done matters as much as doing it: downstream then knows the placeholder is a processing result, not original text. The rule here recognises only e-mail-shaped strings; it is an illustration, not a PII detection scheme.'),
          ],
        },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('只做 exact dedup', 'Exact dedup only'),
      when: l('成本敏感、无法容忍误删时的底线；总是值得先做。', 'The baseline when cost matters and wrongful deletion is unacceptable; always worth doing first.'),
      cost: l('一个词、一个页脚的差异就能逃过；fixture 中只抓到 2 对，漏掉另外 3 对 near-dup。', 'A single word or a footer is enough to escape; on the fixture it catches 2 pairs and misses the 3 near-duplicates.'),
    },
    {
      option: l('Near dedup，高阈值（如 0.9）', 'Near dedup, high threshold (e.g. 0.9)'),
      when: l('模板多、短文本多、宁可留下重复也不误删不同内容时。', 'With many templates and short texts, when keeping duplicates is preferable to deleting distinct content.'),
      cost: l('召回低：fixture 在 0.9 下一对 near-dup 都抓不到（保留 30 篇）。', 'Low recall: at 0.9 the fixture catches no near-duplicate at all (30 documents kept).'),
    },
    {
      option: l('Near dedup，低阈值（如 0.5–0.6）', 'Near dedup, low threshold (e.g. 0.5–0.6)'),
      when: l('已先剥离模板，且重复带来的浪费明显大于误删的损失时。', 'After templates have been stripped, and when the waste from duplicates clearly outweighs the loss from wrongful deletion.'),
      cost: l('误删增多：0.6 删掉不同商品的 `doc_012`；到 0.55 以下才抓到改名的代码 `doc_022`。', 'More wrongful deletions: 0.6 removes `doc_012`, a different product; the renamed code `doc_022` is only caught at 0.55 or lower.'),
    },
    {
      option: l('MinHash + LSH 候选检索 vs 全部两两比较', 'MinHash + LSH candidate search vs all pairs'),
      when: l('文档数使 N² 不可行时必须用 LSH；小集合或需要一个无漏检基准时用全部两两比较。', 'LSH is mandatory once N² is infeasible; all pairs suits small sets or when a no-miss baseline is needed.'),
      cost: l('LSH 有静默漏检，由 (b, r) 决定；需要签名的存储与计算。全部两两比较在 fixture 上是 496 次而不是 6 次。', 'LSH has silent misses governed by (b, r) and needs signatures stored and computed. All pairs costs 496 comparisons on the fixture instead of 6.'),
    },
    {
      option: l('Semantic dedup（embedding + 聚类；本站未实现）', 'Semantic dedup (embeddings + clustering; not implemented here)'),
      when: l('改写、翻译、同义重述是主要重复来源时。', 'When paraphrases, translations and restatements are the main source of duplication.'),
      cost: l('需要对全量语料做 embedding 推理；结果依赖模型与阈值，更难审计，也更容易把“主题相近”误当成“重复”。', 'Requires embedding inference over the whole corpus; results depend on model and threshold, are harder to audit, and more easily mistake "same topic" for "duplicate".'),
    },
  ],

  bridge: [
    {
      concept: l('主键去重 / 记录链接（entity resolution）', 'Primary-key dedup / record linkage (entity resolution)'),
      link: l('Exact dedup 就是按内容哈希去重；near dedup 与 entity resolution 结构相同：blocking（这里是 LSH）找候选，再精确比对，再聚类。', 'Exact dedup is dedup on a content hash; near dedup has the structure of entity resolution: blocking (here LSH) finds candidates, then exact comparison, then clustering.'),
      boundary: l('数仓里“重复”有业务定义（同一客户）；语料里没有真值，“是否算重复”取决于它对训练的影响，而这无法从数据本身直接读出。', 'In a warehouse "duplicate" has a business definition (the same customer); a corpus has no ground truth, and whether something counts as a duplicate depends on its effect on training, which cannot be read off the data.'),
    },
    {
      concept: l('数据质量规则与 quarantine', 'Data-quality rules and quarantine'),
      link: l('质量过滤就是带阈值的 DQ 规则；被丢弃的记录带原因保存，对应 quarantine 表。', 'Quality filters are DQ rules with thresholds; dropped records kept with a reason correspond to a quarantine table.'),
      boundary: l('DQ 规则判断“这条记录对不对”（schema、取值范围），有明确对错；语料过滤判断“这条文本值不值得学”，是分布层面的取舍——删掉的也可能是正确而稀有的内容。', 'DQ rules judge whether a record is correct (schema, value range) and have a right answer; corpus filters judge whether a text is worth learning from, a distribution-level trade-off in which what is deleted may be correct and rare.'),
    },
    {
      concept: l('数据血缘（lineage）', 'Data lineage'),
      link: l('transformation history 与 manifest 就是行级与数据集级的 lineage。', 'Transformation history and manifest are row-level and dataset-level lineage.'),
      boundary: l('表级 lineage 通常只到“哪张表由哪些表生成”；这里需要到单条样本、单个阈值——因为要回答的问题是“这篇文档为什么不在里面”。', 'Table-level lineage usually stops at "which tables produced this table"; here it has to reach single samples and single thresholds, because the question is "why is this document not in there?".'),
    },
    {
      concept: l('训练 / 测试划分', 'Train / test split'),
      link: l('与 ML 中防止 leakage 的划分原则一脉相承。', 'In line with the splitting principles that prevent leakage in ML.'),
      boundary: l('传统划分对象是同一张表里的行；预训练的评测集是外部的、会被爬进语料的 benchmark，必须做跨数据集的重合检查，而且每次评测集更新都要重做。', 'Classic splits act on rows of one table; pretraining evaluation sets are external benchmarks that get crawled into the corpus, so a cross-dataset overlap check is required and has to be redone whenever the evaluation set changes.'),
    },
  ],

  transfer: {
    q: l(
      '新接入一个代码仓库来源，占原始 token 的 30%。默认流水线跑完后 code 只占发布语料的 12%。你会按什么顺序排查？哪些发现说明是流水线的问题，哪些说明是数据本身的特点？',
      'A new code-repository source is onboarded and makes up 30% of raw tokens. After the default pipeline, code is only 12% of the released corpus. In what order do you investigate? Which findings indicate a pipeline problem and which a property of the data itself?',
    ),
    a: l(
      '按 stage 看 funnel，并且按 domain 分开看——整体保留率正常不代表每个领域都正常。① 质量过滤：符号占比、行重复这类为自然语言设计的规则是否在大量删除代码（fixture 中把 maxSymbolRatio 降到 0.1，code 从 7 篇变成 1 篇）；licence 头反复出现是否触发了重复行规则（`doc_025`）。这是流水线问题，应当对 code 使用单独的规则。② exact / near dedup：代码仓库确实有大量 fork 和 vendored 副本，被删是数据特点；但要抽查被删的簇，确认删的是副本而不是共用样板的不同文件。③ licence 过滤：被删是政策结果，不是 bug，但要确认标签本身可靠。④ 最后核对口径：30% 是按 token 算的，12% 是按文档还是 token？口径不同时两个数不可比。每一步的依据都应来自 history 中记录的 reason 与测量值，而不是猜。',
      'Read the funnel stage by stage and separately per domain; a normal overall retention does not mean every domain is normal. ① Quality filters: are rules designed for natural language, such as symbol ratio and repeated lines, deleting large amounts of code (on the fixture, lowering maxSymbolRatio to 0.1 takes code from 7 documents to 1), and do repeated licence headers trigger the repeated-lines rule (`doc_025`)? That is a pipeline problem; code should get its own rules. ② Exact / near dedup: repositories really do contain many forks and vendored copies, and removing them is a property of the data, but sample the removed clusters to confirm that copies, not distinct files sharing boilerplate, were removed. ③ Licence filtering: removals are a policy outcome, not a bug, though the reliability of the tags should be confirmed. ④ Finally check the unit: 30% was by tokens; is 12% by documents or by tokens? With different units the two figures are not comparable. Each step should rest on the reasons and measured values recorded in the histories, not on guesses.',
    ),
  },

  interview: [
    {
      q: 'Walk me through how you would deduplicate a web-scale text corpus. What is the difference between exact, near and semantic deduplication?',
      explainZh: '考察是否能把三种去重对应到三个不同的问题与成本级别，是否理解 MinHash 是估计、LSH 是候选检索、最后仍需验证，以及阈值在不同内容类型上的不同后果。',
      answerEn:
        'I would layer it by cost. First normalise text and do exact dedup on a content hash: cheap, embarrassingly parallel, no false positives, but it misses anything that differs by a word or a footer. Second, near dedup: represent each document as a set of shingles, define similarity as Jaccard and pick a threshold. Comparing all pairs is quadratic, so I compute MinHash signatures and use LSH banding to propose candidate pairs; the band and row counts set an S-curve that trades missed pairs against verification work. MinHash only estimates Jaccard with a standard deviation of about sqrt(J(1−J)/n), so depending on the budget I either verify candidates with exact Jaccard or accept the estimate and state its error. Then I cluster and keep one representative per cluster. The threshold is content-dependent: templated pages with different payloads can score above it and be deleted wrongly, while code with renamed identifiers can score well below it and be missed; so I strip boilerplate first and consider separate settings per domain. Third, semantic dedup with embeddings and clustering targets paraphrases and translations; it costs an inference pass over the corpus and is harder to audit, so I would use it selectively. Throughout I keep per-document reasons and cluster ids so that removals can be sampled and reviewed, and I treat evaluation contamination as a separate check against the evaluation sets.',
      followUps: [
        'How do the number of bands and rows change recall and cost? What happens exactly at the threshold?',
        'Which document of a cluster do you keep, and does that choice matter?',
        'How would you measure the false-deletion rate of your near-dedup step?',
      ],
      mistakes: [
        l('把 MinHash 估计值当成精确 Jaccard 来报告。', 'Reporting the MinHash estimate as if it were exact Jaccard.'),
        l('认为阈值越低去重越“干净”，不提模板文本的误删。', 'Believing a lower threshold is simply "cleaner" without mentioning wrongful deletion of templated text.'),
        l('把 LSH 说成“相似度算法”——它是候选检索，漏检是静默的。', 'Describing LSH as a "similarity algorithm": it is candidate search, and its misses are silent.'),
      ],
    },
    {
      q: 'Your model scores surprisingly well on a benchmark. How do you check for training/evaluation contamination, and why is a random split not sufficient?',
      explainZh: '考察是否区分“集合内重复”与“训练 / 评测泄漏”，以及是否了解字面重合检查的能力边界。',
      answerEn:
        'Contamination is a different question from duplicates inside the training set: a leaked benchmark item can be unique in the corpus, so training-set dedup never touches it. A random split does not help because the benchmark is an external fixed set: its items, or pages quoting them, enter the corpus through collection, and a random split of data that already contains near-copies just puts copies on both sides. So I would run an explicit overlap check of training documents against every evaluation set: exact hashes of normalised items first, then n-gram or shingle overlap with a threshold to catch reformatted copies, and record for each hit which evaluation item it matched. I would state the limits: lexical checks miss paraphrases, translations and answer-only leaks, and a loose threshold deletes legitimate on-topic text. Because the data release is immutable, the fix is a new release with the hits removed, plus a note on which evaluation-set version was checked. For the surprising score itself I would also compare performance on items with and without detected overlap, and on a freshly written held-out set if one is available, before attributing the result to the model.',
      followUps: [
        'The evaluation set is updated after your corpus was released. What do you do?',
        'How would you handle a benchmark whose answers, but not questions, appear in the corpus?',
      ],
      mistakes: [
        l('回答“我们已经去重过了”。', 'Answering "we already deduplicated".'),
        l('认为随机划分训练 / 验证集就排除了泄漏。', 'Believing a random train / validation split rules out leakage.'),
        l('声称字面检查可以证明“没有污染”——它只能证明“没有检测到字面重合”。', 'Claiming a lexical check proves "no contamination": it only shows that no lexical overlap was detected.'),
      ],
    },
    {
      q: 'A teammate proposes tightening the quality filters because "cleaner data gives a better model". How do you respond?',
      explainZh: '考察是否意识到过滤会改变领域与语言分布，是否坚持用可审计统计而不是未经验证的质量分来做决定。',
      answerEn:
        'I would not accept or reject it on the slogan. A filter changes the amount of data and its composition at once, so the first thing I ask for is the per-stage funnel broken down by domain and language, before and after the change, with a sample of what is newly removed. Heuristics tuned for prose, such as symbol ratio or minimum length, remove code, tables, math and short-form text disproportionately, and length measured in "words" is not the same ruler across languages. If the change shifts the mix, that may be intended, but then it is a decision about the mix and should be made explicitly, possibly with per-domain rules, and compensated in the mixing stage if needed. Whether the stricter filter gives a better model is an empirical question for a controlled training comparison at matched token budget; a quality score is not a known function of final capability. What I can guarantee as the data owner is auditability: every dropped document has a reason and a measured value, the configuration is part of the release id, and the old release remains available for comparison.',
      followUps: ['How would you design the comparison so that the effect of the filter is not confounded with having fewer tokens?', 'When is removing more data clearly right?'],
      mistakes: [
        l('只看整体保留率，不按领域 / 语言拆分。', 'Looking only at overall retention without a breakdown by domain and language.'),
        l('用一个启发式质量分直接推断模型效果。', 'Inferring model quality directly from a heuristic quality score.'),
      ],
    },
  ],

  sources: ['datatrove', 'nemo-curator'],

  assumptions: [
    l('语料是 40 篇为本站编写的合成文档，覆盖普通文本、代码、近重复、模板、短文本、多语言、受限授权与评测题副本；来源、licence 和联系方式均为虚构。', 'The corpus is 40 synthetic documents written for this site, covering plain text, code, near-duplicates, templates, short texts, several languages, a restricted licence and copies of evaluation items; sources, licences and contact strings are invented.'),
    l('本章所有计数、Jaccard 值与分布都是本站引擎在该 fixture 上的输出，可在 Lab A 中复现；它们不代表任何真实语料的比例。', 'Every count, Jaccard value and distribution in this chapter is the output of this site\'s engine on that fixture and can be reproduced in Lab A; none represents the proportions of a real corpus.'),
    l('质量规则是三条可手算的启发式；语言取自来源声明的标签；敏感信息处理只识别邮箱样式的字符串。它们用于说明机制，不构成可用于生产的方案。', 'Quality rules are three heuristics computable by hand; language is the tag declared by the source; sensitive-data handling recognises only e-mail-shaped strings. They illustrate mechanisms and are not a production scheme.'),
    l('MinHash / LSH 是独立编写的教学实现（32 位 FNV-1a 加线性同余置换）。S 曲线公式假设哈希函数独立。', 'MinHash / LSH is an independently written teaching implementation (32-bit FNV-1a plus linear congruential permutations). The S-curve formula assumes independent hash functions.'),
    l('Semantic dedup 仅作为概念讲解，未实现，也未运行任何 embedding 模型。', 'Semantic dedup is explained as a concept only; it is not implemented and no embedding model is run.'),
    l('本站不提供从过滤阈值或“质量分”到模型能力的任何函数。', 'This site provides no function from filter thresholds or a "quality score" to model ability.'),
  ],

  extensions: [
    {
      title: l('概念拓展：semantic dedup', 'Concept card: semantic dedup'),
      body: l(
        '字面方法比较的是 token 是否相同；semantic dedup 比较的是向量是否相近：先用 embedding 模型把每篇文档映射成向量，再聚类，在簇内按相似度阈值去重（NeMo Curator 的文档就是这样描述的）。它针对的是 `doc_001` / `doc_013` 这类字面 Jaccard 为 0 的同内容文档。代价是一次全量推理、对模型与阈值的依赖，以及“相近”不等于“重复”带来的误删风险。本站没有实现它。',
        'Lexical methods compare whether tokens are the same; semantic dedup compares whether vectors are close: map each document to a vector with an embedding model, cluster, and deduplicate within clusters by a similarity threshold (this is how the NeMo Curator documentation describes it). It targets same-content documents with a lexical Jaccard of 0, such as `doc_001` / `doc_013`. The costs are an inference pass over everything, dependence on model and threshold, and the risk of wrongful deletion because "close" is not "duplicate". It is not implemented on this site.',
      ),
    },
    {
      title: l('SFT 数据的去重与泄漏', 'Dedup and leakage in SFT data'),
      body: l(
        '与预训练主线不同，supervised fine-tuning 的样本是（prompt, response）对，数量小得多。同一个 prompt 模板配不同内容是正常的，按整条文本做 near dedup 会大量误删；更常见的做法是按字段分别比较。泄漏的风险反而更集中：评测题常常与训练样本同源。',
        'Unlike the pretraining main line, supervised fine-tuning samples are (prompt, response) pairs and far fewer. The same prompt template with different content is normal, so near dedup over whole texts deletes wrongly on a large scale; comparing field by field is more common. Leakage risk is more concentrated, since evaluation items often share a source with training samples.',
      ),
    },
    {
      title: l('多模态语料', 'Multimodal corpora'),
      body: l(
        '图文数据的“重复”有更多维度：同一张图配不同文字、同一段文字配不同裁剪的图。字面 shingle 只适用于文本一侧；图像一侧需要感知哈希或 embedding。本章的机制（候选检索 → 验证 → 聚类 → 记录原因）仍然适用，相似度的定义需要更换。',
        'In image-text data "duplicate" has more dimensions: one image with different captions, one caption with differently cropped images. Lexical shingles apply to the text side only; the image side needs perceptual hashes or embeddings. The mechanism of this chapter (candidate search → verification → clustering → recorded reasons) still applies; the definition of similarity has to change.',
      ),
    },
  ],
};
