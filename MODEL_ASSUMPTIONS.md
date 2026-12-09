# Model assumptions

Every number on the site comes from a small deterministic teaching model in `src/engine/`.
None of them is a measurement of real hardware or a description of any organisation's system.
The Atlas-7B Training Run, its corpus and its "Teaching GPU" are fictional.

Each lab panel repeats its own assumptions in a collapsible "model assumptions" section; this file
is the overview. Common to all engines:

- Pure functions of configuration and seed. No clock, no `Math.random`. Animation replays a
  precomputed event list, so playback speed cannot change a result.
- Inputs are clamped to documented bounds; event lists are capped (5,000 events where relevant).
- Bytes use decimal GB (10⁹) with GiB shown alongside.

## Corpus, curation and dedup — `corpus.ts`, `fixtures/corpus.ts`

- 40 synthetic documents in three domains (web, code, math), written for this site. Default
  curation keeps 27.
- Stages run in a fixed order: ingest → extract → normalise → licence → PII → language → quality →
  exact dedup → near dedup → contamination → release. Real pipelines reorder or merge stages.
- Quality filters are simple heuristics (word count, symbol ratio, repeated-line ratio). They are
  not a quality model, and retention rate says nothing about model ability.
- Near dedup uses character shingles, MinHash and LSH banding. It detects surface overlap, not
  semantic equivalence; templates can be over-merged and paraphrases missed, and the lab shows both.
- PII handling is a single e-mail pattern replaced by `<EMAIL>`. It is an illustration only.
- A release is immutable; its id is a hash of content and curation configuration.

## Tokenizer, packing and mixing — `tokens.ts`, `mix.ts`

- The tokenizer is a small word-piece-like teaching tokenizer with a vocabulary built from the
  fixture and a byte fallback. It is not BPE and its token counts do not match any real tokenizer.
- Three packing policies: pad per document, plain concatenation, concatenation with a
  document-isolating attention mask. Token conservation is checked: every slot is a document
  token, EOS or padding.
- Loss targets exclude padding; whether a target that crosses a document boundary counts is a
  switch, because conventions differ.
- Mixing samples by document or by token with a largest-deficit rule. A per-sequence mixing unit
  is discussed in the chapter but not simulated.

## Storage reads — `storage.ts`

- LIST pages, then `min(concurrency, files)` streams, each with a static share of bandwidth; every
  GET pays a fixed latency and then transfers. No TCP dynamics, throttling or tail latency.
- A failed GET retries the whole file. With an independent per-request failure probability the
  expected re-read volume does not depend on file count; large files make retries coarser and
  higher-variance rather than more wasteful on average.

## Runtime loader — `loader.ts`

- A producer/consumer model: workers fetch and decode batches into a bounded queue; the GPU
  consumes one batch per step. Batches enqueue in completion order.
- Replicas are simulated independently; the wait at synchronisation points is summarised by the
  slowest replica rather than simulated here (Lab F does that).
- A wait is labelled startup, burst, fetch or decode by a stated rule; near capacity ≈ demand the
  burst/sustained label is inherently fuzzy.
- The analytic capacity estimate is approximate mean-value analysis and is shown next to the
  simulation, not instead of it.
- Shuffle is a buffer shuffle over shards; resume policies show what is lost or repeated when
  loader state is incomplete.

## Platform and checkpoints — `platform.ts`, `checkpoint.ts`, `run.ts`

- The job lifecycle is a small explicit state machine. The scheduler is a deterministic toy with
  quota, gang admission, topology domains and optional backfill. It is not Kubernetes, Kueue or
  Slurm, and its policies are stated in the panel.
- Cross-domain placement costs a single user-set slowdown factor.
- A checkpoint is usable only with a commit marker and matching checksums. Async saving pauses
  briefly for the snapshot and uploads in the background; upload backlog is modelled with slots.
- Resume variants (weights only, missing loader state, unchecked latest directory, changed number
  of replicas) are illustrations of what each omission does to data position and update count.
- The default Atlas run: 41 sequences, 10 optimizer steps, 2 data-parallel replicas, a node failure
  during the checkpoint of step 8, resume from step 6.
- Trace one sample shows data and execution lineage. It does not show how much any token
  contributed to any parameter.

## One training step and memory — `trainstep.ts`, `memory.ts`

- The step lab is a 42-parameter next-token model that can be checked by hand; analytic gradients
  are tested against finite differences. It is a single process.
- Persistent state defaults to 16 bytes per parameter: bf16 weights 2 + bf16 gradients 2 + fp32
  master weights 4 + two fp32 Adam moments 8. This is one common setup, not a rule. 7B parameters
  → 112 GB per device unsharded.
- Sharding formulas with group size D: ZeRO-1 `4P + 12P/D`, ZeRO-2 `2P + 14P/D`, ZeRO-3 `16P/D`.
  The transient full gradient before reduce-scatter under ZeRO-2 is this site's model.
- Activations follow a simple model in micro-batch, sequence length, hidden size and layers, with a
  user-set multiplier. TP and PP divide model state uniformly; activations are left undivided by TP
  (a deliberately conservative choice).
- No inference KV cache is included: this is training memory.

## Collectives and parallelism — `collectives.ts`, `parallel.ts`

- AllReduce, AllGather and ReduceScatter are computed on small arrays; the ring trace is tested to
  equal the direct result.
- Ring time: `2(D−1)α + 2(D−1)/D · S/β`, for a balanced, uncontended ring only. It does not predict
  the behaviour of any communication library, which chooses its own algorithms.
- Gradient bucketing in reverse registration order and the accumulation "no sync" idea are teaching
  simplifications.
- `world_size = DP × TP × PP`; global batch = micro-batch × accumulation × DP (dense model, no
  context parallelism). Rank ordering is selectable because frameworks differ.
- The description of sequence parallelism gathering at TP-region boundaries is this site's model.

## Schedules, timeline and capacity — `schedule.ts`, `timeline.ts`, `capacity.ts`

- Pipeline schedules: GPipe-style fill/drain and 1F1B, built from explicit task orders. The closed
  forms `m/(m+p−1)` and `(p−1)/(m+p−1)` hold for uniform stages with zero transfer time. Interleaved
  schedules are not modelled.
- The rank timeline produces data, communication, synchronisation and checkpoint waits. Memory and
  resource waits are not produced.
- The timeline charges collective latency once per collective, while the capacity model's ring
  formula charges it per hop. They are two teaching models, not one.
- Training compute uses `6·P·T` FLOPs, a rough estimate for dense Transformers. MFU is model FLOPs
  delivered over peak FLOPs; it is not device utilisation.
- Prices and peak FLOP/s are user inputs with fictional defaults.

## Incidents

Six incidents reuse the engines above. Each states its rule on the page, and the outcome of every
fix is recomputed by the engine. There is no AI scoring; free-text notes are stored locally and
compared by the reader with a reference answer.

## Sources

`src/content/sources.ts` lists the public pages that were read, each with the date, the
statements found there and the statements looked for but not found. Anything not supported by a
listed source is presented as a general concept or as this site's model.
