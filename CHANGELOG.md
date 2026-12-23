# Changelog

## 0.2.0 — Knowledge-graph pipeline

### Added
- **OKF knowledge graph**: `kiara-index` now emits `knowledge-graph.okf.json`
  (`--okf`) — an Open Knowledge Format JSON graph (root → documents →
  headings → sections → paragraphs, plus `links_to` edges between documents
  that reference each other). `readOkf()` / `validateOkf()` are exported
  standalone so third-party tools can consume and validate OKF without any
  search code. The search bundle is a projection of the graph.
- **Normalization pipeline** (on by default): Snowball English stop-word
  removal → kiara's own stemmer → synonym canonicalization via a curated
  WordNet-derived thesaurus. Indexing and querying share one implementation,
  and the bundle `meta` embeds the effective lists so the browser normalizes
  queries exactly as the index was built.
- **Query-side typo correction** for normalized indexes: query terms the
  pipeline cannot land inside the index vocabulary get a one-edit,
  pipeline-mapped correction — typos of canonicalized (*"seutp"* → `instal`)
  or heavily stemmed (*"configuraton"* → `configur`) words now resolve.
- **Hierarchy-aware ranking**: one Kiara row per paragraph, layered
  file/heading/section/paragraph term fields (the internal index tree mirrors
  the document tree), per-layer one-edit-away matching merged with layer
  weights, and a `breadcrumb` lineage on every result.
- CLI flags: `--okf`, `--stopwords <file>`, `--synonyms <file>`,
  `--graph-depth paragraph|section|heading`.
- JS API: `buildGraph()`, `bundleFromOkf()`, `readOkf()`, `validateOkf()`,
  `normalizeText()`, `normalizeQuery()`.
- Retrieval-quality eval harness (demo + 200-doc synthetic corpora,
  hand-labeled query sets, p95 latency over 1000 paragraphs, artifact-size
  measurement).

### Changed
- Bundle `version` bumped to 2 with an additive `meta` block; rows carry
  pipeline-normalized terms. A stale v0.1 reader fails loudly with a
  version-mismatch error instead of silently mis-searching.
- `<kiara-search>` results now include a breadcrumb line; the component
  contract is otherwise unchanged.
- Bundle size vs v0.1 is ~3.1× JSON on the eval corpus (0.42 KB/paragraph) —
  the layered term index that buys typo and synonym forgiveness. The original
  ≤1.25× plan target was miscalibrated; `--graph-depth section|heading` caps
  detail for large corpora.

### Migration
- `--no-normalize` restores v0.1 raw-token indexing. CLI flags and JS API
  signatures from v0.1 keep working.

## 0.1.0 — Initial release

Filter-first, private, in-process search for static sites: Markdown/HTML
indexing, static JSON bundle, typo-tolerant keyword search, structured
filters, on-device embedding re-rank, and a dependency-free
`<kiara-search>` web component.