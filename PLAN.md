# kiara-site-search — Implementation Plan

General-purpose open-source product: **filter-first, private, in-process search
for static sites**, built on `@kapoorlabs/kiara-ts`. Design constraints carried
over from the kiara-rag product analysis:

- Filter-first: Kiara's structured filters + typo-tolerant keyword search are
  the differentiator; semantic techniques only assist, never lead.
- Simple and beneficial out of the box: one CLI command + one HTML tag must be
  enough to see value.
- Measured, not assumed: every capability lands with a test and a number.

## Phase 1 — v0.1 scaffold (this commit)

- [x] `src/types.ts` — bundle/row/result contracts; rows = six standard fields
      plus declared custom fields.
- [x] `src/fields.ts` — FieldSpec → Kiara schema (text/number/boolean).
- [x] `src/markdown.ts` + `src/html.ts` — front matter, h2 sectioning, anchors,
      inline-markdown and tag stripping.
- [x] `src/indexer.ts` — `indexDocuments` (pure) + `indexSite` (fs walker).
- [x] `src/searcher.ts` — keyword stage → hashing-embedder cosine re-rank;
      filters → EQUAL conditions; `error` instead of throw; snippets.
- [x] `src/element.ts` — `<kiara-search>` custom element: debounced search,
      keyboard navigation, `<mark>` highlighting, shadow-DOM styling.
- [x] `src/cli.ts` — `kiara-index` bin.
- [x] Tests (indexer + searcher incl. typo correction, filters, error path,
      round-trip) — `npm test`.
- [x] Demo: `demo/docs` → `kiara-index` → static page served by
      `scripts/serve.mjs` (`npm run demo` → http://localhost:4173).

## Phase 2 — React binding + publish

- [ ] `useKiaraSearch` hook in the sibling **kiara-react** repo (controlled
      input, results state, filters API) wrapping this package.
- [ ] Publish to npm as `@kapoorlabs/kiara-site-search` (public access);
      wire CI (typecheck + test + build on push).
- [ ] Preset recipes: Astro and Docusaurus integration snippets in README.

## Phase 3 — Retrieval quality, measured

- [ ] Port the kiara-rag eval harness: query classes (lexical / paraphrase /
      filtered) over a sample docs corpus; track recall@k in EVALUATION.md.
- [ ] Optional semantic mode: expose `@huggingface/transformers` MiniLM
      embedder as an opt-in `embed` (lazy model load, ~20 s warm-up measured
      in kiara-rag) — document the trade-off table (hashing vs MiniLM).
- [ ] Query expansion (PRF) behind `expand: true` only if the measured
      paraphrase gain repeats without the filtered-class regression.

## Phase 4 — Scale & robustness

- [ ] Worker mode using kiara-ts's `BrowserWorkerClient` so 10k+ section
      bundles don't block the main thread (scale methodology: kiara-rag's
      `eval/scale.mjs`).
- [ ] Title/section boost weights; tags as faceted counts (needs verified
      CONTAINS_EITHER semantics for comma-joined fields).
- [ ] Heading-aware HTML indexing (currently one row per page).

## Phase 5 — Ecosystem story

- [ ] GitHub Pages demo deployment + GIF in README.
- [ ] "Zero telemetry" claim documented (bundle never leaves the visitor).
- [ ]announce on the kiara-rag README as the first general-purpose application
     of the filter-first pattern.

## Success criteria

`npm run demo` works from a fresh clone; a visitor with a typo'd query gets the
right page in < 10 ms in-browser; no network request leaves the tab at query
time (verifiable in DevTools).