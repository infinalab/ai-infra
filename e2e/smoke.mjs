// Smoke test against a running server. Usage: node e2e/smoke.mjs [baseUrl]
// Checks every route, language persistence, deep links, key interactions and horizontal overflow.
import { chromium } from 'playwright';

const BASE = (process.argv[2] ?? 'http://localhost:4196/ai-infra/').replace(/#.*$/, '');
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()} :: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`${page.url()} :: ${e.message}`));

const go = async (hash, wait = 350) => {
  await page.goto(`${BASE}#${hash}`);
  await page.waitForTimeout(wait);
};
const settle = async () => {
  // wait until lazily loaded panels have rendered
  await page.waitForFunction(() => !document.querySelector('[data-panel-loading]'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
};

// collect ids from the app's own index pages
await go('/learn');
const chapters = await page.$$eval('[data-testid^="chap-card-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('chap-card-', '')));
ok(chapters.length === 10, `expected 10 chapters, got ${chapters.length}`);
await go('/incidents');
const incidents = await page.$$eval('[data-testid^="inc-card-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('inc-card-', '')));
ok(incidents.length >= 6, `expected >= 6 incidents, got ${incidents.length}`);
await go('/labs');
const panels = await page.$$eval('.card ul a', (els) => els.map((e) => e.getAttribute('href').replace(/^#/, '')));
ok(panels.length >= 15, `expected >= 15 lab panels, got ${panels.length}`);

const routes = ['/', '/journey', '/trace/doc_017', '/trace/doc_005', '/learn', '/labs', '/incidents', '/interview', '/glossary', '/cheatsheet', '/about',
  ...chapters.map((c) => `/learn/${c}`), ...incidents.map((i) => `/incidents/${i}`), ...panels];

// every route renders in both languages without errors or sideways scroll at three widths
for (const [w, h] of [[1280, 900], [390, 800], [820, 1000], [1920, 1080]]) {
  await page.setViewportSize({ width: w, height: h });
  for (const r of routes) {
    await go(r, 150);
    await settle();
    const info = await page.evaluate(() => ({
      h1: document.querySelector('h1')?.textContent ?? '',
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      overlay: !!document.querySelector('vite-error-overlay'),
      missing: document.querySelectorAll('[data-panel-missing],[data-panel-error]').length,
    }));
    ok(info.h1.length > 0, `${w}px ${r}: no h1`);
    ok(info.over <= 1, `${w}px ${r}: horizontal overflow ${info.over}px`);
    ok(!info.overlay, `${w}px ${r}: error overlay`);
    ok(info.missing === 0, `${w}px ${r}: ${info.missing} panel(s) failed to load`);
  }
}
await page.setViewportSize({ width: 1280, height: 900 });

// language: default zh, switch to en, persists across navigation and reload
await go('/');
ok((await page.textContent('h1')).includes('追踪一个样本'), 'default language is not Chinese');
await page.click('[data-testid="lang-en"]');
ok((await page.textContent('h1')).includes('Follow one sample'), 'English switch failed');
ok((await page.getAttribute('html', 'lang')) === 'en', 'html lang not updated');
await go('/learn/c01');
ok(!/[一-鿿]/.test(await page.textContent('h1')), 'chapter title still Chinese after switching');
await page.reload();
await page.waitForTimeout(300);
ok((await page.getAttribute('html', 'lang')) === 'en', 'language not persisted after reload');

// English pages must not leak Chinese outside elements explicitly marked lang=zh
for (const r of ['/', '/learn', '/labs', '/incidents', '/cheatsheet', '/about', '/journey', ...chapters.map((c) => `/learn/${c}`), ...incidents.map((i) => `/incidents/${i}`)]) {
  await go(r, 150);
  await settle();
  const leak = await page.evaluate(() => {
    const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
    const out = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!/[一-鿿]/.test(n.nodeValue)) continue;
      if (n.parentElement.closest('[lang^="zh"],[data-allow-zh],pre,code,.tok,option,select')) continue;
      out.push(n.nodeValue.trim().slice(0, 40));
    }
    return out.slice(0, 3);
  });
  ok(leak.length === 0, `EN ${r}: Chinese text leaked: ${JSON.stringify(leak)}`);
}
await page.click('[data-testid="lang-zh"]');

// trace: kept doc reaches checkpoint stage; excluded doc stops at curation
await go('/trace/doc_017');
ok(await page.isVisible('[data-testid="trace-stage-checkpoint"]'), 'doc_017 trace has no checkpoint stage');
await go('/trace/doc_005');
ok(await page.isVisible('[data-testid="trace-stop"]'), 'doc_005 trace does not stop');
ok(!(await page.$('[data-testid="trace-stage-tokens"]')), 'excluded doc shows token stage');
await go('/journey');
await page.click('[data-testid="trace-next"]');
ok(await page.isVisible('[data-testid="trace-stage-curation"]'), 'guided Next did not advance');

// chapter: predict feedback + progress persists
await go('/learn/c03');
await settle();
await page.click('[data-testid="predict-0"]');
ok(await page.isVisible('[data-testid="predict-feedback"]'), 'no predict feedback');
await page.click('[data-testid="mark-done"]');
await page.reload();
await page.waitForTimeout(300);
ok((await page.textContent('[data-testid="mark-done"]')).includes('✓'), 'done state not persisted');

// lab deep link with config: packing panel honours URL and share round-trips
await go('/labs/b/packing?lab=b.packing&v=1&policy=concat&seqLen=32');
await settle();
ok((await page.inputValue('[data-testid="pk-seqlen-num"]').catch(() => '')) === '32', 'deep-link config not applied (seqLen)');
// malformed config degrades to defaults instead of crashing
await go('/labs/b/packing?lab=b.packing&v=1&policy=%3Cscript%3E&seqLen=99999999');
await settle();
ok(await page.isVisible('[data-testid="pk-strip"]'), 'panel crashed on malformed config');

// incident flow: evidence → hypothesis → fix → explanation, note persisted
await go(`/incidents/${incidents[0]}`);
await page.click('[data-testid^="ev-"]:not([data-testid^="ev-val-"])');
await page.click('[data-testid^="hyp-"]:not([data-testid="hyp-feedback"])');
ok(await page.isVisible('[data-testid="hyp-feedback"]'), 'no hypothesis feedback');
await page.click('[data-testid^="fix-"]:not([data-testid="fix-outcome"])');
ok(await page.isVisible('[data-testid="fix-outcome"]'), 'no fix outcome');
await page.fill('[data-testid="inc-note"]', 'queue empty, loader below demand');
await page.click('[data-testid="inc-reveal"]');
ok(await page.isVisible('[data-testid="inc-explanation"]'), 'no explanation');
await page.reload();
await page.waitForTimeout(300);
ok((await page.inputValue('[data-testid="inc-note"]')) === 'queue empty, loader below demand', 'note not persisted');
// every incident has at least one fix that resolves it and one that does not
for (const id of incidents) {
  await go(`/incidents/${id}`, 200);
  const fixes = await page.$$eval('[data-testid^="fix-"]', (els) => els.map((e) => e.getAttribute('data-testid')));
  const res = [];
  for (const f of fixes) {
    await page.click(`[data-testid="${f}"]`);
    res.push(await page.getAttribute('[data-testid="fix-outcome"]', 'data-resolved'));
  }
  ok(res.includes('true') && res.includes('false'), `${id}: fixes outcomes ${JSON.stringify(res)} need both resolved and unresolved`);
}

// glossary search + deep link
await go('/glossary?q=shard');
const n1 = await page.$$eval('[data-testid="term"]', (e) => e.length);
ok(n1 > 0, 'glossary search for "shard" is empty');
await page.fill('[data-testid="glossary-search"]', 'zzzzqq');
ok((await page.$$eval('[data-testid="term"]', (e) => e.length)) === 0, 'glossary nonsense query returned terms');

// map views + keyboard reachability
await go('/');
for (const v of ['control', 'physical', 'fault', 'data']) {
  await page.click(`[data-testid="map-${v}"]`);
  ok((await page.getAttribute(`[data-testid="map-${v}"]`, 'aria-pressed')) === 'true', `map view ${v} not selected`);
}
await page.reload();
await page.waitForTimeout(300);
await page.keyboard.press('Tab');
ok(await page.evaluate(() => document.activeElement?.classList.contains('skip')), 'first Tab stop is not the skip link');

// unknown routes and oversized hashes do not crash
await go('/nope/nope');
ok(await page.isVisible('[data-testid="not-found"]'), 'no not-found page');
await go('/learn/' + 'x'.repeat(3000));
ok((await page.textContent('h1')).length > 0, 'oversized hash crashed');

// reduced motion: page still renders
const rm = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
const p2 = await rm.newPage();
await p2.goto(`${BASE}#/labs/b/packing`);
await p2.waitForTimeout(800);
ok(await p2.isVisible('[data-testid="pk-strip"]'), 'reduced-motion render failed');
await rm.close();

ok(errors.length === 0, `console errors:\n  ${[...new Set(errors)].slice(0, 12).join('\n  ')}`);
await browser.close();
console.log(`routes checked: ${routes.length} × 4 widths`);
if (fails.length) { console.error(`FAIL (${fails.length})\n- ${fails.join('\n- ')}`); process.exit(1); }
console.log('smoke: all checks passed');
