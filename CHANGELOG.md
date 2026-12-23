# Changelog

## Unreleased

### Changed
- **README redesigned**: developer-first docs with copy-paste quick start,
  pipeline / OKF-graph / MCP / query-flow diagrams, a comparison table and a
  sharpened value pitch.

### Fixed
- **`kiara-mcp` `--max-file-chars`** now bounds the `fileContent` returned to
  the LLM (search results and `get_document`), not just what gets indexed.
- **`list_documents`** no longer drops leaf-section text when the graph was
  built with `--graph-depth section`.
- **Search tool file coverage**: when a saturated row pool fills with one
  huge file's paragraphs, the server widens the pool once (4×) so the
  requested number of files is actually returned; `--row-pool` tunes the base.
- `kiara-index` prints clean `kiara-index: <message>` errors instead of stack
  traces; `kiara-mcp` gained `--row-pool <n>`.

## 0.3.0 — MCP server + pure OKF graphs

### Added
- **`kiara-mcp` local MCP server**: serve Kiara search over stdio to any MCP
  client (Claude Desktop, orchestrator agents, custom hosts). Point it at a
  docs directory (the OKF graph is generated at startup) or an existing
  `*.okf.json`, then call `search` (top files with matched paragraphs plus
  whole-file content), `list_documents` and `get_document`. The CLI accepts
  the same lexicon/graph flags as `kiara-index`; the server API is importable
  from `kiara-site-search/mcp`.

### Changed
- **OKF purity**: OKF graphs (`knowledge-graph.okf.json`) now hold **raw
  human-readable tokens** — no stop-word removal, stemming or synonym
  canonicalization. The normalization pipeline moved from graph generation
  into OKF→index projection (`bundleFromOkf`), driven by the pipeline `meta`
  (built-in defaults or your `--stopwords`/`--synonyms` files). OKF version
  bumped to **1.1**; graphs produced by 0.2.x generators are rejected with a
  re-index hint.

### Fixed
- `--no-normalize` on the CLI produced graphs whose terms were silently
  normalized; raw mode is now a first-class pipeline mode end to end.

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