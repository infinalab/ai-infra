/**
 * Synthetic corpus for the Atlas-7B teaching case.
 * Every document was written for this site. Sources, licences and contact strings are invented;
 * nothing here comes from a real crawl, a real dataset or any employer's data.
 */
export type Domain = 'web' | 'code' | 'math';
export type Licence = 'permissive' | 'unknown' | 'restricted';

export interface RawDoc {
  doc_id: string;
  /** Invented source label, e.g. a fictional crawl bucket. */
  source: string;
  domain: Domain;
  /** Declared language tag as delivered by the (fictional) source. */
  language: 'en' | 'zh' | 'es' | 'de';
  licence: Licence;
  /** Raw payload as ingested; may contain markup, odd spacing or a synthetic contact string. */
  raw: string;
  /** What this document is in the fixture for. */
  role: 'plain' | 'code' | 'near-dup' | 'exact-dup' | 'template' | 'short' | 'multilingual' | 'noisy' | 'restricted' | 'leak';
}

const d = (n: number, source: string, domain: Domain, language: RawDoc['language'], licence: Licence, role: RawDoc['role'], raw: string): RawDoc => ({
  doc_id: `doc_${String(n).padStart(3, '0')}`,
  source,
  domain,
  language,
  licence,
  role,
  raw,
});

export const RAW_DOCS: RawDoc[] = [
  d(1, 'crawl/almanac', 'web', 'en', 'permissive', 'plain', '<p>The river port opened in spring. Barges carried grain downstream, and the town built a market beside the quay.</p>'),
  d(2, 'crawl/almanac', 'web', 'en', 'permissive', 'plain', 'A lighthouse keeper logs the weather twice a day. The record helps sailors plan a safe route along the coast.'),
  d(3, 'crawl/almanac', 'web', 'en', 'permissive', 'near-dup', 'The river port opened in spring. Barges carried grain downstream, and the town built a new market beside the quay.'),
  d(4, 'crawl/howto', 'web', 'en', 'permissive', 'plain', 'To brew tea, heat fresh water, warm the pot, add the leaves, and let them steep for three minutes before pouring.'),
  d(5, 'crawl/howto', 'web', 'en', 'permissive', 'exact-dup', 'To brew tea, heat fresh water, warm the pot, add the leaves, and let them steep for three minutes before pouring.'),
  d(6, 'crawl/howto', 'web', 'en', 'unknown', 'plain', 'A bicycle chain lasts longer when it is cleaned after wet rides and oiled lightly, then wiped so that dust does not stick.'),
  d(7, 'crawl/forum', 'web', 'en', 'permissive', 'short', 'Thanks, that worked!'),
  d(8, 'crawl/forum', 'web', 'en', 'permissive', 'noisy', '>>>>> !!!! ##### buy now click here win big ***** $$$$ >>>>> !!!! ##### ***** $$$$ <<<<< ~~~~~ %%%%% ^^^^^'),
  d(9, 'crawl/forum', 'web', 'en', 'permissive', 'plain', 'Reach me at ada.example@mail.invalid if the garden club still needs volunteers for the autumn planting weekend.'),
  d(10, 'crawl/shop', 'web', 'en', 'permissive', 'template', 'Product: blue kettle. Free delivery on orders over forty coins. Returns accepted within thirty days. Contact our help desk.'),
  d(11, 'crawl/shop', 'web', 'en', 'permissive', 'template', 'Product: red kettle. Free delivery on orders over forty coins. Returns accepted within thirty days. Contact our help desk.'),
  d(12, 'crawl/shop', 'web', 'en', 'permissive', 'template', 'Product: oak table. Free delivery on orders over forty coins. Returns accepted within thirty days. Contact our help desk.'),
  d(13, 'crawl/news', 'web', 'zh', 'permissive', 'multilingual', '港口在春天重新开放，货船把粮食运往下游，镇上在码头旁建起了集市。'),
  d(14, 'crawl/news', 'web', 'zh', 'permissive', 'multilingual', '图书馆延长了周末开放时间，读者可以在晚上八点前借书和还书。'),
  d(15, 'crawl/news', 'web', 'es', 'permissive', 'multilingual', 'El mercado abre los sábados por la mañana y los agricultores venden fruta, pan y queso de la región.'),
  d(16, 'crawl/news', 'web', 'de', 'permissive', 'multilingual', 'Der Zug fährt jeden Morgen um sieben Uhr ab und erreicht die Stadt am See kurz vor neun.'),
  d(17, 'crawl/almanac', 'web', 'en', 'permissive', 'plain', 'Bees dance to tell the hive where flowers are. The angle of the dance shows direction and its length shows distance, so other bees can find the field without searching.'),
  d(18, 'licensed/press', 'web', 'en', 'restricted', 'restricted', 'This members-only bulletin lists the committee budget for next year and may not be copied outside the society.'),
  d(19, 'crawl/almanac', 'web', 'en', 'permissive', 'leak', 'Question: a tank holds forty litres and leaks two litres an hour. After how many hours is it half empty? Answer: ten hours.'),
  d(20, 'crawl/howto', 'web', 'en', 'permissive', 'plain', 'Sourdough needs a warm corner and patience. Feed the starter with flour and water each morning until it doubles by noon.'),

  d(21, 'repo/toolkit', 'code', 'en', 'permissive', 'code', 'def mean(values):\n    total = 0\n    for v in values:\n        total += v\n    return total / len(values)'),
  d(22, 'repo/toolkit', 'code', 'en', 'permissive', 'near-dup', 'def mean(values):\n    total = 0\n    for x in values:\n        total += x\n    return total / len(values)'),
  d(23, 'repo/toolkit', 'code', 'en', 'permissive', 'code', 'def clamp(x, lo, hi):\n    if x < lo:\n        return lo\n    if x > hi:\n        return hi\n    return x'),
  d(24, 'repo/pipeline', 'code', 'en', 'permissive', 'code', 'SELECT region, COUNT(*) AS orders\nFROM sales\nWHERE day >= 10\nGROUP BY region\nORDER BY orders DESC'),
  d(25, 'repo/pipeline', 'code', 'en', 'permissive', 'template', '# Licensed for teaching use. See the notice file for details.\n# Licensed for teaching use. See the notice file for details.\n# Licensed for teaching use. See the notice file for details.\nVERSION = 3'),
  d(26, 'repo/pipeline', 'code', 'en', 'permissive', 'code', 'for batch in loader:\n    loss = model(batch)\n    loss.backward()\n    optimizer.step()\n    optimizer.zero_grad()'),
  d(27, 'repo/toolkit', 'code', 'en', 'unknown', 'code', 'function debounce(fn, wait) {\n  let timer = null;\n  return (...args) => {\n    clearTimeout(timer);\n    timer = setTimeout(() => fn(...args), wait);\n  };\n}'),
  d(28, 'repo/toolkit', 'code', 'en', 'permissive', 'short', 'x = 1'),
  d(29, 'repo/pipeline', 'code', 'en', 'permissive', 'exact-dup', 'def clamp(x, lo, hi):\n    if x < lo:\n        return lo\n    if x > hi:\n        return hi\n    return x'),
  d(30, 'repo/toolkit', 'code', 'en', 'permissive', 'code', 'def chunks(items, size):\n    for start in range(0, len(items), size):\n        yield items[start:start + size]'),

  d(31, 'notes/algebra', 'math', 'en', 'permissive', 'plain', 'Let a and b be even integers. Then a = 2m and b = 2n, so a + b = 2(m + n), which is even.'),
  d(32, 'notes/algebra', 'math', 'en', 'permissive', 'near-dup', 'Let a and b be even integers. Then a = 2m and b = 2n, so a + b = 2(m + n), which is also even.'),
  d(33, 'notes/algebra', 'math', 'en', 'permissive', 'plain', 'The sum of the first n odd numbers is n squared: 1 + 3 + 5 = 9 = 3 squared, and each new odd number adds one more border to the square.'),
  d(34, 'notes/geometry', 'math', 'en', 'permissive', 'plain', 'In a right triangle the square on the longest side equals the two other squares together, so sides 3 and 4 give a longest side of 5.'),
  d(35, 'notes/geometry', 'math', 'zh', 'permissive', 'multilingual', '三角形的三个内角之和等于一百八十度，所以直角三角形的两个锐角互余。'),
  d(36, 'notes/probability', 'math', 'en', 'permissive', 'plain', 'A fair coin lands heads with probability one half. Two independent tosses give two heads with probability one quarter.'),
  d(37, 'notes/probability', 'math', 'en', 'permissive', 'short', '2 + 2 = 4'),
  d(38, 'notes/algebra', 'math', 'en', 'permissive', 'leak', 'Question: solve 3x + 5 = 20. Subtract 5 to get 3x = 15, then divide by 3. Answer: x = 5.'),
  d(39, 'notes/geometry', 'math', 'en', 'permissive', 'plain', 'A circle of radius r has circumference 2 pi r. Doubling the radius doubles the circumference and makes the area four times as large.'),
  d(40, 'notes/probability', 'math', 'en', 'unknown', 'plain', 'The average of many dice rolls drifts toward three and a half. One roll tells little, but a thousand rolls rarely stray far.'),
];

/** Held-out evaluation items of the fictional Atlas benchmark. Training data must not contain them or close copies. */
export interface EvalItem {
  eval_id: string;
  text: string;
}
export const EVAL_ITEMS: EvalItem[] = [
  { eval_id: 'eval_01', text: 'Question: a tank holds forty litres and leaks two litres an hour. After how many hours is it half empty? Answer: ten hours.' },
  { eval_id: 'eval_02', text: 'Question: solve 3x + 5 = 20. Subtract 5 to get 3x = 15, then divide by 3. Answer: x = 5.' },
  { eval_id: 'eval_03', text: 'Question: a train leaves at seven and arrives at nine. How long is the trip? Answer: two hours.' },
];

export const DOMAINS: Domain[] = ['web', 'code', 'math'];
