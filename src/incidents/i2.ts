import { l, num } from '@/app/i18n';
import { epochPermutation, shard, type ShardConfig, type ShardResult } from '@/engine/mix';
import type { IncidentDef, Metric, Outcome } from './types';

/** Faulty plan: every DP replica iterates the whole epoch permutation instead of its own stride. */
export const I2_BASE: ShardConfig = { n: 48, dp: 4, seed: 3, epoch: 0, shuffle: true, tail: 'drop', rankMode: 'unsharded', workersPerRank: 2, workerMode: 'sharded' };
/** Sequences per replica per step, used only to turn consumption counts into step counts. */
const MICRO_BATCH = 4;

export function i2Resolved(r: ShardResult): boolean {
  return r.unintendedDuplicates === 0 && r.distinctItems === r.config.n && r.droppedItems.length === 0;
}

function metrics(r: ShardResult): Metric[] {
  const ok = i2Resolved(r);
  const covered = r.distinctItems === r.config.n && r.droppedItems.length === 0;
  return [
    { label: l('非预期重复消费次数', 'Unintended duplicate consumptions'), value: String(r.unintendedDuplicates), tone: r.unintendedDuplicates === 0 ? 'good' : 'bad' },
    { label: l('本 epoch 消费次数 / 不同 sample 数 / 应有 sample 数', 'Consumptions this epoch / distinct samples / samples in the epoch'), value: `${r.totalConsumed} / ${r.distinctItems} / ${r.config.n}`, tone: ok ? 'good' : 'bad' },
    { label: l('覆盖是否完整（无遗漏、无丢弃）', 'Coverage complete (nothing missing or dropped)'), value: covered ? 'yes' : `no (${r.config.n - r.distinctItems} missing, ${r.droppedItems.length} dropped)`, tone: covered ? 'good' : 'bad' },
    { label: l('显式补齐的重复', 'Explicit padded repeats'), value: String(r.paddedRepeats) },
    { label: l('每个 epoch 的 step 数（每 replica 每步 4 条）', 'Steps per epoch (4 sequences per replica per step)'), value: num(r.perRank[0].length / MICRO_BATCH, 1) },
  ];
}

function outcome(patch: Partial<ShardConfig>, note: (r: ShardResult) => Outcome['note']): Outcome {
  const r = shard({ ...I2_BASE, ...patch });
  return { metrics: metrics(r), resolved: i2Resolved(r), note: note(r) };
}

const firstIds = (r: ShardResult, k = 6) => r.perRank.map((a) => a.slice(0, k).map((x) => x.item).join(' '));
const allSame = (xs: string[]) => xs.every((x) => x === xs[0]);
const f = (s: { zh: string; en: string }, v: Record<string, string>) => l(s.zh.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? ''), s.en.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? ''));

export const incident: IncidentDef = {
  id: 'i2',
  n: 2,
  title: l('Rank / worker 分片配置错误导致非预期样本重复', 'A rank / worker sharding mistake causes unintended duplicate samples'),
  chapters: ['c04', 'c03'],
  panel: 'c.shards',
  symptom: [
    l('一个 4 个 DP replica 的作业：按 token 预算估算一个 epoch 应该在某个 step 数结束，实际花了约 4 倍的 step 才打出 “epoch end”。', 'A job with 4 DP replicas: by the token budget an epoch should end after a certain number of steps, yet "epoch end" is logged after about four times as many.'),
    l('训练 loss 下降得比同配置的历史 run 更“顺”，但 held-out 指标没有同步改善。没有任何进程报错。', 'Training loss falls more "smoothly" than in earlier runs of the same configuration, but held-out metrics do not improve with it. No process reports an error.'),
    l('数据混合配置里确实有对小领域的 oversampling，所以有人认为重复是预期行为。', 'The mixing configuration does oversample a small domain, so some argue the repeats are intended.'),
  ],
  baseline: () => {
    const r = shard(I2_BASE);
    return {
      metrics: metrics(r),
      resolved: i2Resolved(r),
      note: f(l('{dp} 个 replica 一共消费了 {total} 次，但只覆盖 {distinct} 个不同的 sample：每个 sample 被读了 {dp} 遍，其中没有任何一次是显式补齐。', '{dp} replicas consumed {total} times in total but covered only {distinct} distinct samples: each sample was read {dp} times, none of them as explicit padding.'), { dp: String(r.config.dp), total: String(r.totalConsumed), distinct: String(r.distinctItems) }),
    };
  },
  evidence: () => {
    const r = shard(I2_BASE);
    const first = firstIds(r);
    const counts = new Map<number, number>();
    for (const a of r.perRank.flat()) counts.set(a.item, (counts.get(a.item) ?? 0) + 1);
    const vals = [...counts.values()];
    const w0 = new Set(r.perRank[0].filter((a) => a.worker === 0).map((a) => a.item));
    const overlap = r.perRank[0].filter((a) => a.worker === 1 && w0.has(a.item)).length;
    const p0 = epochPermutation(I2_BASE.n, I2_BASE.seed, 0, true).slice(0, 6).join(' ');
    const p1 = epochPermutation(I2_BASE.n, I2_BASE.seed, 1, true).slice(0, 6).join(' ');
    return [
      {
        id: 'counts',
        label: l('本 epoch：消费次数 vs 不同 sample id 数', 'This epoch: consumptions vs distinct sample ids'),
        value: `${r.totalConsumed} vs ${r.distinctItems} (n = ${r.config.n})`,
        key: true,
        supports: l('消费次数是不同 id 数的整数倍：不是零星重复，而是整份数据被读了多遍。', 'Consumptions are an integer multiple of the distinct ids: not scattered repeats but the whole dataset read several times.'),
      },
      {
        id: 'first',
        label: l('各 rank 最先消费的 6 个 sample id', 'First 6 sample ids consumed by each rank'),
        value: first.map((s, i) => `r${i}: ${s}`).join(' | '),
        key: true,
        supports: allSame(first)
          ? l('所有 rank 的序列逐位相同：它们在读同一个 permutation 的同一段，没有按 rank 取 stride。', 'All ranks have exactly the same sequence: they read the same part of the same permutation, with no per-rank stride.')
          : l('各 rank 的序列不同。', 'The ranks read different sequences.'),
      },
      {
        id: 'multiplicity',
        label: l('每个 sample id 被消费的次数（最少 / 最多）', 'Times each sample id was consumed (min / max)'),
        value: `${Math.min(...vals)} / ${Math.max(...vals)} (dp = ${r.config.dp})`,
        key: true,
        supports: l('重复次数恰好等于 DP replica 数，且对所有 sample 一样。按领域 oversampling 造成的重复只会出现在被加权的领域，而且每次有不同的 occurrence id。', 'The multiplicity equals the number of DP replicas and is the same for every sample. Repeats from per-domain oversampling would appear only in the up-weighted domain, each with its own occurrence id.'),
      },
      {
        id: 'pad',
        label: l('尾部策略：n mod dp / 显式补齐的重复', 'Tail policy: n mod dp / explicit padded repeats'),
        value: `${r.config.n % r.config.dp} / ${r.paddedRepeats}`,
        key: true,
        supports: l('n 能被 dp 整除，补齐为 0：重复不是尾部补齐造成的。', 'n is divisible by dp and nothing was padded: the repeats do not come from tail padding.'),
      },
      {
        id: 'workers',
        label: l('rank 0 内：worker 0 与 worker 1 读到的相同 id 数', 'Inside rank 0: ids read by both worker 0 and worker 1'),
        value: String(overlap),
        key: true,
        supports: l('同一 rank 内的 workers 互不重叠：worker 级分片是对的，问题在 rank 级。', 'Workers inside a rank do not overlap: worker-level sharding is right and the problem is at rank level.'),
      },
      {
        id: 'epochs',
        label: l('epoch 0 与 epoch 1 的 permutation 开头', 'Start of the permutation in epoch 0 and epoch 1'),
        value: `e0: ${p0} | e1: ${p1}`,
        key: false,
        supports: l('shuffle 随 epoch 正常变化。这说明随机性没问题，但与“各 rank 读同一份”无关。', 'The shuffle changes with the epoch as it should. Randomness is fine, which says nothing about every rank reading the same data.'),
      },
      {
        id: 'steps',
        label: l('每 epoch step 数：实际 vs 按 dp 分片后的预期', 'Steps per epoch: actual vs expected with dp-way sharding'),
        value: `${num(r.perRank[0].length / MICRO_BATCH, 1)} vs ${num(r.config.n / r.config.dp / MICRO_BATCH, 1)}`,
        key: false,
        supports: l('与现象一致（约 dp 倍），但它只是后果：补齐过多或 oversampling 也会拉长 epoch。', 'Consistent with the symptom (about dp times), but it is only a consequence: heavy padding or oversampling would also lengthen the epoch.'),
      },
    ];
  },
  hypotheses: [
    {
      id: 'rank',
      label: l('sampler 没有按 DP rank 分片：每个 replica 都在读完整的 epoch', 'The sampler is not sharded by DP rank: every replica reads the whole epoch'),
      correct: true,
      feedback: l('对。各 rank 序列相同、每个 id 恰好被读 dp 次、rank 内 workers 不重叠，三条证据一起排除了其他解释。', 'Yes. Identical per-rank sequences, each id read exactly dp times and non-overlapping workers inside a rank together rule out the alternatives.'),
    },
    {
      id: 'oversample',
      label: l('这是数据混合里有意的 oversampling', 'This is the intended oversampling of the data mix'),
      correct: false,
      feedback: l('有意的重复有自己的 occurrence id，只出现在被加权的领域。这里是所有 sample 均匀地重复 dp 次。', 'Intended repeats carry their own occurrence ids and appear only in the up-weighted domain. Here every sample repeats uniformly dp times.'),
    },
    {
      id: 'tail',
      label: l('尾部补齐（pad）把样本重复了', 'Tail padding repeated the samples'),
      correct: false,
      feedback: l('补齐最多重复 dp − 1 个 sample，并且会被标成显式补齐。这里补齐数为 0。', 'Padding repeats at most dp − 1 samples and is marked as explicit. Here the padded count is 0.'),
    },
    {
      id: 'worker',
      label: l('每个 loader worker 都读了整份数据（worker 没有分片）', 'Every loader worker reads all the data (workers are not sharded)'),
      correct: false,
      feedback: l('那样同一 rank 内的两个 worker 会读到相同 id。观测到的重叠是 0。', 'Then two workers of one rank would read the same ids. The observed overlap is 0.'),
    },
  ],
  fixes: [
    {
      id: 'seed',
      label: l('换一个 shuffle seed（3 → 99）', 'Change the shuffle seed (3 → 99)'),
      run: () =>
        outcome({ seed: 99 }, (r) =>
          f(l('顺序变了（rank 0 现在先读 {first}），但所有 rank 仍然共享同一个 permutation：重复数仍是 {dup}。', 'The order changed (rank 0 now starts with {first}), but all ranks still share one permutation: duplicates are still {dup}.'), { first: firstIds(r, 4)[0], dup: String(r.unintendedDuplicates) }),
        ),
    },
    {
      id: 'workers',
      label: l('把每个 rank 的 loader workers 从 2 减到 1', 'Reduce loader workers per rank from 2 to 1'),
      run: () =>
        outcome({ workersPerRank: 1 }, (r) =>
          f(l('worker 级分片本来就没有问题；每个 rank 仍然读 {per} 个 sample，总消费 {total}，重复数 {dup}。', 'Worker-level sharding was never the problem; each rank still reads {per} samples, {total} in total, with {dup} duplicates.'), { per: String(r.perRank[0].length), total: String(r.totalConsumed), dup: String(r.unintendedDuplicates) }),
        ),
    },
    {
      id: 'tail',
      label: l('把尾部策略从 drop 改成 pad', 'Change the tail policy from drop to pad'),
      run: () =>
        outcome({ tail: 'pad' }, (r) =>
          f(l('n 能被 dp 整除，尾部策略没有东西可处理：补齐 {pad}，重复数 {dup}。', 'n is divisible by dp, so the tail policy has nothing to act on: {pad} padded, {dup} duplicates.'), { pad: String(r.paddedRepeats), dup: String(r.unintendedDuplicates) }),
        ),
    },
    {
      id: 'strided',
      label: l('让 sampler 按 DP rank 取 stride（rank r 取 permutation 的第 r, r+dp, … 位）', 'Make the sampler stride by DP rank (rank r takes positions r, r+dp, … of the permutation)'),
      run: () =>
        outcome({ rankMode: 'strided' }, (r) =>
          f(l('每个 rank 读 {per} 个互不相同的 sample；并集 {distinct} = n，交集为空，重复数 {dup}。每 epoch 的 step 数回到预期。', 'Each rank reads {per} samples that no other rank reads; the union is {distinct} = n, intersections are empty, duplicates {dup}. Steps per epoch return to the expected number.'), { per: String(r.perRank[0].length), distinct: String(r.distinctItems), dup: String(r.unintendedDuplicates) }),
        ),
    },
  ],
  rule: l('判定规则：分片引擎报告的非预期重复数 = 0，并且覆盖完整（不同 sample 数 = n，没有被丢弃的 sample）。', 'Rule: the sharding engine reports 0 unintended duplicates and coverage is complete (distinct samples = n, nothing dropped).'),
  explanation: [
    l('无放回采样的 DP 分片合同是：各 replica 的样本集合并集等于整个 epoch，两两交集为空。drop_last、补齐、oversampling 造成的遗漏或重复必须是显式声明的策略。', 'The contract of data-parallel sharding without replacement: the union of the replicas\' sample sets is the whole epoch and all pairwise intersections are empty. Anything missing or repeated because of drop_last, padding or oversampling must be a declared policy.'),
    l('这里每个 replica 都构造了同一个 permutation（同 seed、同 epoch），却没有只取属于自己的那一份。于是 4 个 replica 在每一步都算出同一批样本的梯度：global batch 名义上是 4 倍，独立信息量并没有增加，epoch 也变长了 4 倍。', 'Here every replica built the same permutation (same seed, same epoch) but did not keep only its own share. Four replicas therefore compute the gradient of the same samples at every step: the global batch is nominally four times larger, the independent information is not, and the epoch is four times longer.'),
    l('换 seed 只改变顺序，不改变“谁读哪一份”；worker 数量与尾部策略也与此无关。注意 seed 必须在各 rank 间相同：如果各 rank 用不同 seed 各自 shuffle 再取 stride，并集与交集的合同同样会被破坏。', 'Changing the seed changes the order, not who reads which share; the worker count and the tail policy are unrelated too. Note that the seed must be the same on all ranks: ranks that shuffle with different seeds and then stride break the union/intersection contract as well.'),
    l('分片单位是 DP replica，不是 world rank。一个 replica 内的 TP / PP ranks 协同处理同一个 batch，不应各自再取一份数据。', 'The unit of sharding is the DP replica, not the world rank. TP / PP ranks inside one replica work on the same batch together and must not each take their own share.'),
  ],
  nextMetric: l('每次消费记录 (epoch, dp_rank, worker, sample_id, occurrence_id)，然后按 sample_id 统计：若重复带有不同的 occurrence_id 且集中在被加权的领域，就是有意 oversampling；若同一 occurrence_id 出现在多个 dp_rank，就是分片错误。', 'Log (epoch, dp_rank, worker, sample_id, occurrence_id) per consumption and group by sample_id: repeats with different occurrence_ids concentrated in the up-weighted domain are intended oversampling; one occurrence_id appearing on several dp_ranks is a sharding bug.'),
  reference: l(
    '先核对计数：本 epoch 消费次数是不同 sample 数的 dp 倍，且每个 id 恰好出现 dp 次。再看各 rank 的起始序列逐位相同、rank 内 workers 不重叠、补齐数为 0。结论是 sampler 没有按 DP rank 分片。修复是让各 rank 用相同 seed 构造同一 permutation 后按 rank 取 stride；换 seed、改 worker 数或尾部策略都不改变分配。验收标准是并集 = 全集、交集 = 空、非预期重复 = 0。',
    'Check the counts first: consumptions this epoch are dp times the distinct samples and each id appears exactly dp times. Then note that the ranks start with identical sequences, workers inside a rank do not overlap and nothing was padded. The sampler is not sharded by DP rank. The fix is for all ranks to build one permutation from the same seed and take a per-rank stride; changing the seed, the worker count or the tail policy does not change the assignment. Acceptance: union = everything, intersections = empty, unintended duplicates = 0.',
  ),
};
