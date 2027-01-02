# Changelog

## Unreleased

### Added
- `get_document` accepts `startLine` and `endLine`.
- `list_documents` accepts `folder`, `content`, `limit` and `offset`.

### Changed
- `list_documents` returns 100 documents without paragraphs by default. Pass
  `content: "paragraphs"` for the text and `nextOffset` as `offset` for more.
- Heading anchors keep non-English letters, use explicit ids (`{#id}` or an HTML
  `id`), and number duplicates from `-1`. Rebuild website indexes to get them.

### Fixed
- `kiara-mcp` finds text under `###` and deeper headings.
- Code blocks and HTML text outside `<p>` and `<li>` are searchable.
- `--base-url` works with full URLs and with `/`.
- `get_document` returns the full indexed text of a file deleted after indexing.

## 1.1.0

### Added
- `--version` / `-v` for `kiara-index`, `kiara-mcp` and `kiara-viz`.
- Repeatable `--exclude <path>` for files and folders under the docs directory
  in `kiara-index`, `kiara-mcp` and `kiara-viz`.

### Fixed
- `kiara-mcp` now reports the package version to MCP clients during the
  initialize handshake (it reported `0.7.0`).
- CLI warnings identify exclusions that do not exist or have no effect on an
  OKF bundle.

## 1.0.1 — MCP Registry listing

### Added
- `kiara-site-search` bin (same as `kiara-mcp`), so
  `npx -y @kapoorlabs/kiara-site-search /path/to/docs` starts the MCP server.
- `mcpName` and a `server.json` for the official MCP Registry
  (`io.github.kapoorlabs/kiara-site-search`).
- npm keywords and an updated package description.

### Fixed
- `.mdx` files (Docusaurus, Nextra, Astro) are now indexed. Their URLs drop the
  extension, and extensionless links like `./guides/install` resolve to
  `guides/install.mdx`.

## 1.0.0 — A docs search server for AI agents

### Added
- **`kiara-mcp` ranks files and returns the paragraphs that answer**, with
  line numbers, instead of whole files. It uses a section-level index with
  paragraph passages and a BM25F ranker over Kiara's candidates, plus an
  exact-wording channel so synonym folding can't bury the right file.
- **Optional semantic re-rank** for question-like queries: local
  `bge-small-en-v1.5` embeddings (optional `@huggingface/transformers`
  dependency), cached on disk and built in the background. Flags:
  `--no-semantic`, `--semantic-cache <dir>`, `--wait-semantic`.
- **Benchmarks** (`npm run bench`): grep, ripgrep, BM25 and Kiara on the
  Kubernetes docs (1,792 files, 50 questions), plus public BEIR SciFact
  (nDCG@10 0.74). See [bench/README.md](./bench/README.md).
- **`kiara-viz` filters**: focus on a file's neighbourhood, folder toggles,
  linked-only, minimum links, front-matter fields, last-changed dates and
  broken links. It also adds a full-width reader and a spacing slider.
- Hugo-style site-absolute links resolve in the link graph.
- A live demo site (GitHub Pages) comparing grep and Kiara on the Kubernetes docs.

### Changed
- Ranker postings are CSR typed arrays: same rankings, about half the
  memory on large corpora (Kubernetes docs: 760 → 332 MB RSS).
- The CLI exits by draining the event loop rather than `process.exit()`.

## 0.7.0 — Search and read your docs map

### Added
- **Full-text search in `kiara-viz`.** Press `/` or Ctrl/⌘+K. It is typo
  tolerant (`refnd` → *refund*), returns section-level results with
  highlighted snippets, and supports keyboard navigation (↑/↓/Enter).
- **The map shows only what matches.** While searching, the graph shrinks to
  the matching files plus a few of their closest neighbours as faded context.
- **An Obsidian-style layout.** A resizable, collapsible sidebar (Ctrl+\)
  with Search, Files (grouped by folder) and Links tabs replaces the link
  chips in the header.
- **A reader designed for long reading.** It has a warm paper theme with a
  dark toggle (remembered), embedded OFL fonts (Literata, Young Serif) and a
  comfortable measure. Code gets syntax highlighting, and you get callouts
  (`> [!note]`, `> [!tip]`, `> [!warning]` …) and task lists, plus a page
  outline and labelled links to and from the page in the sidebar.
- Closing the reader returns to the map focused on the file you just read.
- Library: the `search` option on `buildVizData` (default `true`) embeds the
  full-text index; pass `false` for title-only search.

### Changed
- Smoother, eased zoom; more fluid dragging; better-spaced nodes and
  readable labels (60 fps on 300 files).
- Pages are larger (about 330 KB without images) because the fonts and
  search index are embedded. The page still works fully offline.

## 0.6.0 — Images and diagrams in the docs map

### Added
- **`kiara-viz` renders images and Mermaid diagrams** in the file reader.
  - Local images (relative, or `/`-rooted at the docs folder) are embedded as
    data URIs, so the HTML stays self-contained and offline wherever you move
    it. Remote images are left as links; images over 5 MB keep their path.
  - ` ```mermaid ` blocks (and `class="mermaid"` elements in HTML files)
    render as SVG diagrams in the current light/dark theme. Diagrams that
    fail to parse show their source with the error.
  - The Mermaid runtime is embedded only when a file contains a diagram, so
    pages without diagrams stay small.
- Library API: `fileImageLoader(root)`, the `loadImage` option on
  `buildVizData`, and `renderVizPage(data, { mermaidScript })`.

## 0.5.0 — See how your docs connect

### Added
- **`kiara-viz <docs-or-okf-dir>`** writes an interactive map of your docs as
  one self-contained, offline HTML file (default `docs-graph.html`; `-o` and
  `--title` options).
  - Every file is a node, coloured by folder and sized by how connected it is.
  - Every link is an arrow labelled with its link text, or with the OKF
    relationship (`source`, `superseded by`, `resource`, …).
  - Hover a file to highlight its neighbours; find, drag, zoom and fit to
    screen.
  - Click a file to read it rendered (Markdown or HTML) over the graph, with
    "Links to" / "Linked from" chips. ✕, Esc or the browser's Back button
    return to the graph; links inside the file open in place; `#doc=<path>`
    deep links open a file directly.
  - Follows light/dark mode and reduced-motion preferences, with full
    keyboard support.
- Library API: `buildVizData`, `renderGraphHtml` and `renderVizPage`.

## 0.4.0 — Real Open Knowledge Format

Kiara's "OKF" was a home-grown JSON graph that happened to share a name with
the open [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format)
spec. 0.4.0 adopts the real thing: **OKF v0.3 bundles**, folders of Markdown
concepts with YAML front matter.

### Added
- **Read any OKF bundle**: `kiara-index <bundle>` and `kiara-mcp <bundle>`
  auto-detect OKF bundles (root `index.md` with `okf_version`, or every
  Markdown file typed) and index every concept. Path-valued front matter
  (`resource`, `superseded_by`, `computation`, `executor.resource`,
  `attester.resource`, `sources[].resource`) becomes graph links, and
  `/`-rooted links resolve from the bundle root. Verified against all four
  sample bundles in the OKF repo.
- **Write OKF bundles**: `kiara-index ./docs --okf [dir]` (default
  `knowledge`) and `kiara-mcp ./docs --okf-out <dir>` turn raw docs into a
  spec-valid bundle:
  - front matter is added to, never rewritten (`type`, `title`,
    `description`, `x-kiara-source`);
  - HTML is converted to Markdown;
  - links are rewritten;
  - reserved `index.md` / `log.md` sources become `overview.md` /
    `changelog.md`;
  - per-folder `index.md` listings are generated;
  - the root `index.md` front matter is preserved across regenerations;
  - folders Kiara didn't generate are never overwritten.

  New `--title` flag. The output validates with, and renders in, the official
  OKF reference viewer.
- MCP `search` hits and `list_documents` entries now include each document's
  `type`, `title` and `description`.
- JS API: `readOkfBundle`, `writeOkfBundle`, `planOkfBundle`,
  `detectOkfBundle`, `loadKnowledgeSource`, `parseFrontMatterBlock`,
  `withFrontMatter`, `htmlDocumentToMarkdown`, `rewriteMarkdownLinks`.

### Changed (breaking)
- The `*.okf.json` graph format is **removed**. Passing one prints a
  migration hint; point the tools at your docs or an OKF bundle instead.
- `--okf` takes a **directory** and is opt-in. `kiara-mcp` no longer writes a
  graph file at startup.
- The in-memory graph is internal: `readOkf` / `validateOkf` /
  `bundleFromOkf` / `serializeOkf` became `validateGraph` / `bundleFromGraph`.
  The OKF layer above is the interchange format.
- Front matter is parsed as real YAML 1.2 (lists, nested maps, quoted
  strings), falling back to a lenient reader with a warning.

### Fixed
- Links inside fenced code blocks are no longer treated as graph edges.
- Links that climb above the docs root are ignored instead of mis-resolving.

### Changed (docs)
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