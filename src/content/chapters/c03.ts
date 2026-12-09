import { l } from '@/app/i18n';
import type { Chapter } from '../types';

/**
 * Chapter 03. Every number in the worked examples was read from the site's engines
 * (engine/tokens.ts, engine/mix.ts, engine/run.ts with the default run); tests/tokens.test.ts pins them.
 */
export const chapter: Chapter = {
  id: 'c03',
  n: 3,
  path: 'pretrain',
  title: l('Tokenization、Packing 与 Mixing', 'Tokenization, Packing and Mixing'),
  question: l('一批清洗好的文档，怎样变成模型每一步真正拿到的张量？中间哪些选择会悄悄改变训练目标？', 'How does a batch of cleaned documents become the tensors the model actually receives at each step, and which choices on the way quietly change the training objective?'),

  scenario: [
    l(
      'Atlas 教学语料中有 6 篇短文档，共 172 个 token。按「每篇一条 sequence、不足补 padding」装进长度 64 的 sequence，需要 6 条、384 个 slot，其中 206 个（53.6%）是 padding。有人把 packing policy 改成「跨文档连续拼接」，padding 降到 14 个（7.3%），sequence 从 6 条变成 3 条，仪表盘上的「packing efficiency」一下子好看了。',
      'Six short documents of the Atlas teaching corpus hold 172 tokens. Placed one per sequence of length 64 with padding, they need 6 sequences and 384 slots, of which 206 (53.6%) are padding. Someone switches the packing policy to "concatenate across documents": padding falls to 14 slots (7.3%), 6 sequences become 3, and the "packing efficiency" dashboard suddenly looks good.',
    ),
    l(
      '但同一次改动里还发生了三件仪表盘没有显示的事：后一篇文档现在能 attend 到前一篇；出现了 5 个「输入是上一篇的 EOS、答案是下一篇第一个 token」的 loss target；还有 2 个原本有答案的 token 因为恰好落在 sequence 的最后一格而失去了 target。同一周，另一位同事把 mixture 配置写成 `web: 0.5, code: 0.3, math: 0.2`，训练日志里 code 的 token 占比却是 36.9%。',
      'Three things happened in the same change that the dashboard did not show: a later document can now attend to the earlier one; 5 loss targets appeared whose input is the previous document\'s EOS and whose answer is the first token of the next; and 2 tokens that used to have an answer lost their target because they landed in the last slot of a sequence. In the same week a colleague wrote the mixture as `web: 0.5, code: 0.3, math: 0.2`, and the training log showed code at 36.9% of tokens.',
    ),
    l('这一章要回答：这些数字从哪里来，哪些是效率问题，哪些其实是训练目标被改了。', 'This chapter explains where these numbers come from, which of them are efficiency questions, and which are really changes to the training objective.'),
  ],

  predict: {
    prompt: l(
      '6 篇文档共 172 个 source token，sequence length = 64。从「每篇一条 + padding」改成「跨文档连续拼接」（不屏蔽边界 target），padding 从 53.6% 降到 7.3%。有效 loss target 的数量会怎样变化？',
      'Six documents hold 172 source tokens; sequence length is 64. Switching from "one per sequence + padding" to "concatenate across documents" (boundary targets kept) cuts padding from 53.6% to 7.3%. What happens to the number of loss targets?',
    ),
    options: [
      {
        label: l('大约翻倍：padding 少了一半多，省下的 slot 都变成了有效 target。', 'It roughly doubles: more than half the padding is gone, and the freed slots became targets.'),
        correct: false,
        feedback: l(
          '不对。padding 减少是因为 sequence 从 6 条变成 3 条，总 slot 数从 384 降到 192；source token 仍然是 172 个，没有新内容可学。loss target 由 labels 逐位决定，不由 padding 比例决定。',
          'No. Padding fell because 6 sequences became 3, so total slots dropped from 384 to 192; there are still 172 source tokens and nothing new to learn. Loss targets are decided position by position by the labels, not by the padding share.',
        ),
      },
      {
        label: l('从 172 变成 175：多了 5 个跨文档 target，少了 2 个落在 sequence 末尾的 target。', 'From 172 to 175: 5 cross-document targets are added and 2 targets at sequence ends are lost.'),
        correct: true,
        feedback: l(
          '正确。拼接后 5 个文档边界都落在 sequence 内部，EOS 位置多了「预测下一篇第一个 token」的 target（+5）；178 个 slot 的 stream 在第 64、128 格被切开，这两格的 token 在本 sequence 内没有下一个 token（−2）；最后一个 EOS 之后是 padding，和原来一样没有 target。数量几乎没变，变的是其中 5 个 target 的含义。',
          'Correct. After concatenation all 5 document boundaries fall inside sequences, so each EOS position gains a "predict the first token of the next document" target (+5); the 178-slot stream is cut after slots 64 and 128, and the tokens there have no next token inside their sequence (−2); the final EOS is followed by padding and has no target, as before. The count barely moved; what changed is the meaning of 5 of the targets.',
        ),
      },
      {
        label: l('完全不变：同样的 172 个 token，怎么装都是 172 个 target。', 'Exactly unchanged: the same 172 tokens give 172 targets however they are packed.'),
        correct: false,
        feedback: l(
          '这对「多文档装箱并互相隔离」成立（它确实仍是 172），但对连续拼接不成立：边界处多出跨文档 target，sequence 切口处又丢掉 target。数量相等要靠逐位核对，不能假设。',
          'That holds for "pack several documents, isolated" (still 172 there), but not for concatenation: boundaries gain cross-document targets and sequence cuts lose targets. Equality has to be checked position by position, not assumed.',
        ),
      },
      {
        label: l('减少：EOS 会阻断 attention，所以每篇文档的第一个 token 无法被预测。', 'It falls: EOS blocks attention, so the first token of each document cannot be predicted.'),
        correct: false,
        feedback: l(
          '不对。EOS 只是词表里的一个 token，它不改变 attention mask。拼接后下一篇文档的每个位置都能看到 EOS 以及 EOS 之前的整篇文档；要隔离必须显式改 mask。',
          'No. EOS is just a token in the vocabulary and does not change the attention mask. After concatenation every position of the next document can see the EOS and the whole document before it; isolation requires an explicit change to the mask.',
        ),
      },
    ],
  },

  panels: [
    {
      id: 'b.tokens',
      task: l(
        '先选 `doc_001`（英文）再选 `doc_013`（中文），比较字符、UTF-8 字节、空白分隔的词和 token 四个计数：中文那篇是 32 字符 / 92 字节 / 1 个「词」/ 32 token。再把来源切到自由输入，观察不在词表里的片段如何退回成 byte-fallback token。最后把窗口起点拖到文档末尾附近，在训练视图里找出 EOS、padding，以及 label 为 −100 的每一格，说出各自为什么没有 target。',
        'Pick `doc_001` (English), then `doc_013` (Chinese), and compare the four counts — characters, UTF-8 bytes, whitespace-separated words and tokens: the Chinese document is 32 characters / 92 bytes / 1 "word" / 32 tokens. Switch the source to free text and watch pieces outside the vocabulary fall back to byte tokens. Finally drag the window start close to the document\'s end and, in the training view, find the EOS, the padding and every slot whose label is −100, and say why each has no target.',
      ),
    },
    {
      id: 'b.packing',
      task: l(
        '把 sequence length 设为 64、文档数保持 6。依次切换三种 policy，记录 sequences、padding 占比、有效 loss targets、跨文档 targets：应当得到 6 / 53.6% / 172 / 0，3 / 7.3% / 175 / 5，3 / 7.3% / 172 / 0。然后在 concat 下打开「屏蔽文档边界处的 target」，看 target 变成 170，而 mask 网格完全没变——这就是 loss mask 与 attention mask 的区别。最后对比 concat 与 isolated 的 mask 网格：一个完整下三角，一个 block-diagonal。',
        'Set sequence length to 64 and keep 6 documents. Switch through the three policies and note sequences, padding share, loss targets and cross-document targets: you should get 6 / 53.6% / 172 / 0, then 3 / 7.3% / 175 / 5, then 3 / 7.3% / 172 / 0. Under concat, turn on "ignore the target at document boundaries" and see targets become 170 while the mask grid does not change at all — that is the difference between the loss mask and the attention mask. Finally compare the mask grids of concat and isolated: one full lower triangle, one block-diagonal.',
      ),
    },
    {
      id: 'b.mixing',
      task: l(
        '保持默认权重 5 / 3 / 2、预算 2200。读对照表：按 token 抽样时 token 占比是 49.5% / 30.0% / 20.5%，按文档抽样时 token 占比是 42.4% / 36.9% / 20.7%。点击 `doc_021`，确认它出现两次且 occurrence_id 不同。然后关掉「允许重复」：三个领域全部耗尽，只抽到 916 个 token，权重不再起作用。再把 Code 权重调到 6 并重新允许重复，看 Code 需要读几遍才能凑够份额。',
        'Keep the default weights 5 / 3 / 2 and budget 2200. Read the comparison table: sampling by token gives token shares 49.5% / 30.0% / 20.5%, sampling by document gives token shares 42.4% / 36.9% / 20.7%. Click `doc_021` and confirm it appears twice with different occurrence ids. Then turn off "allow repeats": all three domains are exhausted, only 916 tokens are drawn, and the weights no longer matter. Raise the Code weight to 6 with repeats allowed again and see how many passes Code needs to fill its share.',
      ),
    },
  ],

  plain: [
    l(
      '模型不读文字，它读整数。**tokenizer** 把文本切成片段并把每个片段映射成一个 **token id**；模型用这个 id 去查 embedding 表。所以 tokenizer 不是预处理里可有可无的一步，而是数据集和模型之间的接口：换一个词表，同一句话的 id 序列、长度、能装进多少条 sequence 全都会变。正因为如此，tokenizer 必须和数据集 release、checkpoint 一样带版本号，并被它们记录。',
      'A model does not read text; it reads integers. A **tokenizer** cuts text into pieces and maps each piece to a **token id**, which the model uses to look up a row of its embedding table. So the tokenizer is not an optional preprocessing step but the interface between dataset and model: with another vocabulary the same sentence gets a different id sequence, a different length and a different number of sequences. That is why a tokenizer must carry a version, like a dataset release and a checkpoint, and be recorded by both.',
    ),
    l(
      '训练一个 decoder-only 语言模型，目标是「看到前面的 token，预测下一个」。于是一条 sequence 需要的不只是输入：还要有答案（**labels**，就是输入向左错开一位）、有「谁能看谁」的规则（**attention mask**）、有「哪些位置的预测计分」的规则（**loss mask**），以及每个 token 的位置编号（**position ids**）。这五样东西长度相同、逐位对齐，但各管各的事。',
      'Training a decoder-only language model means "see the tokens so far, predict the next one". A sequence therefore needs more than inputs: the answers (**labels**, the inputs shifted one position to the left), a rule for who may look at whom (the **attention mask**), a rule for which positions\' predictions are scored (the **loss mask**), and a position number for every token (**position ids**). The five have the same length and are aligned position by position, but each governs something different.',
    ),
    l(
      '文档长短不一，而 GPU 喜欢形状固定的张量。把文档装进定长 sequence 有几种做法：短的补 **padding**，长的 **truncation** 或切成几段，把所有文档首尾相接再按长度切（**concatenation**），或者把几篇短文档装进同一条 sequence 但让它们互相看不见（隔离的 **packing**）。这些做法的 padding 比例差别很大，但它们不只是「效率不同」：有的让文档之间可以互相 attend，有的在文档边界制造出新的预测目标。',
      'Documents differ in length while GPUs prefer tensors of fixed shape. There are several ways to place documents into fixed-length sequences: **pad** the short ones, **truncate** or split the long ones, join all documents end to end and cut every so many tokens (**concatenation**), or put several short documents into one sequence while keeping them invisible to each other (isolated **packing**). These differ a lot in padding share, but they are not merely "more or less efficient": some let documents attend to one another, and some create new prediction targets at document boundaries.',
    ),
    l(
      '一个常见误解是「文档之间放了 EOS，所以它们是隔开的」。**EOS 只是一个 token**：它告诉模型「这里文本结束了」，模型可以学会预测它，但它不会改变 attention mask。要让后一篇文档看不到前一篇，必须显式把 mask 改成 block-diagonal。同样，把边界处的 label 设成「忽略」只影响算不算分，不影响模型看到了什么。',
      'A common misreading is "there is an EOS between documents, so they are separated". **EOS is only a token**: it tells the model "the text ends here" and the model can learn to predict it, but it does not change the attention mask. To stop a later document from seeing an earlier one, the mask itself must be made block-diagonal. Likewise, setting the label at a boundary to "ignore" changes only what is scored, not what the model sees.',
    ),
    l(
      '最后是 **mixing**：训练流通常由多个来源按比例混合。「Web 50%、Code 30%、Math 20%」这句话在说清单位之前没有确定含义：按文档数、按 sequence 数还是按 token 数，得到的实际 token 构成并不相同，因为各领域的文档长度不同。小领域要占到大份额就必须重复读（**oversampling**），这本身是合法的设计，但每次重复都应当留下可审计的记录，才能和「管道出错导致的重复」区分开。',
      'Finally, **mixing**: a training stream is usually a blend of several sources in set proportions. "Web 50%, Code 30%, Math 20%" has no definite meaning until its unit is stated: by documents, by sequences or by tokens, the realised token composition differs, because documents in different domains differ in length. A small domain can only reach a large share by being read repeatedly (**oversampling**), which is a legitimate design, but each repeat should leave an auditable record so that it can be told apart from a duplicate caused by a pipeline bug.',
    ),
    l(
      '贯穿全章的一条提醒：**packing efficiency 不是模型质量**。padding 少说明 GPU 少算了无用的 slot；它不说明有效 loss target 变多了，更不说明模型学得更好。mask 或边界处理一变，训练目标就可能变了，这需要按训练目标来评估，而不是按填充率。',
      'One reminder runs through the chapter: **packing efficiency is not model quality**. Less padding means the GPU computes fewer useless slots; it does not mean there are more loss targets, let alone a better model. Once masks or boundary handling change, the training objective may have changed, and that has to be judged against the objective, not against the fill rate.',
    ),
  ],

  deep: [
    {
      title: l('四种计数单位，以及 tokenizer 为什么是版本化依赖', 'Four units of counting, and why the tokenizer is a versioned dependency'),
      blocks: [
        { t: 'p', s: l('同一段文本至少有四种「长度」。它们经常被混用，但数值可以相差数倍：', 'The same text has at least four "lengths". They are often used interchangeably but can differ several-fold:') },
        {
          t: 'table',
          head: [l('文本', 'Text'), l('字符（code points）', 'Characters (code points)'), l('UTF-8 字节', 'UTF-8 bytes'), l('空白分隔的词', 'Whitespace words'), l('Token（教学 tokenizer）', 'Tokens (teaching tokenizer)')],
          rows: [
            [l('`doc_001`，英文', '`doc_001`, English'), l('110', '110'), l('110', '110'), l('19', '19'), l('29', '29')],
            [l('`doc_013`，中文', '`doc_013`, Chinese'), l('32', '32'), l('92', '92'), l('1', '1'), l('32', '32')],
            [l('自由输入 `Zürich ☃ 你好, tokenizer v2!`', 'Free text `Zürich ☃ 你好, tokenizer v2!`'), l('26', '26'), l('33', '33'), l('5', '5'), l('29（其中 23 个 byte-fallback）', '29 (23 of them byte-fallback)')],
          ],
        },
        {
          t: 'list',
          items: [
            l('**字节**是存储和 I/O 的单位：对象大小、shard 大小、吞吐（MB/s）都按字节算。', '**Bytes** are the unit of storage and I/O: object size, shard size and throughput (MB/s) are counted in bytes.'),
            l('**字符**是人读到的单位，但一个字符可以占 1–4 个 UTF-8 字节：32 个汉字是 92 字节（其中的标点已被归一化成 1 字节的 ASCII）。', '**Characters** are what a person reads, but one character takes 1–4 UTF-8 bytes: 32 Chinese characters are 92 bytes (the punctuation among them was normalized to 1-byte ASCII).'),
            l('**词**依赖语言：中文没有空白分词，按空白切这篇文档只有 1 个「词」。用「词数」做跨语言的配额没有意义。', '**Words** depend on the language: Chinese has no whitespace segmentation, so splitting this document on whitespace yields 1 "word". A cross-language quota in "words" means nothing.'),
            l('**Token** 是模型和训练预算的单位：sequence length、context window、每步处理量、loss 的分母都按 token 算。它只在给定 tokenizer 版本时才有定义。', '**Tokens** are the unit of the model and of the training budget: sequence length, context window, work per step and the denominator of the loss are all counted in tokens. They are defined only for a given tokenizer version.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '本站的教学 tokenizer 是基于规则的：按空白、字母串（每 5 个字母一段）、单个数字、单个 CJK 字符、单个符号切分；词表由教学语料生成，共 785 项，其中 id 0–2 是 `<pad>`、`<bos>`、`<eos>`，id 3–258 是 256 个 byte-fallback token。词表里没有的片段按 UTF-8 逐字节编码，所以任何文本都能被编码，代价是 token 数膨胀（上表第三行）。真实系统普遍使用从数据中学习的 subword 词表，具体切分与这里不同；这里要传达的是结构，而不是某个真实词表的行为。',
            'This site\'s teaching tokenizer is rule-based: it splits on whitespace, letter runs (every 5 letters), single digits, single CJK characters and single symbols; its vocabulary is built from the teaching corpus and has 785 entries, of which ids 0–2 are `<pad>`, `<bos>`, `<eos>` and ids 3–258 are 256 byte-fallback tokens. A piece outside the vocabulary is encoded byte by byte, so any text can be encoded at the price of more tokens (third row above). Real systems generally use subword vocabularies learned from data and split differently; what matters here is the structure, not the behaviour of any real vocabulary.',
          ),
        },
        { t: 'h', s: l('为什么必须带版本', 'Why it must be versioned') },
        {
          t: 'p',
          s: l(
            'token id 只是词表里的行号。如果数据用词表 A 编码、模型用词表 B 的 embedding 表去查，程序不会报错——每个 id 都能查到一行向量——但查到的是另一个片段的向量。这是一类不抛异常的错误。因此本站的版本串 `teach-tok-v1-71d817a5` 末尾是词表内容的哈希：词表任何一项改变，版本就变。',
            'A token id is only a row number in a vocabulary. If data is encoded with vocabulary A and the model looks ids up in the embedding table of vocabulary B, nothing fails — every id finds a row — but it is the vector of a different piece. This is a class of error that raises no exception. Hence this site\'s version string `teach-tok-v1-71d817a5` ends in a hash of the vocabulary content: change any entry and the version changes.',
          ),
        },
        {
          t: 'list',
          items: [
            l('**数据集 release** 若保存了 token id（而不是原文），必须记录 tokenizer 版本、special token 的 id 以及 tokenize 之前的归一化规则；否则这些 id 无法解释。', 'A **dataset release** that stores token ids (rather than text) must record the tokenizer version, the ids of the special tokens and the normalization applied before tokenizing; otherwise the ids cannot be interpreted.'),
            l('**Checkpoint** 也要记录它：embedding 表的行数和每一行的含义都由词表决定。本站教学 run 的每个 checkpoint 记录都带 `tokenizer_version` 与 `release_id`。', 'A **checkpoint** must record it too: the number of rows of the embedding table and the meaning of each row are fixed by the vocabulary. Every checkpoint record of this site\'s teaching run carries `tokenizer_version` and `release_id`.'),
            l('换 tokenizer 不是「重跑一步」：token 数变了，packing、sequence 数、mixture 的 token 占比、每步处理量都随之改变，下游的统计要全部重算。', 'Changing the tokenizer is not "re-running one step": token counts change, and with them packing, the number of sequences, the token shares of the mixture and the work per step; every downstream statistic must be recomputed.'),
          ],
        },
      ],
    },
    {
      title: l('一条 sequence 的五个张量：一个走到底的例子', 'The five tensors of a sequence: one example taken all the way'),
      blocks: [
        {
          t: 'p',
          s: l(
            '取 `doc_001` 的前 12 个 token（文档共 29 个 token，所以这个窗口是被截断的，末尾没有 EOS）。下表就是 `b.tokens` 面板默认显示的内容。',
            'Take the first 12 tokens of `doc_001` (the document has 29 tokens, so this window is truncated and has no EOS at its end). The table is what the `b.tokens` panel shows by default.',
          ),
        },
        {
          t: 'table',
          head: [l('slot', 'slot'), l('0', '0'), l('1', '1'), l('2', '2'), l('3', '3'), l('4', '4'), l('5', '5'), l('…', '…'), l('10', '10'), l('11', '11')],
          rows: [
            [l('piece', 'piece'), l('`The`', '`The`'), l('`▁river`', '`▁river`'), l('`▁port`', '`▁port`'), l('`▁opene`', '`▁opene`'), l('`d`', '`d`'), l('`▁in`', '`▁in`'), l('…', '…'), l('`s`', '`s`'), l('`▁carri`', '`▁carri`')],
            [l('`input_ids`', '`input_ids`'), l('297', '297'), l('637', '637'), l('620', '620'), l('608', '608'), l('318', '318'), l('549', '549'), l('…', '…'), l('369', '369'), l('478', '478')],
            [l('`labels`', '`labels`'), l('637', '637'), l('620', '620'), l('608', '608'), l('318', '318'), l('549', '549'), l('654', '654'), l('…', '…'), l('478', '478'), l('−100', '−100')],
            [l('loss mask', 'loss mask'), l('1', '1'), l('1', '1'), l('1', '1'), l('1', '1'), l('1', '1'), l('1', '1'), l('…', '…'), l('1', '1'), l('0', '0')],
            [l('`position_ids`', '`position_ids`'), l('0', '0'), l('1', '1'), l('2', '2'), l('3', '3'), l('4', '4'), l('5', '5'), l('…', '…'), l('10', '10'), l('11', '11')],
            [l('可见位置数', 'visible positions'), l('1', '1'), l('2', '2'), l('3', '3'), l('4', '4'), l('5', '5'), l('6', '6'), l('…', '…'), l('11', '11'), l('12', '12')],
          ],
        },
        {
          t: 'list',
          items: [
            l('`labels[i] = input_ids[i+1]`：slot 0 读到 `The`（297），答案是 `▁river`（637），而 637 正是 slot 1 的输入。labels 不是另一份数据，只是同一串 id 错开一位。', '`labels[i] = input_ids[i+1]`: slot 0 reads `The` (297) and its answer is `▁river` (637), which is exactly the input of slot 1. Labels are not separate data, just the same ids shifted by one.'),
            l('slot 11 的 label 是 −100（本站用它表示「忽略」）：它的下一个 token 在文档里存在，但不在这条 sequence 里，所以没有答案。12 个 slot 只产生 11 个 loss target。', 'Slot 11 has label −100 (this site\'s "ignore" value): its next token exists in the document but not in this sequence, so there is no answer. Twelve slots give only 11 loss targets.'),
            l('causal attention mask 是下三角：slot i 能看到 0 … i，共 i+1 个位置。这保证预测 slot i 的答案时看不到答案本身（它在 i+1）。全部可见 (i, j) 对的数量是 $12 \\times 13 / 2 = 78$。', 'The causal attention mask is lower-triangular: slot i sees 0 … i, i+1 positions in all. That guarantees the answer of slot i (which sits at i+1) is not visible when predicting it. The number of visible (i, j) pairs is $12 \\times 13 / 2 = 78$.'),
          ],
        },
        { t: 'p', s: l('把窗口起点移到 token 24：文档剩下 5 个 token，后面跟 1 个 EOS 和 6 个 padding。这时 5 个真实 token 都有 label（最后一个的答案是 EOS），EOS 之后是 padding 所以没有 label，6 个 padding 也没有：12 个 slot，5 个 loss target。', 'Move the window start to token 24: 5 tokens of the document remain, followed by 1 EOS and 6 padding slots. All 5 real tokens have a label (the last one\'s answer is EOS), the EOS is followed by padding and has none, and neither do the 6 padding slots: 12 slots, 5 loss targets.') },
        { t: 'h', s: l('每个张量控制什么', 'What each tensor controls') },
        {
          t: 'table',
          head: [l('张量', 'Tensor'), l('形状', 'Shape'), l('控制', 'Controls'), l('它不控制', 'Does not control')],
          rows: [
            [l('`input_ids`', '`input_ids`'), l('$[B, S]$ 整数', '$[B, S]$ integers'), l('每个位置查哪一行 embedding', 'Which embedding row each position looks up'), l('哪些位置算分', 'Which positions are scored')],
            [l('`labels`', '`labels`'), l('$[B, S]$ 整数', '$[B, S]$ integers'), l('每个位置的正确答案', 'The correct answer at each position'), l('模型的输入：labels 只进 loss', 'The model input: labels enter the loss only')],
            [l('attention mask', 'attention mask'), l('$[B, S, S]$ 布尔（或可由规则生成）', '$[B, S, S]$ boolean (or generated from a rule)'), l('位置 i 可以读取哪些位置 j 的信息', 'Which positions j position i may read from'), l('位置 i 的预测是否算分', 'Whether position i is scored')],
            [l('loss mask', 'loss mask'), l('$[B, S]$ 0/1（常由 labels 中的忽略值表达）', '$[B, S]$ 0/1 (often expressed by an ignore value in labels)'), l('哪些位置的预测进入 loss 和梯度', 'Which positions\' predictions enter the loss and its gradient'), l('模型在该位置看到了什么', 'What the model saw at that position')],
            [l('`position_ids`', '`position_ids`'), l('$[B, S]$ 整数', '$[B, S]$ integers'), l('模型认为每个 token 处在第几位', 'Where the model believes each token sits'), l('谁能看谁', 'Who may look at whom')],
          ],
        },
        {
          t: 'tex',
          tex: '\\mathcal{L} = -\\frac{1}{\\sum_{b,i} m_{b,i}} \\sum_{b=1}^{B} \\sum_{i=1}^{S} m_{b,i}\\, \\log p_\\theta\\!\\left(y_{b,i} \\mid x_{b,j} : A_{b,i,j} = 1\\right)',
          where: [
            l('$B$：batch 中的 sequence 数；$S$：sequence length（slots）。', '$B$: sequences in the batch; $S$: sequence length (slots).'),
            l('$x_{b,j}$：`input_ids`；$y_{b,i}$：`labels`，在有效位置等于 $x_{b,i+1}$。', '$x_{b,j}$: `input_ids`; $y_{b,i}$: `labels`, equal to $x_{b,i+1}$ at valid positions.'),
            l('$m_{b,i} \\in \\{0,1\\}$：loss mask。分母 $\\sum m$ 是有效 loss target 数（token），不是 $B \\times S$。', '$m_{b,i} \\in \\{0,1\\}$: the loss mask. The denominator $\\sum m$ is the number of loss targets (tokens), not $B \\times S$.'),
            l('$A_{b,i,j} \\in \\{0,1\\}$：attention mask，决定预测位置 $i$ 时可以用哪些 $x_{b,j}$。', '$A_{b,i,j} \\in \\{0,1\\}$: the attention mask, deciding which $x_{b,j}$ may be used when predicting at position $i$.'),
            l('$\\mathcal{L}$：平均每个有效 target 的交叉熵（nats / token）。这里写的是按 token 平均的定义；按 sequence 平均是另一种定义，两者在 target 数不均匀时数值不同。', '$\\mathcal{L}$: mean cross-entropy per loss target (nats per token). This is the per-token mean; a per-sequence mean is a different definition and gives different values when target counts are uneven.'),
          ],
        },
        { t: 'note', s: l('公式里 $m$ 和 $A$ 出现在不同的地方：$m$ 在求和号外面筛选「哪些项计入」，$A$ 在条件概率里面决定「模型能用什么」。这就是两种 mask 不能互相代替的原因。', 'In the formula $m$ and $A$ sit in different places: $m$ selects, outside, which terms are summed; $A$ decides, inside the conditional, what the model may use. That is why the two masks cannot stand in for each other.') },
      ],
    },
    {
      title: l('Padding、truncation、concatenation、packing 与文档边界', 'Padding, truncation, concatenation, packing and document boundaries'),
      blocks: [
        {
          t: 'list',
          items: [
            l('**Padding**：用 `<pad>` 把短 sequence 补到定长。padding 不被 attend、不产生 target，但占 slot，前向和反向都要为它付计算量。', '**Padding**: filling a short sequence to length with `<pad>`. Padding is not attended to and has no target, but it occupies slots and is paid for in both the forward and the backward pass.'),
            l('**Truncation**：文档超过 sequence length 时丢掉后面的部分。被丢的 token 永远不进训练；本站模型对被截断的文档不追加 EOS，因为文本并没有在这里结束。', '**Truncation**: dropping the rest of a document longer than the sequence. The dropped tokens never reach training; this site\'s model appends no EOS to a truncated document, because the text did not end there.'),
            l('**切分（split）**：把超长文档切成多段，每段一条 sequence。token 不丢，但后一段看不到前一段，且每个切口损失一个 target。', '**Splitting**: cutting an over-long document into pieces, one per sequence. No token is lost, but a later piece cannot see the earlier one, and each cut loses one target.'),
            l('**Concatenation**：所有文档接成一条 stream，文档之间放 EOS，再每 $S$ 个 slot 切一刀。几乎没有 padding；文档会跨 sequence 被切开，一条 sequence 里常有多篇文档，且彼此可见。', '**Concatenation**: all documents joined into one stream with EOS between them, then cut every $S$ slots. Almost no padding; documents are cut across sequences, one sequence often holds several documents, and they are visible to each other.'),
            l('**Packing（隔离）**：把若干完整文档装进同一条 sequence（装箱问题，本站用 first-fit decreasing），并用 block-diagonal mask 让它们互不可见。padding 接近拼接，语义接近「每篇一条」。', '**Packing (isolated)**: placing several whole documents into one sequence (a bin-packing problem; this site uses first-fit decreasing) with a block-diagonal mask keeping them invisible to one another. Padding close to concatenation, semantics close to one document per sequence.'),
            l('**Document boundary**：一条 sequence 中从一篇文档的 EOS 到下一篇第一个 token 的位置。它是所有分歧的集中点：这里能不能 attend 过去？这里的 next-token target 算不算？', '**Document boundary**: the position in a sequence where one document\'s EOS is followed by the first token of the next. It is where all the disagreement concentrates: may attention cross it, and does the next-token target there count?'),
          ],
        },
        { t: 'h', s: l('深入例子：6 篇文档，S = 64', 'Worked example: 6 documents, S = 64') },
        { t: 'p', s: l('文档长度（token）：29、27、30、29、24、33，共 172；每篇追加一个 EOS，共 178 个待放置的 slot。', 'Document lengths (tokens): 29, 27, 30, 29, 24, 33, 172 in all; with one EOS appended to each, 178 slots to place.') },
        {
          t: 'table',
          head: [l('Policy', 'Policy'), l('Sequences', 'Sequences'), l('Slots', 'Slots'), l('Padding', 'Padding'), l('Loss targets', 'Loss targets'), l('跨文档 targets', 'Cross-document targets'), l('无 target 的非 padding slot', 'Non-padding slots without a target')],
          rows: [
            [l('每篇一条 + padding', 'One per sequence + padding'), l('6', '6'), l('384', '384'), l('206（53.6%）', '206 (53.6%)'), l('172', '172'), l('0', '0'), l('6', '6')],
            [l('连续拼接', 'Concatenate'), l('3', '3'), l('192', '192'), l('14（7.3%）', '14 (7.3%)'), l('175', '175'), l('5', '5'), l('3', '3')],
            [l('连续拼接 + 屏蔽边界 target', 'Concatenate + ignore boundary targets'), l('3', '3'), l('192', '192'), l('14（7.3%）', '14 (7.3%)'), l('170', '170'), l('0', '0'), l('8', '8')],
            [l('装箱并隔离', 'Pack, isolated'), l('3', '3'), l('192', '192'), l('14（7.3%）', '14 (7.3%)'), l('172', '172'), l('0', '0'), l('6', '6')],
          ],
        },
        {
          t: 'list',
          items: [
            l('**每篇一条**：每篇 $n$ 个 token 产生 $n$ 个 target（$n-1$ 个「下一个 token」加 1 个「预测 EOS」），EOS 自己后面是 padding，没有 target。合计 172 个 target，6 个无 target 的 EOS。', '**One per sequence**: a document of $n$ tokens yields $n$ targets ($n-1$ "next token" plus one "predict EOS"); the EOS itself is followed by padding and has none. In total 172 targets and 6 untargeted EOS slots.'),
            l('**连续拼接**：178 个 slot 切成 64 + 64 + 50。每条 sequence 的最后一个非 padding slot 没有 target，所以是 $178 - 3 = 175$。其中 5 个是「EOS → 下一篇第一个 token」；有 2 个普通 token 因落在第 64、128 格而失去了 target。', '**Concatenate**: 178 slots cut into 64 + 64 + 50. The last non-padding slot of each sequence has no target, hence $178 - 3 = 175$. Five of them are "EOS → first token of the next document"; 2 ordinary tokens lost their target by landing in slots 64 and 128.'),
            l('**屏蔽边界 target**：去掉那 5 个，剩 170——比「每篇一条」还少 2 个，少的正是切口处的两个。', '**Ignoring boundary targets**: removing those 5 leaves 170 — 2 fewer than one-per-sequence, exactly the two at the cuts.'),
            l('**装箱并隔离**：每篇文档完整地待在一条 sequence 里，target 与「每篇一条」逐个相同（172），padding 与拼接相同（14）。', '**Pack, isolated**: every document stays whole inside one sequence; its targets are the same as one-per-sequence (172), and padding is the same as concatenation (14).'),
          ],
        },
        { t: 'h', s: l('守恒关系', 'Conservation identities') },
        {
          t: 'tex',
          tex: '\\begin{aligned} N_{\\text{source}} &= N_{\\text{placed}} + N_{\\text{truncated}} + N_{\\text{dropped tail}} \\\\ N_{\\text{slots}} &= N_{\\text{placed}} + N_{\\text{EOS}} + N_{\\text{pad}} \\\\ N_{\\text{placed}} + N_{\\text{EOS}} &= N_{\\text{targets}} + N_{\\text{untargeted}} \\end{aligned}',
          where: [
            l('$N_{\\text{source}}$：输入文档提供的 token 数（不含 special token）。', '$N_{\\text{source}}$: tokens offered by the input documents (special tokens excluded).'),
            l('$N_{\\text{placed}}$：实际放进 sequence 的 source token；$N_{\\text{truncated}}$：被截断丢弃的；$N_{\\text{dropped tail}}$：随最后一条不满的 sequence 被丢弃的（拼接 + drop_last）。', '$N_{\\text{placed}}$: source tokens actually placed; $N_{\\text{truncated}}$: dropped by truncation; $N_{\\text{dropped tail}}$: dropped with a discarded final partial sequence (concatenation + drop_last).'),
            l('$N_{\\text{slots}}$ = sequence 数 × $S$；$N_{\\text{EOS}}$：插入的 EOS；$N_{\\text{pad}}$：padding slot。', '$N_{\\text{slots}}$ = sequences × $S$; $N_{\\text{EOS}}$: EOS tokens inserted; $N_{\\text{pad}}$: padding slots.'),
            l('$N_{\\text{targets}}$：有效 loss target；$N_{\\text{untargeted}}$：非 padding 但没有 target 的 slot。所有量的单位都是 token / slot。', '$N_{\\text{targets}}$: loss targets; $N_{\\text{untargeted}}$: non-padding slots without a target. Every quantity is in tokens / slots.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '用拼接那一行核对：$172 = 172 + 0 + 0$；$192 = 172 + 6 + 14$；$172 + 6 = 175 + 3$。这三条等式对每种 policy 都成立，面板底部的表每次都会重新计算它们。它们的用处是：任何一条不成立，就说明某个 token 被悄悄丢了或被重复计了。',
            'Check them on the concatenation row: $172 = 172 + 0 + 0$; $192 = 172 + 6 + 14$; $172 + 6 = 175 + 3$. The three identities hold for every policy, and the table at the bottom of the panel recomputes them each time. Their use: if any fails, some token was silently dropped or double-counted.',
          ),
        },
        {
          t: 'note',
          s: l(
            '同样的口径适用于整个教学 run：41 条 sequence × 64 = 2624 个 slot，其中 2193 个 source token、66 个 EOS、365 个 padding（13.9%），有效 loss target 是 2191 个。「每步处理 slot 数 = global batch × sequence length」是吞吐的口径；loss 的分母要按 labels 逐位求和，二者不能互换。',
            'The same accounting applies to the whole teaching run: 41 sequences × 64 = 2624 slots, of which 2193 are source tokens, 66 EOS and 365 padding (13.9%), with 2191 loss targets. "Slots per step = global batch × sequence length" is a throughput figure; the denominator of the loss must be summed position by position from the labels, and the two are not interchangeable.',
          ),
        },
      ],
    },
    {
      title: l('EOS 不隔离 attention；block-diagonal mask；loss mask ≠ attention mask', 'EOS does not isolate attention; the block-diagonal mask; loss mask ≠ attention mask'),
      blocks: [
        {
          t: 'p',
          s: l(
            '给一条 sequence 的每个 slot 标上它属于第几段文档 $\\mathrm{seg}(i)$（padding 不属于任何段）。两种 attention 规则只差一个条件：',
            'Label every slot of a sequence with the document segment it belongs to, $\\mathrm{seg}(i)$ (padding belongs to none). The two attention rules differ by a single condition:',
          ),
        },
        {
          t: 'tex',
          tex: '\\begin{aligned} A^{\\text{causal}}_{i,j} &= [\\,j \\le i\\,] \\cdot [\\,i, j \\notin \\text{pad}\\,] \\\\ A^{\\text{isolated}}_{i,j} &= [\\,j \\le i\\,] \\cdot [\\,i, j \\notin \\text{pad}\\,] \\cdot [\\,\\mathrm{seg}(i) = \\mathrm{seg}(j)\\,] \\end{aligned}',
          where: [
            l('$i$：发起 attention 的位置（行）；$j$：被读取的位置（列）；取值 0 … $S-1$。', '$i$: the attending position (row); $j$: the position read (column); both in 0 … $S-1$.'),
            l('$[\\cdot]$：条件成立为 1，否则为 0。', '$[\\cdot]$: 1 if the condition holds, else 0.'),
            l('$\\mathrm{seg}(i)$：slot $i$ 所属文档段在本 sequence 内的序号。', '$\\mathrm{seg}(i)$: index, within the sequence, of the document segment slot $i$ belongs to.'),
          ],
        },
        {
          t: 'p',
          s: l(
            '第一条规则画出来是一个完整的下三角；第二条是沿对角线排列的若干个小下三角，块与块之间全是 0，这就是 **block-diagonal causal mask**。举例：一条 sequence 里放了两篇文档，分别占 slot 0–29（29 个 token + EOS）和 slot 30–57。在完整下三角里，slot 30（第二篇的第一个 token）能看到 slot 0–30 共 31 个位置；在 block-diagonal 里它只能看到自己 1 个位置，与它单独成一条 sequence 时完全一样。',
            'Drawn out, the first rule is one full lower triangle; the second is several small lower triangles along the diagonal with zeros between the blocks — the **block-diagonal causal mask**. Example: a sequence holds two documents in slots 0–29 (29 tokens + EOS) and 30–57. Under the full triangle, slot 30 (the first token of the second document) sees slots 0–30, 31 positions; under the block-diagonal mask it sees only itself, exactly as if it had its own sequence.',
          ),
        },
        {
          t: 'p',
          s: l(
            '注意两条规则里都没有出现 EOS。EOS 是 `input_ids` 里的一个值（本站 id = 2），它影响的是「模型读到了什么」和「模型被要求预测什么」，不影响 $A$。认为「有 EOS 就隔开了」等于把一个数据层面的标记当成了一个结构层面的约束。模型也许能从数据中学到 EOS 之后的内容与之前关系不大，但那是学到的倾向，不是被保证的隔离。',
            'Note that EOS appears in neither rule. EOS is a value in `input_ids` (id 2 on this site); it affects what the model reads and what it is asked to predict, not $A$. Believing "the EOS separates them" treats a marker in the data as a constraint in the structure. A model may well learn from data that what follows an EOS has little to do with what precedes it, but that is a learned tendency, not a guaranteed isolation.',
          ),
        },
        { t: 'h', s: l('边界处的两个独立决定', 'Two independent decisions at a boundary') },
        {
          t: 'table',
          head: [l('', ''), l('边界 target 计入 loss', 'Boundary target counted'), l('边界 target 被忽略', 'Boundary target ignored')],
          rows: [
            [
              l('**Attention 可以跨边界**（完整下三角）', '**Attention may cross** (full triangle)'),
              l('模型被训练在 EOS 之后预测一篇无关文档的开头，并且可以利用上一篇文档。目标是「对整条文档流建模」。例子中 175 个 target，5 个跨文档。', 'The model is trained to predict the start of an unrelated document after EOS and may use the previous document. The objective is "model the whole stream of documents". 175 targets in the example, 5 of them cross-document.'),
              l('不再为「下一篇的开头」计分，但后一篇文档的每个 token 在预测时仍能看到前一篇。target 干净了，上下文没有。例子中 170 个 target。', 'The start of the next document is no longer scored, but every token of the later document still sees the earlier one when predicting. The targets are clean; the context is not. 170 targets in the example.'),
            ],
            [
              l('**Attention 不跨边界**（block-diagonal）', '**Attention does not cross** (block-diagonal)'),
              l('模型在只看到本篇 EOS 的情况下预测另一篇的第一个 token：它拿不到任何有用信息，这个 target 只是在教一个与上下文无关的「文档开头分布」。本站模型不产生这种组合。', 'The model predicts another document\'s first token while seeing only its own EOS: it has no useful information, and the target merely teaches a context-free "document start distribution". This site\'s model does not produce this combination.'),
              l('每篇文档是独立的训练样本，与「每篇一条」等价。例子中 172 个 target。', 'Every document is an independent training example, equivalent to one per sequence. 172 targets in the example.'),
            ],
          ],
        },
        {
          t: 'list',
          items: [
            l('**只改 loss mask 不能阻止信息流动**：把 label 设为忽略后，那一位不产生梯度，但其他位置依然通过 attention 读到了边界另一侧的内容，并据此被打分。', '**Changing only the loss mask does not stop information flow**: an ignored label produces no gradient at that position, but other positions still read the other side of the boundary through attention and are scored on what they did with it.'),
            l('**只改 attention mask 不能决定算不算分**：隔离之后，边界处的 label 是否仍然指向下一篇的第一个 token，要单独决定。', '**Changing only the attention mask does not decide what is scored**: after isolation, whether the label at the boundary still points at the next document\'s first token is a separate decision.'),
            l('**边界 target 要与所选训练目标一致**：如果目标是「每篇文档独立建模」，边界 target 应被忽略且 attention 应隔离；如果目标是「对连续文本流建模」，保留它是自洽的。不自洽的是：嘴上说文档独立，实际用的是完整下三角。', '**The boundary target must match the chosen objective**: if the objective is "model each document independently", the boundary target should be ignored and attention isolated; if it is "model a continuous stream of text", keeping it is consistent. What is inconsistent is saying documents are independent while using the full triangle.'),
            l('**position ids 也要跟着决定**：本站的隔离 packing 让每篇文档的 position 从 0 重新计数，使它与单独成条时的输入一致。是否这样做取决于模型的位置编码方式，这里只作为教学模型的设定。', '**Position ids follow the same decision**: this site\'s isolated packing restarts positions at 0 for each document, so that its input equals what it would be alone in a sequence. Whether to do so depends on the model\'s position encoding; here it is a setting of the teaching model.'),
          ],
        },
        {
          t: 'code',
          lang: 'python',
          kind: 'pseudocode',
          caption: l('由 segment 编号生成两种 mask 与 labels（伪代码，未执行）', 'Building both masks and the labels from segment ids (pseudocode, not executed)'),
          code: `# seg[i]: document segment of slot i, or PAD_SEG for padding
# ids[i]: token id of slot i
for i in range(S):
    for j in range(S):
        visible = j <= i and seg[i] != PAD_SEG and seg[j] != PAD_SEG
        if isolate_documents:
            visible = visible and seg[i] == seg[j]      # block-diagonal
        attn[i][j] = visible

for i in range(S):
    last_slot      = (i + 1 == S)
    next_is_pad    = (not last_slot) and seg[i + 1] == PAD_SEG
    crosses_border = (not last_slot) and seg[i + 1] != seg[i]
    if seg[i] == PAD_SEG or last_slot or next_is_pad:
        labels[i] = IGNORE
    elif crosses_border and (isolate_documents or ignore_boundary_target):
        labels[i] = IGNORE                              # a choice about the objective
    else:
        labels[i] = ids[i + 1]                          # shifted by one`,
        },
      ],
    },
    {
      title: l('Mixing：单位、权重、oversampling、耗尽与 token budget', 'Mixing: unit, weights, oversampling, exhaustion and the token budget'),
      blocks: [
        {
          t: 'p',
          s: l(
            '教学语料通过筛选后有 27 篇文档、916 个 token：Web 13 篇 / 383 token，Code 7 篇 / 290 token，Math 7 篇 / 243 token。平均文档长度分别是 29.5、41.4、34.7 token。mixture weights 设为 0.5 / 0.3 / 0.2，token 预算 2200。',
            'After curation the teaching corpus has 27 documents and 916 tokens: Web 13 documents / 383 tokens, Code 7 / 290, Math 7 / 243. Mean document lengths are 29.5, 41.4 and 34.7 tokens. The mixture weights are 0.5 / 0.3 / 0.2 and the token budget is 2200.',
          ),
        },
        { t: 'h', s: l('单位改变结果', 'The unit changes the result') },
        {
          t: 'tex',
          tex: 's^{\\text{tok}}_d = \\frac{w_d\\, \\bar{\\ell}_d}{\\sum_{e} w_e\\, \\bar{\\ell}_e}',
          where: [
            l('$w_d$：领域 $d$ 的权重，按**文档数**解释（无量纲，$\\sum_d w_d = 1$）。', '$w_d$: weight of domain $d$, read as a share of **documents** (dimensionless, $\\sum_d w_d = 1$).'),
            l('$\\bar{\\ell}_d$：领域 $d$ 的平均文档长度（token / 文档）。', '$\\bar{\\ell}_d$: mean document length of domain $d$ (tokens per document).'),
            l('$s^{\\text{tok}}_d$：按文档抽样时，领域 $d$ 在 token 上的期望占比（无量纲）。', '$s^{\\text{tok}}_d$: expected share of tokens of domain $d$ when sampling by document (dimensionless).'),
          ],
        },
        {
          t: 'p',
          s: l(
            '代入：$0.5 \\times 29.5 = 14.7$，$0.3 \\times 41.4 = 12.4$，$0.2 \\times 34.7 = 6.9$，合计 34.1；所以按文档抽样时 token 占比的期望约为 43.2% / 36.4% / 20.4%。引擎在 2200 token 预算下的实际结果是：',
            'Substituting: $0.5 \\times 29.5 = 14.7$, $0.3 \\times 41.4 = 12.4$, $0.2 \\times 34.7 = 6.9$, sum 34.1; so sampling by document is expected to give token shares of about 43.2% / 36.4% / 20.4%. What the engine realises under a 2200-token budget:',
          ),
        },
        {
          t: 'table',
          head: [l('抽样单位', 'Sampling unit'), l('抽取次数', 'Draws'), l('Token', 'Tokens'), l('文档占比 W / C / M', 'Document share W / C / M'), l('Token 占比 W / C / M', 'Token share W / C / M'), l('重复曝光', 'Repeat exposures')],
          rows: [
            [l('按文档', 'By document'), l('63', '63'), l('2169', '2169'), l('49.2% / 30.2% / 20.6%', '49.2% / 30.2% / 20.6%'), l('42.4% / 36.9% / 20.7%', '42.4% / 36.9% / 20.7%'), l('36', '36')],
            [l('按 token', 'By token'), l('66', '66'), l('2193', '2193'), l('56.1% / 24.2% / 19.7%', '56.1% / 24.2% / 19.7%'), l('49.5% / 30.0% / 20.5%', '49.5% / 30.0% / 20.5%'), l('39', '39')],
          ],
        },
        {
          t: 'p',
          s: l(
            '两行用的是同一组权重、同一份语料、同一个 seed。按文档抽样时 Code 在 token 上占 36.9%，比「30%」多出近 7 个百分点；按 token 抽样时 token 占比贴近目标，但 Web 的文档占比变成 56.1%。哪一行「对」取决于你想控制什么：梯度是按 loss target（token）累积的，所以关心「模型在各领域上花了多少更新量」时，token 是更直接的单位；关心「每个领域有多少独立样本被看到」时，文档更直接。',
            'Both rows use the same weights, corpus and seed. Sampling by document puts Code at 36.9% of tokens, almost 7 points above "30%"; sampling by token keeps token shares on target but moves Web to 56.1% of documents. Which row is "right" depends on what you want to control: gradients accumulate per loss target (token), so if the concern is how much update each domain receives, tokens are the more direct unit; if it is how many independent examples of each domain are seen, documents are.',
          ),
        },
        {
          t: 'p',
          s: l(
            '**按 sequence 设比例**是第三种单位：它介于两者之间，并且依赖 packing。若每条 sequence 只放一篇文档，按 sequence 等于按文档；若连续拼接到几乎无 padding，按 sequence 接近按 token；若是隔离装箱，一条 sequence 里有几篇文档取决于文档长度。所以「按 sequence 的比例」只有连同 packing policy 一起才有确定含义。本站引擎只实现文档与 token 两种单位，这一段是概念说明。',
            '**Ratios per sequence** are a third unit: it lies between the two and depends on packing. With one document per sequence, per-sequence equals per-document; with concatenation and almost no padding, per-sequence approaches per-token; with isolated packing, how many documents share a sequence depends on their lengths. So a "per-sequence ratio" has a definite meaning only together with the packing policy. This site\'s engine implements the document and token units only; this paragraph is conceptual.',
          ),
        },
        { t: 'h', s: l('Oversampling、重复曝光与耗尽', 'Oversampling, repeated exposure and exhaustion') },
        {
          t: 'tex',
          tex: 'P_d = \\left\\lceil \\frac{w_d \\cdot T}{N_d} \\right\\rceil',
          where: [
            l('$T$：token 预算（source token）。', '$T$: token budget (source tokens).'),
            l('$w_d$：领域 $d$ 的权重，按 **token** 解释。', '$w_d$: weight of domain $d$, read as a share of **tokens**.'),
            l('$N_d$：领域 $d$ 可用的 token 数。', '$N_d$: tokens available in domain $d$.'),
            l('$P_d$：为达到份额需要对领域 $d$ 读的遍数（估计值；最后一遍通常读不完）。', '$P_d$: passes over domain $d$ needed to reach its share (an estimate; the last pass is usually partial).'),
          ],
        },
        {
          t: 'p',
          s: l(
            '按 token 抽样、预算 2200：Web 需要 $0.5 \\times 2200 / 383 = 2.87$ → 3 遍，Code 需要 $0.3 \\times 2200 / 290 = 2.28$ → 3 遍，Math 需要 $0.2 \\times 2200 / 243 = 1.81$ → 2 遍。引擎的结果正是 3 / 3 / 2 遍：66 次抽取中只有 27 次是首次曝光，其余 39 次是重复。预算是语料的 2.4 倍，重复不可避免；权重只决定「谁被重复得更多」。',
            'Sampling by token with a budget of 2200: Web needs $0.5 \\times 2200 / 383 = 2.87$ → 3 passes, Code $0.3 \\times 2200 / 290 = 2.28$ → 3 passes, Math $0.2 \\times 2200 / 243 = 1.81$ → 2 passes. The engine gives exactly 3 / 3 / 2 passes: of 66 draws only 27 are first exposures and 39 are repeats. The budget is 2.4 times the corpus, so repetition is unavoidable; the weights only decide who is repeated more.',
          ),
        },
        {
          t: 'list',
          items: [
            l('**Oversampling** 是有意让某个领域的重复次数高于其他领域，以达到目标份额。把 Code 权重提到 0.6（Web 0.2、Math 0.2）时，Code 要读 5 遍、24 次重复曝光，而 Web 只有 2 次。份额达到了（59.6%），代价是同样的 7 篇文档被看了很多遍。', '**Oversampling** deliberately repeats one domain more than the others to reach a target share. With the Code weight raised to 0.6 (Web 0.2, Math 0.2), Code is read in 5 passes with 24 repeat exposures while Web has 2. The share is reached (59.6%) at the price of seeing the same 7 documents many times.'),
            l('**耗尽（exhaustion）**：如果不允许重复，一个领域读完就停止供给。本例中三个领域全部耗尽，总共只有 916 token，远低于 2200 的预算；实际 token 占比是 41.8% / 31.7% / 26.5%，这就是语料的自然构成，权重不再起作用。', '**Exhaustion**: without repeats a domain stops supplying once it has been read. Here all three domains are exhausted at 916 tokens, far below the budget of 2200; the realised token shares are 41.8% / 31.7% / 26.5%, which is simply the corpus\'s natural composition — the weights no longer act.'),
            l('**Token budget** 是训练要消费的 token 总量。它与语料大小之比决定了平均重复次数；它与 mixture weights 一起决定了每个领域的遍数。只报「训练了多少 token」而不报「其中多少是首次曝光」，会掩盖这一点。', 'The **token budget** is the total number of tokens training will consume. Its ratio to the corpus size sets the average number of repeats; together with the mixture weights it sets the passes per domain. Reporting only "tokens trained" without "how many were first exposures" hides this.'),
          ],
        },
        { t: 'h', s: l('doc_id 与 occurrence_id', 'doc_id and occurrence_id') },
        {
          t: 'p',
          s: l(
            '默认 run 中 `doc_021` 出现两次：`occ_0013`（pass 0）和 `occ_0035`（pass 1）。`doc_id` 相同说明是同一篇文档；`occurrence_id` 不同说明这是两次被配置允许的、各自可追踪的曝光。错误重复的特征恰好相反：**同一个 occurrence（或包含它的同一条 sequence）被消费了两次**，例如 data-parallel 的各个 replica 没有正确分片而读了同一份数据（见第 04 章）。前者在 mixing 的记录里有据可查，后者在任何配置里都找不到依据。没有 occurrence_id，这两种情况在日志里看起来一模一样。',
            'In the default run `doc_021` appears twice: `occ_0013` (pass 0) and `occ_0035` (pass 1). The same `doc_id` says it is the same document; different `occurrence_id`s say these are two exposures permitted by the configuration and individually traceable. An erroneous duplicate has the opposite signature: **the same occurrence (or the same sequence containing it) is consumed twice**, for example when data-parallel replicas are not sharded correctly and read the same data (see chapter 04). The former is on record in the mixing log; the latter has no basis in any configuration. Without occurrence ids the two look identical in a log.',
          ),
        },
        {
          t: 'code',
          lang: 'python',
          kind: 'pseudocode',
          caption: l('本站 mixing 引擎的调度规则（伪代码，未执行）。真实系统更常按概率抽样，比例只在期望意义上成立。', 'The scheduling rule of this site\'s mixing engine (pseudocode, not executed). Real systems more often sample probabilistically, with shares holding only in expectation.'),
          code: `total = 0
while True:
    # amount is draws (unit = document) or tokens (unit = token)
    d = argmax over open domains of  target[d] - amount[d] / sum(amount)
    if cursor[d] at end of its shuffled order:
        if not allow_repeat:
            mark d exhausted; continue
        pass_no[d] += 1
        reshuffle(d, seed, pass_no[d])       # a new pass: intentional oversampling
    doc = next document of d
    if total + doc.tokens > budget_tokens:
        break                                # the draw that would exceed is not made
    emit Occurrence(new occurrence_id, doc.doc_id, d, pass_no[d])
    total += doc.tokens`,
        },
      ],
    },
    {
      title: l('Packing efficiency 不是模型质量', 'Packing efficiency is not model quality'),
      blocks: [
        {
          t: 'p',
          s: l(
            '把前面的数字放在一起看。从「每篇一条」换到「隔离装箱」：slot 从 384 降到 192，每个 slot 都要付前向和反向的计算，所以同样 172 个 loss target 的计算量大约减半——这是纯粹的效率收益，训练目标逐位不变。从「每篇一条」换到「连续拼接」：slot 同样减半，但 mask 从 6 个独立三角变成 3 个大三角，并多出 5 个跨文档 target——效率收益相同，训练目标变了。',
            'Put the earlier numbers side by side. From one-per-sequence to isolated packing: slots fall from 384 to 192, and every slot is paid for in the forward and backward pass, so the compute for the same 172 loss targets roughly halves — a pure efficiency gain with the objective unchanged position by position. From one-per-sequence to concatenation: slots halve as well, but the mask turns from 6 independent triangles into 3 large ones and 5 cross-document targets appear — the same efficiency gain with a changed objective.',
          ),
        },
        {
          t: 'list',
          items: [
            l('padding 比例衡量的是「有多少 slot 白算了」，单位是 slot / slot。它不含任何关于 target 含义的信息。', 'The padding share measures how many slots were computed for nothing, in slots per slot. It carries no information about what the targets mean.'),
            l('有效 loss target 数衡量的是「有多少位置贡献了梯度」。在例子中它在 170–175 之间，与 padding 从 53.6% 到 7.3% 的变化几乎无关。', 'The number of loss targets measures how many positions contributed gradient. In the example it stays within 170–175, nearly unrelated to padding moving from 53.6% to 7.3%.'),
            l('跨文档上下文对质量是利是弊，取决于数据和下游用途，需要用评估来回答；本站模型不对此下结论。能确定的只是：它是一个需要被写进 run 配置、并在比较实验时保持一致的选择。', 'Whether cross-document context helps or hurts quality depends on data and downstream use and must be answered by evaluation; this site\'s model takes no position. What is certain is only that it is a choice that belongs in the run configuration and must be held constant when comparing experiments.'),
            l('因此比较两次 run 时，「nominal batch 相同」不够：还要核对有效 token 数、packing policy、mask 规则和 mixture 的单位。', 'So when comparing two runs, "same nominal batch" is not enough: effective token counts, packing policy, mask rule and the unit of the mixture must be checked too.'),
          ],
        },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('每篇一条 sequence + padding', 'One document per sequence + padding'),
      when: l('文档长度接近 sequence length，或需要最简单、最容易核对的语义（评估集常如此）。', 'Document lengths are close to the sequence length, or the simplest, most checkable semantics are wanted (often the case for evaluation sets).'),
      cost: l('短文档多时 padding 很高（例子中 53.6%），同样的 loss target 要付约两倍的 slot 计算；可按长度分桶缓解，但分桶会影响 batch 内的随机性。', 'High padding when documents are short (53.6% in the example), about twice the slot compute for the same loss targets; length bucketing helps but affects randomness within a batch.'),
    },
    {
      option: l('跨文档连续拼接', 'Concatenation across documents'),
      when: l('训练目标就是对连续文本流建模，或可以接受文档间的可见性；实现最简单，padding 最低，可以离线预先切好。', 'The objective really is to model a continuous stream of text, or cross-document visibility is acceptable; simplest to implement, lowest padding, can be cut offline in advance.'),
      cost: l('后一篇文档能看到前一篇；边界处出现跨文档 target（可用 loss mask 去掉，但上下文仍然相连）；文档被 sequence 边界切断，每个切口丢一个 target，且切口后的片段失去前文。', 'A later document sees the earlier one; cross-document targets appear at boundaries (removable with the loss mask, but the context stays connected); documents are cut at sequence boundaries, each cut loses a target and the piece after it loses its preceding context.'),
    },
    {
      option: l('多文档装箱 + block-diagonal mask', 'Multi-document packing + block-diagonal mask'),
      when: l('希望每篇文档是独立样本，同时不想为 padding 付计算量。', 'Each document should be an independent example, yet padding compute is unwelcome.'),
      cost: l('需要逐样本的 $S \\times S$ mask 和按段重置的 position ids，数据管道与模型输入接口都更复杂；装箱是启发式的，仍有残余 padding；超过 sequence length 的文档仍需截断或切分。', 'Needs a per-example $S \\times S$ mask and positions restarted per segment, so both the data pipeline and the model input interface get more complex; packing is heuristic and leaves some padding; documents longer than a sequence must still be truncated or split.'),
    },
    {
      option: l('mixture 按 token 设比例', 'Mixture ratios per token'),
      when: l('想控制各领域获得的梯度量 / 训练预算，且领域间文档长度差异大。', 'The aim is to control how much gradient / training budget each domain receives, and document lengths differ a lot between domains.'),
      cost: l('文档占比会偏离直觉（例子中 Web 文档占 56.1%）；需要在 tokenize 之后才能精确记账，tokenizer 一换比例就变。', 'Document shares drift from intuition (Web at 56.1% of documents in the example); exact accounting is only possible after tokenization, and the ratios move when the tokenizer changes.'),
    },
    {
      option: l('对小领域 oversampling', 'Oversampling a small domain'),
      when: l('小领域对目标能力重要，而它的自然占比太低。', 'A small domain matters for the target capability and its natural share is too low.'),
      cost: l('同一批文档被重复曝光，重复次数随权重和预算增长（例子中 Code 5 遍）；重复带来的记忆化风险需要通过评估监控，且必须用 occurrence 级记录与错误重复区分。', 'The same documents are exposed repeatedly, with repeats growing with weight and budget (5 passes of Code in the example); the memorisation risk of repetition has to be watched through evaluation, and occurrence-level records are needed to tell it from erroneous duplication.'),
    },
  ],

  bridge: [
    {
      concept: l('Tokenizer 版本 ↔ schema / 编码版本', 'Tokenizer version ↔ schema / encoding version'),
      link: l('token id 之于词表，就像字典编码列里的整数之于字典页：脱离字典，整数没有含义。给 tokenizer 定版本并写进 release manifest，与给 schema 和编码定版本是同一种纪律。', 'A token id is to its vocabulary what an integer in a dictionary-encoded column is to its dictionary page: without the dictionary the integer means nothing. Versioning the tokenizer and writing it into the release manifest is the same discipline as versioning a schema and an encoding.'),
      boundary: l('schema 不匹配通常会在读取时报错；词表不匹配时 id 依然合法，训练照常进行，只是学到了错误的对应关系。而且 tokenizer 变更会改变行内的「长度」，从而改变下游所有按 token 计的统计，这比加一列的影响面大得多。', 'A schema mismatch usually fails at read time; with a vocabulary mismatch the ids are still valid and training proceeds, only learning the wrong correspondence. A tokenizer change also alters the "length" of every row and hence every downstream per-token statistic, a far wider blast radius than adding a column.'),
    },
    {
      concept: l('Packing ↔ 小文件合并 / 定长 block 装箱', 'Packing ↔ small-file compaction / fixed-size block packing'),
      link: l('把变长文档装进定长 sequence，与把小文件合并进目标大小的文件、把记录装进定长 page 是同一个装箱问题：都在减少内部碎片（padding）。', 'Placing variable-length documents into fixed-length sequences is the same bin-packing problem as compacting small files to a target size or fitting records into fixed-size pages: all reduce internal fragmentation (padding).'),
      boundary: l('文件合并不改变任何一条记录的含义，同一文件里的记录互不影响。sequence 里的文档默认互相可见（attention），所以「装在一起」本身可能改变训练目标，必须另外用 mask 声明隔离。', 'Compaction does not change the meaning of any record, and records in one file do not affect each other. Documents in one sequence are visible to each other by default (attention), so "being packed together" can itself change the objective, and isolation has to be declared separately with a mask.'),
    },
    {
      concept: l('Mixing ↔ 加权 union / 分层抽样', 'Mixing ↔ weighted union / stratified sampling'),
      link: l('按领域加权混合很像对多个来源做分层抽样后 union；「权重按行数还是按字节数」的歧义在数据工程中同样存在。', 'Weighted mixing by domain resembles a union of stratified samples from several sources; the ambiguity "weights by rows or by bytes" exists in data engineering too.'),
      boundary: l('分析任务通常要求每行恰好一次，重复是 bug。训练中有放回的重复是合法设计，一篇文档可以有多个 occurrence；因此需要的不变量不是「doc_id 唯一」，而是「每个 occurrence 恰好被消费一次」。', 'Analytical jobs usually require each row exactly once, and a repeat is a bug. In training, repetition with replacement is a legitimate design and a document may have several occurrences; the invariant needed is therefore not "doc_id unique" but "each occurrence consumed exactly once".'),
    },
    {
      concept: l('守恒检查 ↔ 行数对账', 'Conservation checks ↔ row-count reconciliation'),
      link: l('source = placed + truncated + dropped 就是 ETL 里的「输入行数 = 输出行数 + 被过滤行数」。每个阶段都应当能对上账。', '"source = placed + truncated + dropped" is the ETL rule "rows in = rows out + rows filtered". Every stage should reconcile.'),
      boundary: l('这里对得上账只说明 token 没有丢，不说明训练目标是你以为的那个：跨文档 target 与正常 target 在计数上完全一样，需要额外按 labels 和 mask 逐位分类才能看出来。', 'Reconciling here only shows no token was lost, not that the objective is what you think: a cross-document target counts exactly like a normal one, and telling them apart takes a position-by-position classification by labels and masks.'),
    },
  ],

  transfer: {
    q: l(
      '团队把 packing 从「每篇一条 + padding」换成「连续拼接」，同时把 mixture 从按文档改成按 token。新 run 的 tokens/s 提高了约 40%，训练 loss 曲线整体下移。有人据此提议把新配置定为默认。你会要求先核对哪些东西？',
      'A team switches packing from "one per sequence + padding" to concatenation and, in the same change, the mixture from per-document to per-token. The new run shows about 40% more tokens/s and a training-loss curve that sits lower throughout. Someone proposes making it the default on that basis. What would you ask to be checked first?',
    ),
    a: l(
      '① 把两个改动拆开，各跑一次，否则无法归因。② tokens/s 的口径：是 slot/s 还是有效 loss target/s？padding 少了，slot/s 相同的情况下有效 target/s 自然上升，这是真实的效率收益，但要用同一口径比较。③ loss 不可直接比较：拼接后多了一类 target（EOS → 下一篇开头），而且每个位置能看到的上下文更长（包含上一篇文档），loss 的分母和每一项的条件都变了；同时 mixture 的 token 构成也变了，如果某个领域本来就更容易预测，占比上升就会让平均 loss 下降。所以 loss 下移可能完全来自「题目变了」。④ 应当在固定的、不随 packing 改变的评估集上（每篇一条、固定 tokenizer 版本、按领域分别报告）比较两次 run。⑤ 核对守恒关系和 occurrence 记录：拼接是否用了 drop_last 丢掉尾部，重复曝光次数是否因单位变化而变。结论应当写成「在某评估口径下，哪个改动带来了什么」，而不是「效率提高且 loss 更低」。',
      '(1) Separate the two changes and run each alone; otherwise nothing can be attributed. (2) The definition of tokens/s: slots per second or loss targets per second? With less padding, loss targets per second rise at equal slots per second — a real efficiency gain, but it must be compared on one definition. (3) The losses are not directly comparable: concatenation adds a class of targets (EOS → start of the next document), and every position sees a longer context (including the previous document), so both the denominator and the conditioning of each term changed; the token composition of the mixture changed as well, and if some domain is inherently easier to predict, a larger share lowers the mean loss. The lower curve may come entirely from "the exam changed". (4) Compare the runs on a fixed evaluation set that does not depend on packing (one document per sequence, pinned tokenizer version, reported per domain). (5) Check the conservation identities and the occurrence records: does concatenation drop a tail with drop_last, and did repeat exposures change with the unit? The conclusion should read "under this evaluation definition, this change produced that", not "more efficient and lower loss".',
    ),
  },

  interview: [
    {
      q: 'You pack several documents into one training sequence with an EOS token between them. Does the EOS prevent a document from attending to the previous one? What would you have to change to isolate them, and what else changes when you do?',
      explainZh:
        '考察是否分清「数据里的标记」与「模型结构里的约束」，以及是否知道 attention mask、loss mask、position ids 是三个独立的旋钮。好的回答会主动说明隔离与否是训练目标的选择，并给出各自的代价，而不是断言哪一种「正确」。',
      answerEn:
        'No. EOS is an ordinary token id: it changes what the model reads and what it is asked to predict, but the causal mask is still a full lower triangle, so every token of the second document can attend to the EOS and to the whole first document. To isolate documents the attention mask itself has to become block-diagonal: position i may attend to j only if j ≤ i and both belong to the same document segment. Two more things then need a decision. First, the label at the boundary: with a shifted-label setup the EOS position would be asked to predict the first token of the next document; under isolation that target carries no usable context, so it should be ignored in the loss. Second, position ids: if each document should look exactly as it would alone in a sequence, positions restart per segment — whether that is appropriate depends on the position-encoding scheme. The trade-off: plain concatenation is the simplest pipeline with the least padding and is consistent if the objective is to model a continuous stream; isolated packing keeps documents independent at similar padding, at the cost of a per-example S×S mask, more complex data and model interfaces, and a packing heuristic. Masking only the boundary label is a third, in-between option — it removes the odd target but not the cross-document context — and I would say explicitly which of the three a run uses, because losses from different choices are not directly comparable.',
      followUps: [
        'If you only set the boundary label to the ignore value, what exactly still leaks across the boundary?',
        'How would you verify in a unit test that an "isolated" packing implementation has no cross-document attention?',
        'A document is longer than the sequence length. Compare truncating it with splitting it into pieces: what is lost in each case?',
      ],
      mistakes: [
        l('认为 EOS 或 padding token 会「自动」阻断 attention。', 'Believing that EOS or padding tokens block attention "automatically".'),
        l('把 loss mask 当成 attention mask 用：忽略边界 label 后就声称文档已经隔离。', 'Using the loss mask as if it were an attention mask: claiming isolation after ignoring the boundary label.'),
        l('断言某一种 packing 一定带来更好的模型，而不说明训练目标和评估口径。', 'Asserting that one packing gives a better model without stating the objective and how it is evaluated.'),
      ],
    },
    {
      q: 'A config says the pretraining mixture is 50% web, 30% code, 20% math. What do you need to know before you can say what the model is actually trained on?',
      explainZh:
        '考察对「单位」的敏感度，以及能否把 mixture weights、语料大小、token 预算、重复曝光联系起来做简单的容量估算。面试官想听到的是一串具体的澄清问题和一个量化的例子，而不是一句「看情况」。',
      answerEn:
        'First the unit: are the weights shares of documents, of sequences or of tokens? If domains differ in document length these give different token compositions. With weights w_d over documents and mean lengths l_d, the expected token share is w_d·l_d / Σ w_e·l_e; for example with mean lengths of about 29, 41 and 35 tokens, a 50/30/20 document mixture is roughly 43/36/20 in tokens. Per-sequence weights additionally depend on the packing policy. Second, where the tokens are counted: before or after truncation, with or without special tokens and padding — I would want the share of loss targets, since that is what gradients follow. Third, the budget relative to the data: for each domain, weight × token budget ÷ available tokens gives the number of passes. If that is above 1 the domain is being oversampled and I want to know how many repeat exposures there are and whether the sampler repeats (and how it reshuffles) or stops when a domain is exhausted — if it stops, the realised mixture drifts toward the natural composition and the configured weights no longer hold. Fourth, whether sampling is deterministic given a seed and whether each draw is recorded with its own occurrence id, so that intended repeats can be told apart from duplicates caused by a sharding bug. Finally the tokenizer version, because every one of these token counts is defined only relative to it. Only with those answers can the config line be turned into "this many loss targets per domain, of which this many are first exposures".',
      followUps: [
        'The code domain is 5% of available tokens but you want it at 30% of training tokens. What are the consequences, and how would you monitor them?',
        'How would you distinguish intentional oversampling from accidental duplication in the training logs?',
        'You switch tokenizers. Which of the numbers you just listed change, and which do not?',
      ],
      mistakes: [
        l('默认权重就是 token 占比，不问单位。', 'Assuming the weights are token shares without asking for the unit.'),
        l('忽略 token 预算与语料大小之比，看不到重复曝光。', 'Ignoring the ratio of token budget to corpus size and so missing the repeat exposures.'),
        l('把所有重复都当成 bug，或把所有重复都当成正常，而没有 occurrence 级的依据。', 'Treating every repeat as a bug, or every repeat as normal, without occurrence-level evidence.'),
      ],
    },
    {
      q: 'Why should the tokenizer be treated as a versioned dependency of both a dataset release and a checkpoint? Describe a failure that happens if it is not.',
      explainZh:
        '考察能否把 tokenizer 放进数据版本与可复现性的框架里，而不是当成一个工具函数。重点是「不报错的错误」以及变更的影响面。',
      answerEn:
        'Token ids are row numbers in a vocabulary; they have no meaning without it. A dataset release that stores ids, a packing run that counts lengths in tokens, a mixture defined in token shares and a checkpoint whose embedding rows correspond to vocabulary entries all depend on the same vocabulary, the same special-token ids and the same pre-tokenization normalization. So the tokenizer version (ideally including a hash of the vocabulary content) should be recorded in the release manifest and in the checkpoint metadata, and a loader should refuse to combine mismatched versions. A typical failure without this: the vocabulary is regenerated with a slightly different corpus or ordering, ids shift, and pre-tokenized shards from the old version are fed to a model initialised or resumed with the new one. Nothing crashes, because every id is still within range; the model simply reads different pieces than the data intended, and the symptom is a loss that is unexpectedly high or a resumed run that jumps — hard to trace back. A milder version is silent drift in statistics: token counts per document change, so sequence counts, padding, the realised mixture and tokens per step all change, and two runs that look identically configured are not comparable. The cost of versioning is that a tokenizer change becomes an explicit, expensive event — re-tokenize, re-pack, re-validate — which is the correct description of what it is.',
      followUps: [
        'Would you store raw text or token ids in the dataset release? What does each choice cost?',
        'Which parts of a tokenizer besides the vocabulary must be pinned for results to be reproducible?',
      ],
      mistakes: [
        l('只按名称或文件名识别 tokenizer，不校验词表内容。', 'Identifying the tokenizer by name or file name only, without checking the vocabulary content.'),
        l('认为词表不匹配一定会报错（越界），忽略了「id 合法但含义不同」的情况。', 'Assuming a vocabulary mismatch must raise an error (out of range) and overlooking "valid id, different meaning".'),
      ],
    },
  ],

  sources: [],

  assumptions: [
    l('本章是概念性的：已登记的来源中没有专门讨论 tokenization、packing 或 mixing 的条目，所以本章不引用外部来源，也不对任何具体工具的行为作出陈述。', 'This chapter is conceptual: none of the registered sources is specifically about tokenization, packing or mixing, so it cites no external source and makes no statement about the behaviour of any specific tool.'),
    l('所有 token、id 和计数都来自本站的教学 tokenizer（`teach-tok-v1-…`，基于规则，词表 785 项）与 Atlas 教学语料。它们不是任何真实模型的词表或数据，文中的数字只说明机制，不代表真实规模下的比例。', 'All tokens, ids and counts come from this site\'s teaching tokenizer (`teach-tok-v1-…`, rule-based, 785 vocabulary entries) and the Atlas teaching corpus. They are not the vocabulary or data of any real model, and the numbers illustrate mechanisms, not proportions at real scale.'),
    l('模型是 dense、decoder-only、next-token 预测；用 −100 表示被忽略的 label 是一种常见约定，这里作为教学模型的设定。', 'The model is dense, decoder-only, next-token prediction; using −100 for an ignored label is a common convention, adopted here as a setting of the teaching model.'),
    l('隔离 packing 使用 first-fit decreasing，并让 position ids 按文档重新计数；mixing 使用确定性的「最大缺口优先」调度。真实系统可能使用其他装箱启发式、其他位置编码处理和按概率的抽样。', 'Isolated packing uses first-fit decreasing and restarts position ids per document; mixing uses a deterministic "largest shortfall first" schedule. Real systems may use other packing heuristics, other treatments of positions and probabilistic sampling.'),
    l('本章只比较计数、mask 与训练目标的定义，不模拟模型质量：哪种 packing 或 mixture 得到更好的模型，需要真实训练与评估来回答。', 'The chapter compares only counts, masks and the definition of the objective and does not simulate model quality: which packing or mixture gives a better model has to be answered by real training and evaluation.'),
    l('「按 sequence 设比例」只作概念讨论，引擎未实现。', 'Per-sequence mixture ratios are discussed conceptually only; the engine does not implement them.'),
  ],

  extensions: [
    {
      title: l('SFT / 对话微调：loss mask 承担更多工作', 'SFT / chat fine-tuning: the loss mask does more work'),
      body: l(
        '预训练主线里，loss mask 几乎只用来排除 padding 和边界。监督微调中常见的做法是只对「回答」部分的 token 计 loss，而提示部分只作为上下文：`input_ids` 与 attention mask 不变，变的只是 loss mask。这正好说明两种 mask 的分工——模型看得到提示，但不因复述提示而被打分。同时一条样本通常就是一段完整对话，跨样本拼接的问题比预训练小，padding 与按长度分桶的问题更突出。',
        'On the pretraining main line the loss mask does little beyond excluding padding and boundaries. In supervised fine-tuning it is common to compute the loss on the response tokens only, with the prompt serving as context: `input_ids` and the attention mask are unchanged and only the loss mask differs. That illustrates the division of labour — the model sees the prompt but is not scored for reproducing it. One example is usually one whole conversation, so cross-example concatenation matters less than in pretraining, and padding and length bucketing matter more.',
      ),
    },
    {
      title: l('多模态：token 不一定来自文本', 'Multimodal: tokens need not come from text'),
      body: l(
        '当输入包含图像或音频时，sequence 中会出现由编码器产生的非文本位置。它们占 slot、参与 attention，但通常没有 next-token 文本 label；「一条样本有多少 token」和 mixture 的 token 口径因此需要重新定义。本章的守恒思路仍然适用：每个 slot 属于哪一类、是否有 target，都要能数清楚。具体做法因模型而异，本站不模拟。',
        'With image or audio input, a sequence contains non-text positions produced by an encoder. They occupy slots and take part in attention but usually have no next-token text label; "how many tokens an example has" and the token accounting of a mixture need redefining. The conservation approach of this chapter still applies: for every slot, which class it belongs to and whether it has a target must be countable. Details differ by model and are not simulated here.',
      ),
    },
    {
      title: l('推理：没有 labels，但 tokenizer 仍是硬依赖', 'Inference: no labels, but the tokenizer is still a hard dependency'),
      body: l(
        '推理时没有 labels 和 loss mask，只有 `input_ids`、attention mask 和 position ids，并且逐 token 自回归生成；EOS 在这里的角色是「停止生成的信号」。但推理端使用的 tokenizer 必须与训练该 checkpoint 时的版本一致，否则就是本章第一节描述的不报错的错误。批量推理同样面对变长输入的 padding 问题，但那里的取舍围绕延迟与吞吐，而不是训练目标。',
        'At inference there are no labels and no loss mask, only `input_ids`, the attention mask and position ids, with tokens generated autoregressively one at a time; EOS acts here as the signal to stop generating. The tokenizer used for serving must still match the version the checkpoint was trained with, or the result is the silent error described in the first section. Batched inference faces the same padding problem for variable-length inputs, but the trade-offs there are about latency and throughput, not about the training objective.',
      ),
    },
  ],
};
