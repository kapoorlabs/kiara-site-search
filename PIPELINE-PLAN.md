# Kiara Site Search — Knowledge-Graph Pipeline Plan (v0.2)

> **Superseded in part (0.4.0):** the JSON "OKF" graph file described in §4
> no longer exists. The graph is now internal only, never written to disk,
> and *OKF* means the open
> [Open Knowledge Format v0.3](https://github.com/open-knowledge-format/open-knowledge-format)
> folder-of-Markdown bundles, which Kiara both reads and writes. The pipeline,
> hierarchy and index-schema design below is unchanged. Read "OKF graph" as
> "the internal knowledge graph".

> **Status:** Design v8 — user-feedback revision (5 design→review iterations + 3 user-feedback revisions; log in §14; conclusion §15)
> **Scope:** Evolves `kapoorlabs/kiara-site-search` from a flat static-site search toolkit into:
> **docs directory → knowledge graph (OKF) → typo-forgiving, synonym-aware, hierarchy-aware keyword search.**
> Companion to the repo's `PLAN.md` (original roadmap); this becomes the concrete Phase 2+ execution plan.

---

## 1. Vision → Design mapping

| Requirement (from product owner) | Design decision |
|---|---|
| "Point to docs in CLI" | `kiara-index <dir>` (already exists in v0.1; extended, §9) |
| "Create knowledge graph in OKF format" | New `src/graph/` module emits **OKF 1.0** — an Open Knowledge Format JSON graph spec defined in §4 |
| "Related documents linking each other through file paths" | `links_to` edges: markdown/HTML relative links resolved against the corpus (§6) |
| "Layer 1: remove stop words" | Curated English stop list, `src/pipeline/stopwords.ts` (§5.1) |
| "Layer 2: normalize — stem + map to common synonym (error/exception/failure → error)" | `src/pipeline/{stopwords,synonyms,normalize}.ts` (stemmer adopted from kiara-ts); fixed order: stop-word removal → stem → synonym canonicalization (§5.2) |
| "Mine meaningful attributes → hierarchical structure: root → filenames → headings → sections → paragraphs" | New recursive heading parser (replaces `markdownToSections` in the indexer) + HTML mapping; front-matter keys become node attributes (§6) |
| "Each layer = one-edit-away list of words → typo-forgiving best match" | One `textField(..., { oneEditAway: true })` per layer, declared **in hierarchy order** — kiara's internal row-store is a tree branched by field values in schema order, so the index tree's levels become file → heading → section → paragraph (§7) |
| "Query goes through the same pipeline" | Symmetric `normalizeQuery()` in the searcher before `bestMatch` (§8) |

**Standing constraints (carried from v0.1):** the **only** runtime dependency is `@kapoorlabs/kiara-ts` — its API is used directly (`Store`, `KeywordSearch`, `textField`, `bestMatch`); **no React, no framework** — `<kiara-search>` is a vanilla web component (custom element + shadow DOM); zero backend; works out of the box; honest positioning — **lexical** search only (no semantic analysis; that remains kiara-rag's job).

---

## 2. Product decisions & assumptions

- **D1 — Ship in this repo as v0.2.0.** The vision is the natural v2 of kiara-site-search, not a new repo. (If a separate package is later preferred, phases port unchanged.)
- **D2 — OKF is defined here.** "Open Knowledge Format" v1.0 is a small JSON graph spec owned by this project (§4). If an external standard emerges, a converter is trivial because OKF is plain JSON.
- **D3 — Lexical, not semantic.** The synonym layer is a *curated approximation* of semantics (seed thesaurus, user-extensible) — not embeddings, not NLP. Stated in the README, not hidden.
- **D4 — OKF is the single source of truth.** The indexer always builds the graph first; `search-index.json` becomes a **projection** of OKF. One code path: `docs → graph → { okf, bundle }`.
- **D5 — Pipeline ON by default.** v0.2 changes row text semantics (normalized terms). Escape hatch: `--no-normalize`. Documented as a behavior change in CHANGELOG; 0.2.0 is pre-1.0 so this is acceptable.
- **D6 — Back-compat.** v0.1 CLI flags and JS API keep working; `search-index.json` stays the browser artifact so existing `<kiara-search>` embeds keep functioning.
- **D7 — Simple CLI, sane defaults.** Built-in English stop-word and synonym seeds are **always the default** — a user who never passes a lexicon flag gets the full pipeline. The only overrides are `--stopwords file` and `--synonyms file` (each *replaces* its default; no merge flags). Defaults are grounded in open-source lexicon projects (§5.4), not hand-rolled lists.

---

## 3. Architecture

```mermaid
flowchart LR
  A[docs/ directory<br/>md + html] --> B[kiara-index CLI]
  B --> P[Normalization pipeline<br/>1. stop-word removal<br/>2. stem + synonym canonicalization]
  A --> L[Link extraction<br/>relative file paths]
  P --> G[Knowledge-graph builder<br/>root → file → heading<br/>→ section → paragraph]
  L --> G
  G --> O[(OKF file<br/>knowledge-graph.okf.json)]
  O --> X[Bundle projection<br/>search-index.json]
  X --> W[&lt;kiara-search&gt; component]
  Q[User query] --> P
  P --> W
  W --> K[Per-layer bestMatch<br/>one-edit-away keyword search]
```

---

## 4. OKF — Open Knowledge Format (spec v1.1)

Single UTF-8 JSON file (convention: `knowledge-graph.okf.json`).

```jsonc
{
  "okf": "1.1",
  "generator": "kiara-site-search/0.3.0",
  "created": "2026-12-22T20:00:00.000Z",
  "root": "n1",
  "nodes": [
    { "id": "n1", "type": "root", "label": "docs" },
    { "id": "n2", "type": "document", "path": "guides/payments.md", "title": "Payments Guide",
      "url": "/docs/guides/payments.html", "terms": ["guides", "payments", "guide"],
      "attrs": { "description": "..." } },
    { "id": "n3", "type": "heading", "level": 2, "text": "Payment Terms", "anchor": "payment-terms",
      "terms": ["payment", "terms"] },
    { "id": "n4", "type": "section", "headingId": "n3", "terms": ["net", "terms", "are", "due"] },
    { "id": "n5", "type": "paragraph", "text": "Invoices are due within 30 days.",
      "terms": ["invoices", "are", "due", "within", "days"] }
  ],
  "edges": [
    { "from": "n1", "to": "n2", "type": "contains" },
    { "from": "n2", "to": "n3", "type": "contains" },
    { "from": "n3", "to": "n4", "type": "contains" },
    { "from": "n4", "to": "n5", "type": "contains" },
    { "from": "n2", "to": "n7", "type": "links_to", "via": "./refunds.md", "anchor": "windows" }
  ]
}
```

### Hierarchy (fixed order — filename first, paragraph terminal)

```
root "docs"
 └── document "guides/payments.md"        → value: file terms (list of strings)
      ├── heading "Payment Terms"          → value: heading terms (list of strings)
      │    └── section "Net Terms"         → value: section terms (list of strings)
      │         ├── paragraph "…"          → value: paragraph terms (list of strings)  [terminal]
      │         └── paragraph "…"          [terminal]
      └── heading "…"                      → …
```

Every content node's value **is a list of term strings**; `paragraph` is always a terminal node.

### Node types

| type | required fields | value (list of strings) | notes |
|---|---|---|---|
| `root` | `id`, `type`, `label` | — | exactly one; label = index dir name |
| `document` | `id`, `type`, `path` | `terms` = file terms (filename + title, raw tokens) | `path` is corpus-relative POSIX; optional `title`, `url`, `attrs` (front-matter; values `string \| number \| boolean \| string[]` — arrays stored as data, not filterable in v1) |
| `heading` | `id`, `type`, `level` (2–6), `text` | `terms` = raw heading tokens | optional `anchor` (unique per document, slug + `-2`… on collision); H1 is the document title, not a heading node |
| `section` | `id`, `type`, `headingId` | `terms` = raw section tokens | span of content under one heading |
| `paragraph` | `id`, `type`, `text` | `terms` = raw paragraph tokens | **terminal node**; original text kept verbatim (for snippets) |

### Edge types

| type | meaning | v1 rule |
|---|---|---|
| `contains` | hierarchy parent → child | forms a tree rooted at `root` |
| `links_to` | document → document | from `document` nodes only; `via` = the raw href as written; optional `anchor` carries the `#fragment` separately; only intra-corpus targets |

### Validation rules (enforced by exported `validateOkf()`)

unique `id`s · edges reference existing nodes · exactly one `root` · `contains` edges form a spanning tree · `links_to` only between document nodes · `okf` version string present.

**Determinism:** nodes/edges emitted in sorted walk order, sequential ids `n1…nN`; byte-stable output except the `created` timestamp.

**Versioning policy:** OKF follows semver — `1.0` → `1.x` changes are additive (new optional fields); major bumps may break. `readOkf()` rejects unsupported major versions with a clear error. `readOkf()`/`validateOkf()` are **exported standalone**, so third-party tools can consume and validate OKF without importing any search code — the format is the reusable artifact, not just an internal intermediate.

**Purity rule (since v1.1):** OKF files are human-readable artifacts — node `terms` hold **raw tokens** (plain lowercased words from the text, numbers excluded), never pipeline output. The normalization pipeline (§5) never runs during graph building; it applies when the graph is **projected onto a search index** (`bundleFromOkf`), driven by the bundle meta. This keeps OKF files stable, lexicon-independent and reusable outside search.

---

## 5. Normalization pipeline (applied at projection and querying)

Pure, dependency-free, deterministic — one implementation used on both sides so index and query vocabularies meet. Since v0.3 "indexing" means **projecting the OKF graph onto the bundle**: the graph stores raw tokens (§4 purity rule), and this pipeline normalizes each node's terms at projection time — not during graph building.

### 5.1 Layer 1 — stop-word removal

- **Default: the Snowball English stop list** (BSD-licensed, snowballstem.org) — a canonical, tiny, permissively licensed list; shipped built-in so **no flag is required** (D7).
- Override: `--stopwords file` (one word per line, `#` comments) **replaces** the default. There is deliberately no merge flag — one behavior, easy to reason about. See §5.4 for the open-source lexicon sources and converter.

### 5.2 Layer 2 — normalization (per remaining word)

Order matters and is fixed: **lowercase → strip punctuation → stem → synonym-lookup on the stemmed form.**

1. **Stem** — `stemEnglishToken()` **from kiara-ts** (verified public export, `dist/text/stemming.d.ts`). Adopting the library's own stemmer keeps index and query vocabularies in lock-step and stays zero-dep — kiara-ts is already the sole runtime dependency and ships in the browser bundle. Kiara's `stemmedIndex` field option stays **unset**: we pre-normalize ourselves, and double-stemming would corrupt terms.
2. **Synonym canonicalization** — default thesaurus ≈ 150 technical groups **distilled from WordNet 3.1** (§5.4), e.g. `error,exception,failure,fail` (first entry = canonical). Lookup keyed on the **stemmed** form so inflections converge first (`exceptions → exception → error`). **Canonical terms are single words** (multi-word canonicals are not supported in v1). Override via `--synonyms file` (same format, **replaces** the default; stemmed-form collisions resolve last-write-wins with a build-time warning).

**Pipeline rules (all tested):**
- Stop-word removal runs **twice**: on raw tokens, and again on stemmed forms (so inflected stop words like "having" don't survive as junk stems).
- Pure-number tokens are **excluded from `terms`** (kept in original text) — they pollute the one-edit dictionary and fuzz-match dangerously.
- Dedup is exact-duplicate, order-preserving; if normalization collapses a query to zero terms, the searcher falls back to stemmed raw tokens.
- `fileTerms` tokenization: split the path on `/ - _ .` plus camelCase boundaries, drop the extension, normalize each token.

```ts
normalizeText(raw: string): { terms: string[]; original: string }
// tokens → drop stopwords → stemEnglishToken (from kiara-ts) → synonymOf(stem) → dedupe, order-preserving
```

**Behavior boundaries:** numbers and mixed alphanumerics are kept as tokens (no stemming); non-Latin scripts pass through unchanged (the stemmer no-ops — the pipeline is English-centric by design, per the requirement "for each English word").

### 5.4 Open-source lexicon projects (proposed sources)

The built-in defaults are **derived from established open-source projects** (not hand-rolled), and a converter script lets users scale up without adding runtime dependencies:

| Purpose | Project | License | Use |
|---|---|---|---|
| Stop words (default) | **Snowball English stop list** — snowballstem.org | BSD | Shipped built-in as the default stop list (canonical, ~130–180 words, pairs naturally with the Snowball-family stemmer) |
| Stop words (breadth) | **stopwords-iso** (github.com/stopwords-iso/stopwords-iso) | MIT | 57-language collection; source for extended per-language lists via the converter |
| Synonyms (default seed) | **WordNet 3.1** — Princeton WordNet | WordNet License (permissive, attribution in README) | Synsets map 1:1 to our "one group per line" format (each synset = one group, canonical = its most common single-word lemma); the shipped ~150-group seed is distilled from technical synsets |
| Synonyms (max coverage) | **Moby Thesaurus II** | Public domain | ~30k headwords; the converter's "big thesaurus" option for users who want broad recall |

**`scripts/build-lexicons.mjs`** (Phase A deliverable): fetches/derives from the sources above → filters to single-word groups → emits CLI-compatible `stopwords.txt` / `synonyms.txt`. The **runtime stays zero-dependency** — the converter is a dev-time script, the CLI consumes plain text files, and the shipped defaults stay small.

**Known limitation (documented, not hidden):** highlighting operates on normalized terms matched back against original text by stem-prefix — approximate for inflected display words.

### 5.3 Symmetry contract

Indexing and querying call the **same** `normalizeText()` — **with the same lists**: the bundle `meta` embeds the *effective* stop-word list and synonym groups (a few KB; hard cap 64 KB with a build warning), so the browser normalizes queries exactly as the index was built. `meta.pipeline = "kiara-normalize/1"` records the version; the searcher normalizes the query only when the marker is present. `SiteSearchBundle` gains an optional `meta` object and bumps to `version: 2` — an **additive, backward-compatible** type change; a v0.1 reader served a v2 bundle (stale cached element) gets a clear mismatch error, not silent degradation.

---

## 6. Hierarchy mining & graph building

- **Markdown:** a **new recursive heading parser replaces `markdownToSections` in the indexer** (the v0.1 helper only recognizes `##`, returns a flat list, and its `cleanText` collapses whitespace — unsuitable for the tree; it stays exported for compatibility). Front-matter → `document.attrs`; **H1 = document title** (v0.1 convention); H2–H6 → `heading` nodes; content between headings → `section`; blank-line-separated blocks → `paragraph` nodes; content before the first heading attaches to an implicit document-level section. Code fences are **skipped for terms** but preserved inside their paragraph's original text.
- **Front-matter coercion:** values become `string` by default; `--field name:number|boolean` coerces numerics/booleans; repeated keys or YAML-ish lists → `string[]` (stored as data per §4).
- **HTML:** `<title>`/`<h1>` → title/heading; `<h2>…<h6>` → headings; `<p>`/`<li>` → paragraphs (reuses `htmlToText` for term mining).
- **Variable depth is legal:** the hierarchy degrades gracefully — a file with no headings links `document → paragraph` directly; an empty file is still a `document` node (so `links_to` targets always resolve). `contains` remains a tree; only its depth varies.
- **Front-matter attributes:** scalar keys (`title`, `description`, custom) → node `attrs`; with existing `--field name:type` they additionally become filterable Kiara fields (unchanged mechanism).
- **Link extraction:** markdown `[…](…)` (inline **and reference-style**) + HTML `<a href>`; resolution matrix: resolve relative to the source file's directory → URL-decode → try the path as-is, then with `.html`→`.md` extension substitution → a directory link resolves to its `index.md`; **edge only if the target resolves to a corpus file**; external (`http(s)`, `mailto:`), pure-anchor (`#`), and self-links are counted, not edged. `./a.md#section` edges to the document with `via: "./a.md#section"` kept whole in `via` (the anchor also populates the optional `anchor` field).
- **`--graph-depth paragraph|section|heading`** caps detail for huge corpora (default `paragraph`).
- Deterministic ordering throughout (sorted walk, stable ids).

---

## 7. Indexing & Kiara schema — the hierarchy IS the internal index tree

**Verified from the kiara-ts source** (`store/execution-index.js`, `store/types.d.ts`): `Store.prepare()` builds an internal **ExecutionIndex tree** — for every row it walks the schema's fields **in declaration order**, navigating/creating one child node per field value; every node carries `rowIds` (postings) and leaves hold `terminalRows`. `TrieNode` = `{ id, fieldName, level, parentId, childIds, rowIds }`. At query time `KeywordSearch` builds a **per-field `DictionaryTrie`** for every `oneEditAway` field — that is where typo-forgiving candidate lookup lives (`query/keyword-search.js`).

**Consequence: the hierarchy you specified is realized by field ORDER.** Declare the layer fields in hierarchy order and kiara's internal tree branches exactly like the document tree — file terms at the top, heading terms beneath, section terms beneath, paragraph terms at the leaves:

```mermaid
flowchart TB
  R["root"] --> F["fileTerms: 'guide payment'<br/>= guides/payments.md"]
  F --> H1["headingTerms: 'payment term'<br/>= heading 'Payment Terms'"]
  H1 --> S1["sectionTerms: 'net term'<br/>= section 'Net Terms'"]
  S1 --> P1["paragraphTerms: 'invoice due within day'<br/>→ row: 'Invoices are due within 30 days.'"]
  S1 --> P2["paragraphTerms: 'card accepted'<br/>→ row: 'We accept cards.'"]
  F --> H2["headingTerms: 'refund policy'<br/>= heading 'Refund Policy' → …"]
```

**Schema — one Kiara row per paragraph (the terminal node = the tree's leaf):**

| field | source | Kiara field config |
|---|---|---|
| `fileTerms` | filename (+ title) — raw in the OKF, normalized at projection | `textField(..., { caseInsensitive: true, oneEditAway: true })` |
| `headingTerms` | ancestor headings' terms, joined | same |
| `sectionTerms` | section terms | same |
| `paragraphTerms` | paragraph's own terms | same |
| `title` | document title | standard text field |
| `path` | document path | standard text field (filter) |
| `text` | **original paragraph text, verbatim** | `textField("text", { ignoreIndex: true })` — stored for the embed re-ranker and snippets, **not** keyword-indexed (raw query tokens must not bypass the pipeline) |
| `crumbs` | display lineage (document title › heading › section labels) | text `{ ignoreIndex: true }` — storage only, for breadcrumbs |
| custom fields | front-matter via `--field` | as declared |

**Why one row per paragraph:** the paragraph is the **terminal node** of the hierarchy — the leaf of the internal tree. The inner nodes (file / heading / section) don't need rows of their own: they **are** the tree nodes kiara builds from the layered field values. Two paragraphs under the same heading share that heading's tree node; the tree only merges nodes whose normalized term lists are identical.

**Layer fields are declared first, in hierarchy order** — the internal tree's shape follows schema field order (verified: `buildExecutionIndex` walks `data.schema.fields` in order), so this declaration is what makes the index tree mirror the document tree. Storage/filter fields (`title`, `path`, `text`, `crumbs`, custom) come after; filters use per-field equality indexes, so their order doesn't affect filter performance.

**Bundle projection (D4, made concrete):** the projection reads *only* OKF — `fileTerms` ← document node `terms` (filename + title), `headingTerms` ← ancestor heading `terms` joined, `sectionTerms` ← section node `terms`, `paragraphTerms` ← paragraph `terms`, `text` ← paragraph `text`, `crumbs` ← the ancestor labels joined. No corpus re-parse; the graph carries everything the bundle needs. **The OKF tree (§4) and the internal index tree are the same hierarchy in two forms** — one serialized for humans, one compiled for search.

Each layer is a one-edit-away list of normalized words → typo forgiveness at every level of the internal tree.

---

## 8. Search flow

1. `normalizeQuery(q)` — same pipeline (stop-word removal → stem → synonym).
2. **Per-layer `bestMatch`** — **all four layer fields are queried**: one `bestMatch` call per layer field via the verified `fields` option (`bestMatch(input, { fields: ["headingTerms"], limit })`), merged with layer weights: heading 1.6 · section 1.3 · file 1.15 · paragraph 1.0 (initial weights; tuned in Phase F eval). Filter `conditions` (e.g. `path EQUAL`, custom front-matter fields) compose with `fields` in the same call — verified against the kiara-ts `KeywordSearchOptions` signature. Four sub-millisecond calls on an in-memory store — cheap, and each result is *explainable* at the layer level ("matched in: headings").
3. Merge, dedupe by row id, and re-rank with an **explicit scoring function** — kiara's `bestMatch` returns unranked, row-id-ordered intersections (verified: `KeywordSearchResult` carries no per-row score), so ranking is ours: `score = layerWeight × matchedTermDepth`, where each per-layer call fetches a generous limit (4× requested, matching v0.1) before merging; ties break by shallower layer, then earlier document order. Attach `breadcrumb: string[]` from the row's `crumbs` field — display lineage stored per row (e.g. `["Payments Guide", "Payment Terms", "Net Terms"]`).
4. **Embed re-rank (kept from v0.1):** the default hashing embedder re-ranks the merged candidates by cosine similarity of **original** text (query side: original query words) — a final lexical-semantic signal that complements, never gates, the normalized keyword stage.
5. Snippet from the **original** paragraph text (§5.2 limitation applies to highlight marks only).
6. Result shape (extends v0.1): `{ url, title, breadcrumb, snippet, score, matchedKeywords, correctedKeywords }`.

---

## 9. CLI & API surface

```bash
kiara-index <dir> [-o search-index.json] [--okf knowledge-graph.okf.json]
                 [--base-url /docs/] [--stopwords file] [--synonyms file]
                 [--graph-depth paragraph|section|heading]
                 [--no-normalize] [--field name:type]…
```

- `-o` default unchanged (`search-index.json`); when `--okf` is given the bundle is **derived from the written graph** (D4). Option files (`--stopwords`, `--synonyms`) are validated up front — a malformed file is a hard CLI error with a line number, never silent degradation.
- JS API additions: `buildGraph(docs, opts)`, `readOkf(json)`, `validateOkf(graph)`, `normalizeText()`, `normalizeQuery()`; `createSiteSearch()` gains `{ normalize?: boolean }`.
- `<kiara-search>`: unchanged contract + `breadcrumb` line in results; **vanilla custom element — no framework, no React** (the kiara-ts API is the only dependency); **one build always includes the pipeline** (~3–5 KB gz — small enough that conditional loading isn't worth a second artifact and an extra network request).

---

## 10. Implementation phases

| Phase | Deliverable | Acceptance criteria |
|---|---|---|
| **A — Pipeline core** | `stopwords.ts`, `synonyms.ts`, `normalize.ts` (stemmer adopted from kiara-ts) + tests | Golden pairs pass (`exceptions`→`error`, `payments`→`payment`); **measure the cheap alternative first** — v0.1 + kiara's built-in `stemmedIndex: true` — so the pipeline's marginal value is quantified before building; pure & deterministic; ≤5 KB gz added to browser bundle (vite build-size diff with/without pipeline imports) |
| **B — Graph + OKF** | `graph/{model,okf}.ts`: builder, serializer, `validateOkf` + tests | Schema-validation suite green; JSON round-trip identity; byte-stable output (mod timestamp) |
| **C — Link extraction** | `graph/links.ts` + tests | Relative/anchor/external/missing-target cases covered; no phantom edges |
| **D — Indexer integration** | Hierarchy mining, layered index schema (internal tree = hierarchy), CLI flags, demo regen | All 19 existing tests + new suite green; CLI e2e on `demo/docs`; bundle-from-OKF ≡ direct build |
| **E — Search integration** | Query pipeline, per-layer merge + scoring, breadcrumb, element update | Typo + synonym E2E via Playwright; scoring/tie-break unit tests; bundle `version: 2` + mismatch error verified |
| **F — Eval + release** | Retrieval eval, README/CHANGELOG, 0.2.0 | Metric targets (§11) met; demo updated; docs cover pipeline + OKF; `npm publish --dry-run` clean (`files`: dist only); CI workflow (typecheck + test on push) — carried over from the repo's PLAN.md Phase 2 |

### Migration summary (v0.1 → v0.2)

| What | v0.1 | v0.2 |
|---|---|---|
| CLI | `kiara-index <dir> -o out.json` | unchanged; new `--okf`, `--stopwords*`, `--synonyms`, `--graph-depth`, `--no-normalize` |
| Bundle rows | raw text | normalized terms (opt-out: `--no-normalize`); `meta.pipeline` marker added |
| `<kiara-search>` | results + `<mark>` | unchanged contract + breadcrumb line |
| JS API | `indexDocuments`, `createSiteSearch` | unchanged signatures + new graph/OKF/normalize exports |

---

## 11. Test & evaluation plan

**Unit/golden:** pipeline golden pairs; thesaurus convergence; OKF round-trip & validation; link-resolution matrix (incl. reference-style, `.html`→`.md`, directory→`index.md`, self-links); scoring/tie-break rules; file-terms tokenization.

**Eval protocol (ground truth made explicit):** a 200-doc **synthetic corpus is generated from known doc↔query pairs**, so relevance judgments are free — a query "hits" when its expected document appears in the top 5; the 30 demo-corpus seed queries per class are hand-labeled once and checked into `test/eval/`. Latency is measured **in-process around `search()`** (p50/p95), not through a browser.

**E2E:** Playwright — type `paymnt terms` → Payments Guide with breadcrumb; type `exception handling` → surfaces error-handling docs (a synonym win v0.1 cannot produce). The demo corpus must contain a doc that says "error" but **never** "exception", so the synonym test actually discriminates.

**Retrieval-quality eval** (extends the kiara-rag eval harness pattern; 30 seed queries per class on the demo corpus + a 200-doc synthetic corpus). **Step 0 of Phase F re-runs the v0.1 bundle to measure baselines** — the table below is the contract, not an assumption:

| Metric | v0.1 baseline | v0.2 target |
|---|---|---|
| Synonym-query hit-rate@5 | measured in Phase F step 0 (expected ≈ 0 %) | **≥ 70 %** |
| Typo-query hit-rate@5 | measured in Phase F step 0 | **≥ 90 %** (no regression) |
| Plain-query recall@5 | baseline | within **±2 pp** |
| p95 query latency (1 000 paragraphs, client) | sub-ms | **< 10 ms** |
| Artifact size | 1.0× | **≤ 1.25×** |

---

## 12. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Over-stemming merges distinct terms → false positives | Single shared stemmer (`stemEnglishToken`) on both sides eliminates vocabulary asymmetry; eval watches plain-query recall (±2 pp guard); original text kept for snippets |
| Stale cached `<kiara-search>` served against a re-indexed v2 bundle | Bundle `version: 2` + explicit reader-side mismatch error; one element build always ships the pipeline (no conditional tree-shaking overclaim) |
| Seed thesaurus coverage is thin | Extensible by design; README states scope honestly ("curated seed, bring your own") |
| Normalized highlight mismatch | Documented approximation (§5.2); snippet text is always original |
| One-edit fuzziness on numeric tokens ("30" ≈ "300") | Accepted and documented — acceptable for docs search; numbers are rare query terms; revisited if eval shows harm |
| Artifact growth from paragraph-level nodes | Term dedupe; `--graph-depth` cap; size budget ≤ 1.25× |
| Kiara API drift | API re-verified against kiara-ts d.ts at design time (done — §7/§8 use verified signatures) |
| Behavior change surprises users | `--no-normalize` escape hatch + CHANGELOG + bundle `meta.pipeline` handshake |

---

## 13. Out of scope (v0.2)

Semantic embeddings (compose with **kiara-rag** instead — instant static UX here, semantics there); auto `related_to` edges via term-overlap Jaccard (stretch goal, Phase 4 candidate — cheap and lexical, but defer); tag-array filters (blocked on verifying `CONTAINS_EITHER` semantics); worker mode.

---

## 14. Design→review iteration log

| # | Review | Findings → changes |
|---|---|---|
| 1 | Self-review (rubric: API correctness, symmetry, spec completeness, testability, scope, risks) | 6 findings → attrs typed incl. arrays; per-heading anchor uniqueness; canonical synonyms restricted to single words; `meta` marked additive on `SiteSearchBundle`; all four layers explicitly queried; bundle-size measurement method; CLI option-file validation |
| 2 | Self-review (deeper pass: graph edge cases, pipeline boundaries, eval design) | 6 findings → variable-depth hierarchy (no-heading files, empty files); number/non-Latin token behavior; numeric one-edit fuzziness added to risks; baselines measured in Phase F step 0; synonym E2E requires a discriminative demo doc |
| 3 | Self-review (product/release lens: versioning, migration, publish readiness) | 4 findings → OKF semver policy + standalone `readOkf`/`validateOkf` exports; v0.1→v0.2 migration table; `npm publish --dry-run` + CI wired into Phase F |
| 4 | **Independent reviewer** (general-purpose agent; verified against kiara-ts 1.2.2 d.ts + existing `src/`) — 10 findings | 3 HIGH → **ranking**: kiara returns unranked intersections → explicit scoring function, 4× per-layer fetch, tie-break rules; **dropped v0.1 machinery**: `text` field restored with `{ ignoreIndex: true }`, embed re-rank kept as final stage; **stemmer**: adopt kiara-ts's exported `stemEnglishToken` (kills vocabulary asymmetry, stays zero-dep), `stemmedIndex` unset; 1 HIGH symmetry → bundle `meta` embeds the *effective* stop/synonym lists; 1 HIGH contradiction → heading/section nodes carry `terms`, projection rules defined, D4 holds without re-parsing; 5 MEDIUM → new recursive heading parser (replaces `markdownToSections`), H1=title, front-matter coercion; synthetic-corpus ground truth + in-process latency; bundle `version: 2` + single element build; full link-resolution matrix; pipeline edge-case rules (post-stem stop check, number exclusion, dedup fallback, fileTerms tokenization) |
| 5 | Self-review (final consistency pass — cross-checking every claim against earlier iterations) | 4 stale spots fixed → §1 table still cited `markdownToSessions`/`stemmer.ts`; pseudocode still named the custom stemmer; duplicated log row removed; status header finalized |
| 6 | **User feedback revision 1** (CLI simplicity · lexicon provenance · hierarchy ordering) | CLI stays simple: defaults always on; only `--stopwords file` / `--synonyms file` **replace** defaults (D7 added; `--stopwords-extra` dropped from §5.1/§9); new §5.4 — defaults grounded in open-source lexicon projects (Snowball BSD, stopwords-iso MIT, WordNet 3.1, Moby Thesaurus II public domain) + `scripts/build-lexicons.mjs` converter (Phase A); §4 hierarchy ordered root → document(filename) → heading → section → paragraph (terminal), every node's value = a list of term strings |
| 7 | **User feedback revision 2** ("§7 is again unclear — the hierarchy was for the Kiara index schema") | §7 reframed: the hierarchy is the **index schema itself**, not just the OKF graph — first attempt restructured the index as one row per tree node with a `type` enum + single `terms` field (superseded by row 8) |
| 8 | **User feedback revision 3** ("kiara internally stores rows in a tree — I meant the internal structure") | Internals verified from kiara-ts source (`store/execution-index.js`, `store/types.d.ts`, `query/keyword-search.js`): `Store.prepare()` builds an ExecutionIndex **tree**, walking schema fields **in declaration order** (one node per field value, `rowIds` postings at every node); `KeywordSearch` builds a per-field `DictionaryTrie` for one-edit-away candidates → row 7's node-row design **superseded**: the internal tree becomes hierarchy-shaped by declaring the layer fields **in hierarchy order** (`fileTerms → headingTerms → sectionTerms → paragraphTerms`) with one row per paragraph (the leaf); `crumbs` display field added; §8 per-layer search restored to the `fields` option |

---

## 15. Conclusion

After five design→review iterations (three self-reviews with different lenses, one independent agent review verified against the kiara-ts 1.2.2 d.ts and the existing source, one final consistency pass) and three user-feedback revisions (§14 rows 6–8), the design holds — and is materially stronger than v1:

- **The vision is implementable as specified.** Docs → OKF knowledge graph → symmetric normalization pipeline → per-layer one-edit-away keyword search requires no new dependencies and no semantic NLP — exactly the honest positioning Kiara needs.
- **The index schema now mirrors kiara's internals** — the hierarchy is realized by declaring the layer fields in order, so kiara's internal ExecutionIndex tree branches file → heading → section → paragraph (verified against the library source).
- **The independent review earned its keep:** it caught three structural flaws self-review missed (kiara returns *unranked* intersections, so ranking had to be designed; v0.1's `text` field and embed re-ranker were silently dropped; a custom stemmer would have fractured vocabulary symmetry with kiara-ts — solved by adopting the library's own exported `stemEnglishToken`).
- **The pipeline's differentiator is synonym canonicalization** — kiara's built-in `stemmedIndex` cannot do it, and Phase A now *measures* that cheaper alternative first so the marginal value is proven, not assumed.
- **Residual risks are known and bounded:** thin thesaurus coverage (extensible by design), approximate highlight matching (documented), bundle growth (≤1.25× budget), numeric one-edit fuzziness (documented).

**Verdict: the product has a fair, sellable advantage** — "point a CLI at your docs, get a knowledge graph and typo- and synonym-forgiving search with zero backend" is a genuine out-of-the-box story that v0.1 could not tell. Ready to implement Phase A on approval.