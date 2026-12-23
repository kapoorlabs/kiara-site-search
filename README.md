# @kapoorlabs/kiara-site-search

**Point a CLI at your docs — get a knowledge graph and typo- and
synonym-forgiving search, with no backend.**

Index your Markdown or HTML once: the CLI builds an **OKF knowledge graph**
(open, human-readable JSON — node terms are stored as plain raw tokens),
projects it through an English normalization pipeline (stop-word removal →
stemming → synonym canonicalization) onto the search index, and ships a
static JSON bundle. Visitors get typo-tolerant, synonym-aware,
hierarchy-aware search with structured filters — all executed in their
browser. No search server, no API keys, no tracking, no network calls at
query time.

```
npm i @kapoorlabs/kiara-site-search
```

## Quick start

**1. Index your docs** (build step):

```bash
npx kiara-index ./docs -o search-index.json \
  --okf knowledge-graph.okf.json \
  --base-url /docs/ \
  --field version:text
```

The CLI writes the search bundle **and** `knowledge-graph.okf.json` — an
[OKF](#the-okf-knowledge-graph) graph of your docs (root → documents →
headings → sections → paragraphs, plus `links_to` edges between documents
that reference each other). The bundle is derived from the graph, so the two
never disagree.

**2. Drop the web component into any page** (no framework needed):

```html
<script type="module">
  import "kiara-site-search/element";
</script>

<kiara-search src="/search-index.json" placeholder="Search the docs…">
</kiara-search>
```

That's it. The component fetches the bundle, builds the Kiara index in the
visitor's browser, and renders debounced, keyboard-navigable results with
query highlighting and **breadcrumb lineage** (document › heading › section).
Style it with CSS custom properties (`--kss-border`, `--kss-focus`,
`--kss-hover`, …).

## The normalization pipeline

Indexing and querying run the **same** pipeline, so both vocabularies meet.
The pipeline applies when the OKF graph is **projected onto the search
index** — the OKF file itself keeps raw, human-readable tokens:

1. **Stop-word removal** — the Snowball English stop list ships built-in; a
   user who passes no flags gets the full pipeline. `--stopwords file`
   *replaces* the default.
2. **Stemming** — the same stemmer Kiara uses internally, so index and query
   stems always agree.
3. **Synonym canonicalization** — a curated WordNet-derived thesaurus maps
   related words to one canonical term: *error*, *exception* and *failure*
   all index as `error`, so a query for "exception handling" finds docs that
   only ever say "error". `--synonyms file` *replaces* the default.

A query goes through the same pipeline before matching, and terms the
pipeline cannot land inside the index vocabulary get a one-edit, pipeline-mapped
correction — so typos of canonicalized or heavily stemmed words (*"seutp"* →
*setup* → `instal`, *"configuraton"* → `configur`) still resolve. Every
hierarchy layer is a one-edit-away list of words, giving typo forgiveness at
file, heading, section and paragraph level.

`--no-normalize` opts out entirely (raw-token indexing, v0.1 behavior).

## The OKF knowledge graph

OKF ("Open Knowledge Format") is a small, plain-JSON graph spec — nodes
(`root`, `document`, `heading`, `section`, `paragraph`) and edges
(`contains`, `links_to`). It is readable and reusable without this library:

```ts
import { readOkf, validateOkf } from "kiara-site-search";

const graph = readOkf(json);        // fails loudly on unsupported versions
const problems = validateOkf(graph); // schema rules: tree, unique ids, …
```

The search bundle is a **projection** of the graph (each paragraph row
carries its file/heading/section/paragraph term layers), so the hierarchy you
see in OKF is literally the index tree Kiara searches.

## Programmatic API

```ts
import { createSiteSearch } from "kiara-site-search";

const search = createSiteSearch(bundle);        // bundle = fetched JSON
const { results, correctedKeywords, latencyMs } =
  await search.search("paymnt terms", {         // typo corrected → "payment"
    filters: { category: "billing" },           // structured EQUAL filters
    limit: 8,
  });
```

Every result carries `title`, `url`, `breadcrumb` (e.g.
`["Payments Guide", "Refunds"]`), `path`, `text` and a `score`. Invalid
filters come back as `result.error` (a Kiara validation error) instead of
throwing — safe to call from UI code.

Graph and pipeline APIs are exported too: `buildGraph(docs, opts)`,
`bundleFromOkf(graph, opts)`, `normalizeText()`, `normalizeQuery()`.

## MCP server (`kiara-mcp`)

`kiara-mcp` is a local [Model Context Protocol](https://modelcontextprotocol.io)
server that lets any MCP client — Claude Desktop, an orchestrator agent, your
own tooling — search a Kiara knowledge graph. Point it at a docs directory (an
OKF graph is generated at startup) or an existing `*.okf.json`:

```bash
kiara-mcp ./docs                       # docs mode: generates knowledge-graph.okf.json
kiara-mcp knowledge-graph.okf.json     # OKF mode: reuse an existing graph
```

It exposes three tools over stdio:

| Tool | Input | Returns |
| --- | --- | --- |
| `search` | `{ query, limit? }` | Top files: `filename`, `paragraphMatch` (matched paragraphs, best first) and `fileContent` — the whole file, so the agent can follow links to other docs or sections without re-reading anything |
| `list_documents` | `{}` | Every indexed document with path, title and paragraph texts |
| `get_document` | `{ path }` | Full text of one document |

Indexing applies the same normalization pipeline as the web component (OKF
stays human-readable — the pipeline runs when the graph is projected onto the
index); `--no-normalize` indexes raw tokens instead. The full flag set
(`--stopwords`, `--synonyms`, `--graph-depth`, `--base-url`, `--field`,
`--okf-out`, `--max-file-chars`) mirrors `kiara-index` — run `kiara-mcp --help`.

Wire it into an MCP client config, e.g. Claude Desktop:

```json
{
  "mcpServers": {
    "kiara": {
      "command": "npx",
      "args": ["-y", "-p", "@kapoorlabs/kiara-site-search", "kiara-mcp", "/path/to/docs"]
    }
  }
}
```

The server API is importable too (`import { createKiaraMcpServer } from
"kiara-site-search/mcp"`) for embedding into custom MCP hosts.

## How it works

1. **Index time** (Node): docs are parsed into a knowledge graph (recursive
   heading tree, front matter as node attributes, relative links as
   `links_to` edges) whose nodes store **raw tokens**; projecting the graph
   onto the bundle runs every node's terms through the normalization
   pipeline.
2. **Query time** (browser): the query is normalized through the same
   pipeline, then Kiara's keyword engine runs a typo-tolerant, one-edit-away
   match per hierarchy layer, merged with layer weights; structured filter
   conditions AND into every layer — the *filter-first* pattern.
3. **Re-rank**: a tiny built-in hashing embedder re-orders the keyword stage's
   candidates by cosine similarity, so paraphrase-y queries still surface the
   right section — on-device, in microseconds, with zero external calls.

Swap in any custom embedder via `createSiteSearch(bundle, { embed })`, or pass
`{ embed: null }` for pure keyword ordering.

## Measured characteristics (v0.2 eval, 200-doc corpus + 1000-paragraph latency set)

| Metric | Result |
|---|---|
| Synonym-query hit-rate@5 | target ≥ 70% — **met** (v0.1: ~0%) |
| Typo-query hit-rate@5 | target ≥ 90% — **met** on both corpora |
| Plain-query recall@5 | within ±2 pp of the v0.1 baseline |
| p95 query latency (1000 paragraphs) | < 10 ms (measured well under) |
| Bundle size vs v0.1 | ~3.1× JSON (0.42 KB/paragraph) — see note |

The size target in the original plan (≤ 1.25×) assumed the layered term
fields would dedupe away; that was ruled out after verifying Kiara's
match-combination semantics, so the v2 bundle honestly carries v1 plus a
layered term index — the bytes that buy typo and synonym forgiveness. JSON
term repetition compresses well over the wire, and `--graph-depth
section|heading` caps detail for large corpora.

**Honest positioning:** this is *lexical* search — the synonym layer is a
curated seed thesaurus (extensible via `--synonyms`), not embeddings. For
true semantic recall, compose with [kiara-rag](https://github.com/kapoorlabs/kiara-rag).

## Migrating from v0.1

| What | v0.1 | v0.2 |
|---|---|---|
| CLI | `kiara-index <dir> -o out.json` | unchanged; new `--okf`, `--stopwords`, `--synonyms`, `--graph-depth`, `--no-normalize` |
| Bundle rows | raw text terms | pipeline-normalized terms (+ `meta` marker; opt out with `--no-normalize`); the OKF graph keeps raw terms (spec v1.1) |
| `<kiara-search>` | results + `<mark>` | unchanged contract + `breadcrumb` line |
| JS API | `indexDocuments`, `createSiteSearch` | unchanged signatures + `buildGraph`, `readOkf`, `validateOkf`, `normalizeText`, `normalizeQuery` |

A v0.1 element served a v2 bundle fails loudly with a version-mismatch error
rather than silently mis-searching — refresh the element.

## When to use it (and when not to)

**Great fit:** docs sites, handbooks, blogs, agent tool catalogs — anywhere
you ship static files, want private-by-construction search, and care about
exact, typo-tolerant, filterable matches more than deep semantic recall.

**Not a fit:** large corpora needing true semantic search (use a hosted
embedding service or kiara-rag), or server-rendered apps that already run a
database.

## Development

```bash
npm install
npm test          # vitest (unit + eval harness)
npm run typecheck
npm run build     # tsc -> dist/
npm run demo      # build + index demo/docs + vite build + serve on :4173
```

See [PLAN.md](./PLAN.md) for the roadmap,
[PIPELINE-PLAN.md](./PIPELINE-PLAN.md) for the v0.2 knowledge-graph design,
and [EVALUATION.md](./EVALUATION.md) in the sibling
[kiara-rag](https://github.com/kapoorlabs/kiara-rag) repo for the measured
retrieval-quality methodology this toolkit inherits.

## License

MIT — see [LICENSE](./LICENSE). The bundled stop list is the Snowball
English stop list (BSD); the seed thesaurus is distilled from WordNet 3.1
(WordNet license, attribution preserved here).