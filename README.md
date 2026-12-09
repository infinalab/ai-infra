# From Data to Gradients — An Interactive AI Infrastructure Lab

从数据到梯度：AI 基础设施交互实验室

A static, bilingual (Chinese default, full English) learning site about pretraining data
pipelines, training platforms and distributed GPU training. It follows one fictional case, the
**Atlas-7B Training Run**, from a raw document to a checkpoint.

Author: Xiaotao Feng · Target URL: https://infinalab.github.io/ai-infra/

## What is in it

- **Guided Journey / Trace one sample** — follow a `doc_id` through curation, release, tokens,
  sequences, DP replica, optimizer step and checkpoint lineage (`#/journey`, `#/trace/doc_017`).
- **Explore the System** — a system map with four views and ten chapters in four paths (`#/learn`).
- **Incident Room** — deterministic incidents checked by transparent rules (`#/incidents`).
- **Six labs (A–F)** shared by all of the above (`#/labs`).
- Interview mode, glossary search, printable cheat sheet, source register (`#/about`).

Everything runs in the browser. There is no backend, account, analytics or model API. No real
model is trained: the simulations are small, deterministic teaching models. See
[MODEL_ASSUMPTIONS.md](MODEL_ASSUMPTIONS.md).

## Run

Requires Node 24 or newer (`.nvmrc`).

```bash
npm ci
npm run dev        # http://localhost:5196/
npm test           # unit tests for the engines (Vitest)
npm run build      # typecheck + production build into dist/
npm run preview    # serves dist/ at http://localhost:4196/
npm run smoke      # browser smoke test; needs a running server, see below
```

The smoke test takes the base URL as an argument and needs Playwright's Chromium
(`npx playwright install chromium` once):

```bash
node e2e/smoke.mjs http://localhost:4196/
```

## Layout

```
src/app        router (hash), i18n, local progress store, URL-validated lab config, playback
src/engine     pure, deterministic simulation engines (no DOM, seeded PRNG) — unit tested
src/fixtures   synthetic corpus used by every lab
src/labs       lab panels (UI over the engines), one folder per lab, loaded on demand
src/content    chapters, glossary, interview questions, verified sources
src/incidents  incident definitions: evidence, fixes and the rule that judges them
src/pages      home, system map, trace, chapter, labs, incidents, interview, glossary, about
tests          Vitest suites for the engines
e2e            Playwright smoke test
```

Design rules worth knowing before changing anything:

- Engines never read the clock or `Math.random`. The same configuration and seed give the same
  result; animation replays a precomputed event list, so playback speed cannot change an outcome.
- Lab configuration in the URL is parsed against a schema with a version number; unknown or
  out-of-range values fall back to defaults. Input sizes are bounded.
- All copy is an `{ zh, en }` pair. Switching language keeps route, progress and lab state.
- Sources in `src/content/sources.ts` list only pages that were actually read, with the date,
  what they support and what was looked for but not found.

## Deploy

The build uses relative asset paths (`base: './'`) and hash routing, so `dist/` works under any
sub-path, including `/ai-infra/`, without server rewrites.

`.github/workflows/pages.yml` runs tests, builds and deploys `dist/` with GitHub Pages Actions.
To publish at `https://infinalab.github.io/ai-infra/`: create the repository `ai-infra` under the
`infinalab` account, push `main`, and set **Settings → Pages → Source** to **GitHub Actions**.

`homepage-project-card.md` holds the copy for the homepage project card.

## Limits

- Teaching simulations, not benchmarks; the hardware is a fictional "Teaching GPU".
- The corpus is 40 synthetic documents; the tokenizer is a small teaching tokenizer.
- Simulations are small enough to run on the main thread; there is no Web Worker.
- Progress, notes and lab settings live in `localStorage` on the device only.
