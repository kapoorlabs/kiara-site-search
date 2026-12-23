<div align="center">

# 🧭 kiara-site-search

**Point a CLI at your docs. Get a knowledge graph and search that forgives
typos, understands synonyms, and runs entirely in your visitor's browser.**

`npx kiara-index ./docs` — that's the whole setup.

[![npm version](https://img.shields.io/npm/v/@kapoorlabs/kiara-site-search.svg)](https://www.npmjs.com/package/@kapoorlabs/kiara-site-search)
[![CI](https://github.com/kapoorlabs/kiara-site-search/actions/workflows/ci.yml/badge.svg)](https://github.com/kapoorlabs/kiara-site-search/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./PLAN.md)

**No server · No API keys · No tracking · No network calls at query time**

</div>

---

## Why you want this

| Without kiara | With kiara |
| --- | --- |
| Spin up a search service, manage an index, pay for hosting | **One CLI command** — ship a static JSON file next to your docs |
| Visitors' keystrokes hit someone's API | **Everything runs on-device** — private by construction |
| "Paymnt" finds nothing | **Typo forgiveness** — every hierarchy layer is a one-edit-away match |
| Docs say *error*, user searches *exception* | **Synonym canonicalization** — a built-in thesaurus makes them meet |
| Search returns a flat list of pages | **A real knowledge graph** — hierarchy + cross-doc links, searched layer by layer |
| Your knowledge is locked in a vendor's index | **[Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format) in and out** — plain Markdown folders, readable by humans and any OKF tool |

And for the AI era: the same knowledge graph plugs into any MCP client, so
**your coding agent can search your docs as a tool** — see
[Give your agent search](#-give-your-agent-search-mcp).

## The 60-second tour

```mermaid
flowchart LR
    docs["📝 Your docs<br/>Markdown · HTML"] -->|"npx kiara-index ./docs"| cli["🧠 kiara-index"]
    okfin["📂 OKF bundle<br/>(from any OKF tool)"] -->|"npx kiara-index ./knowledge"| cli
    cli --> bundle["📦 Search bundle<br/><code>search-index.json</code>"]
    cli -.->|"--okf (optional)"| okf["🗺️ OKF bundle<br/><code>knowledge/</code>"]
    bundle --> element["🔍 &lt;kiara-search&gt;<br/>drop into any page"]
    element --> browser["🚀 Visitor's browser<br/>typo-proof · synonym-aware<br/>hierarchy-aware"]
```

Three steps, no framework, no backend:

**1 · Index your docs** (build step):

```bash
npx kiara-index ./docs -o search-index.json \
  --base-url /docs/ \
  --field version:text
```

**2 · Drop the web component into any page:**

```html
<script type="module">
  import "kiara-site-search/element";
</script>

<kiara-search src="/search-index.json" placeholder="Search the docs…">
</kiara-search>
```

**3 · That's it.** The component fetches the bundle, builds the Kiara index
in the visitor's browser, and renders debounced, keyboard-navigable results
with query highlighting and **breadcrumb lineage**
(`Payments Guide › Refunds`). Style it with CSS custom properties
(`--kss-border`, `--kss-focus`, `--kss-hover`, …).

```bash
npm i @kapoorlabs/kiara-site-search
```

## The one diagram that explains the magic

Indexing and querying run the **same** normalization pipeline — so no matter
how a visitor phrases a query, both vocabularies speak the same language:

```mermaid
flowchart TB
    subgraph pipeline["🔁 One pipeline — both sides"]
        direction LR
        raw["raw text"] --> stop["🚫 stop-words<br/>removed"]
        stop --> stem["🌱 stemmed"]
        stem --> syn["🔀 synonyms<br/>canonicalized"]
    end
    docs["📚 your docs"] --> raw
    query["🔎 visitor's query"] --> raw
    syn --> meet["🧠 Kiara index<br/><em>identical vocabulary → they always meet</em>"]
```

That's why *"exception handling"* finds a doc that only ever says *error*,
and why *"seutp"* still resolves: terms the pipeline can't land in the index
vocabulary get a one-edit, pipeline-mapped correction (*"seutp"* → *setup* →
`instal`, *"configuraton"* → `configur`).

The pipeline runs **only when building the search index** — your docs, and
any OKF bundle written from them, stay exactly as humans wrote them.
`--stopwords <file>` and `--synonyms <file>` *replace* the built-in Snowball
list and WordNet-derived thesaurus; `--no-normalize` opts out entirely.

## 🗺️ The knowledge graph inside

The CLI doesn't flatten your docs into rows — it builds a graph, and that
graph's hierarchy **is** the Kiara index tree that gets searched:

```mermaid
graph TD
    root["root"] --> d1["document · payments.md"]
    root --> d2["document · getting-started.md"]
    d1 --> h1["heading · Payments Guide"]
    h1 --> s1["section · Refunds"]
    s1 --> p1["paragraph · We accept bank transfer…"]
    d1 -.->|"links_to · Setup help"| d2
```

Each paragraph row carries its file / heading / section / paragraph term
layers, so a query can match *"refunds"* in a heading and *"card"* in the
paragraph beneath it. Relative Markdown links become `links_to` edges, and
front matter becomes node attributes.

## 📂 Open Knowledge Format (OKF) — in and out

[**OKF v0.3**](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
is an open spec for knowledge as **a folder of Markdown files with YAML
front matter**: every file with a `type` is a *concept*, links between files
are the graph, and a root `index.md` carries the bundle metadata. No
database, no proprietary schema — `git diff` works on your knowledge.

Kiara speaks it both ways:

```mermaid
flowchart LR
    docs["📝 raw docs<br/>Markdown · HTML"] -->|"kiara-index ./docs --okf"| bundle
    other["🤖 any OKF producer<br/>(agents, connectors)"] --> bundle
    bundle["📂 OKF bundle<br/>knowledge/"] -->|"kiara-index ./knowledge"| search["🔍 browser search"]
    bundle -->|"kiara-mcp ./knowledge"| mcp["🤖 MCP search tool"]
    bundle -->|"official OKF viewer"| viz["🕸️ interactive graph"]
```

**Write** — turn any docs folder into a spec-valid bundle:

```bash
npx kiara-index ./docs --okf knowledge --title "Acme docs"
```

```text
knowledge/
├── index.md              ← okf_version: "0.3", title, listing
├── overview.md           ← was docs/index.md (index.md is reserved in OKF)
├── payments.md           ← front matter gains type, title, description
└── guide/
    ├── index.md          ← per-folder listing
    └── setup.md          ← links rewritten to bundle paths
```

Front matter is **only ever added to, never rewritten** (`type: Document`,
`title`, `description`, `x-kiara-source` when a file moved), HTML pages are
converted to Markdown, links are rewritten to the new paths, and nothing is
stemmed or normalized — it stays a human-readable bundle. Re-running
regenerates the folder but keeps the root `index.md` front matter you edited;
Kiara refuses to overwrite any folder it didn't generate.

**Read** — point either CLI at an OKF bundle and it's detected automatically:

```bash
npx kiara-index ./knowledge           # browser search over any OKF bundle
npx kiara-mcp ./knowledge             # MCP search over any OKF bundle
```

Every concept is indexed. MCP results surface each concept's `type`,
`title` and `description`, any front-matter key can become a filter
(`--field type:text`), and path fields such as `resource`,
`sources[].resource` and `executor.resource` become graph links. Tested against all four sample
bundles published in the OKF repo.

**Visualize** — use the official OKF viewer, which works on Kiara's output
unchanged:

```bash
git clone https://github.com/open-knowledge-format/open-knowledge-format
cd open-knowledge-format && pip install -e .
python -m reference_agent visualize --bundle /path/to/knowledge
```

From JS:

```ts
import { loadKnowledgeSource, readOkfBundle, writeOkfBundle } from "@kapoorlabs/kiara-site-search";

const source = await loadKnowledgeSource("./docs");   // docs dir or OKF bundle
await writeOkfBundle(source.documents, "knowledge", { title: "Acme docs" });
const bundle = await readOkfBundle("knowledge");      // { meta, concepts, warnings }
```

## 🤖 Give your agent search (MCP)

`kiara-mcp` is a local [Model Context Protocol](https://modelcontextprotocol.io)
server: any MCP client — Claude Desktop, an orchestrator agent, your own
tooling — can search your docs as a tool. Point it at a docs directory or an
OKF bundle:

```bash
kiara-mcp ./docs                       # raw Markdown / HTML docs
kiara-mcp ./knowledge                  # an OKF bundle (auto-detected)
kiara-mcp ./docs --okf-out knowledge   # also write the docs as an OKF bundle
```

```mermaid
sequenceDiagram
    participant A as 🤖 Agent (any MCP client)
    participant K as kiara-mcp
    A->>K: search { query: "how do refunds work?" }
    K-->>A: filename · paragraphMatch · fileContent
    A->>K: get_document { path: "payments.md" }
    K-->>A: full text — sibling-doc links included
```

The `search` tool returns the **matched paragraphs best-first plus the whole
file content**, so the LLM gets the precise hit *and* the context to follow
links to other docs — without re-reading anything. Three tools over stdio:

| Tool | Input | Returns |
| --- | --- | --- |
| `search` | `{ query, limit? }` | Top files: `filename`, `title`, `type`, `description`, `paragraphMatch` (best first), `fileContent` |
| `list_documents` | `{}` | Every indexed document: path, title, type, description, paragraph texts |
| `get_document` | `{ path }` | Full text of one document |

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

The full flag set (`--stopwords`, `--synonyms`, `--graph-depth`,
`--base-url`, `--field`, `--okf-out`, `--max-file-chars`, `--row-pool`)
mirrors `kiara-index` — run `kiara-mcp --help`. The server API is importable
too (`import { createKiaraMcpServer } from "kiara-site-search/mcp"`) for
embedding into custom MCP hosts.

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

Every result carries `title`, `url`, `breadcrumb`
(e.g. `["Payments Guide", "Refunds"]`), `path`, `text` and a `score`.
Invalid filters come back as `result.error` (a Kiara validation error)
instead of throwing — safe to call from UI code.

Graph and pipeline APIs are exported too: `buildGraph(docs, opts)`,
`bundleFromGraph(graph, opts)`, `normalizeText()`, `normalizeQuery()`, plus
the OKF layer above (`readOkfBundle`, `writeOkfBundle`, `detectOkfBundle`,
`loadKnowledgeSource`).

## How a query becomes an answer

```mermaid
sequenceDiagram
    participant V as 🧑 Visitor
    participant E as kiara-search element
    participant K as Kiara engine (on-device)
    V->>E: types "paymnt refund"
    E->>K: normalize → correct → layered match
    K->>K: 4 hierarchy layers · filter-first AND · embedder re-rank
    K-->>E: ranked results + breadcrumbs (p95 under 10 ms at 1000 paragraphs)
    E-->>V: highlighted snippets, keyboard-navigable
```

1. **Index time** (Node): docs are parsed into a knowledge graph (recursive
   heading tree, front matter as node attributes, relative links as
   `links_to` edges) whose nodes store **raw tokens**; projecting the graph
   onto the bundle runs every node's terms through the normalization
   pipeline.
2. **Query time** (browser): the query is normalized through the same
   pipeline, then Kiara's keyword engine runs a typo-tolerant, one-edit-away
   match per hierarchy layer, merged with layer weights; structured filter
   conditions AND into every layer — the *filter-first* pattern.
3. **Re-rank**: a tiny built-in hashing embedder re-orders the keyword
   stage's candidates by cosine similarity, so paraphrase-y queries still
   surface the right section — on-device, in microseconds, with zero external
   calls.

Swap in any custom embedder via `createSiteSearch(bundle, { embed })`, or
pass `{ embed: null }` for pure keyword ordering.

## How it compares

| | kiara | Lunr / MiniSearch | Fuse.js | Pagefind | Hosted (Algolia…) |
| --- | :-: | :-: | :-: | :-: | :-: |
| Zero backend | ✅ | ✅ | ✅ | ✅ | ❌ |
| Typos forgiven | ✅ one-edit per layer | partial | fuzzy (no layers) | ✅ | ✅ |
| Synonym-aware | ✅ built-in thesaurus | DIY | ❌ | partial | ✅ |
| Knowledge graph (hierarchy + links) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Open Knowledge Format in/out | ✅ | ❌ | ❌ | ❌ | ❌ |
| MCP server for AI agents | ✅ | ❌ | ❌ | ❌ | ❌ |
| Private by construction | ✅ | ✅ | ✅ | ✅ | ❌ |
| Structured filters | ✅ filter-first | DIY | ❌ | partial | ✅ |

## Measured characteristics

*v0.2 eval — 200-doc corpus + 1000-paragraph latency set:*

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

**Great fit:** docs sites, handbooks, blogs, agent tool catalogs — anywhere
you ship static files, want private-by-construction search, and care about
exact, typo-tolerant, filterable matches more than deep semantic recall.

**Not a fit:** large corpora needing true semantic search (use a hosted
embedding service or kiara-rag), or server-rendered apps that already run a
database.

## Migrating

**From 0.2 / 0.3 (`*.okf.json`)** — the home-grown JSON graph format is
gone; OKF now means the open [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format)
folder format. Delete old `knowledge-graph.okf.json` files and point the
tools at your docs (or at a bundle written with `--okf <dir>`). `--okf` now
takes a **directory** and is opt-in; `kiara-mcp` writes nothing to disk unless
you pass `--okf-out <dir>`. `readOkf` / `validateOkf` / `bundleFromOkf`
became `readOkfBundle` / `validateGraph` / `bundleFromGraph`.

**From 0.1:**

| What | v0.1 | v0.2+ |
|---|---|---|
| CLI | `kiara-index <dir> -o out.json` | unchanged; new `--okf`, `--stopwords`, `--synonyms`, `--graph-depth`, `--no-normalize` |
| Bundle rows | raw text terms | pipeline-normalized terms (+ `meta` marker; opt out with `--no-normalize`) |
| `<kiara-search>` | results + `<mark>` | unchanged contract + `breadcrumb` line |
| JS API | `indexDocuments`, `createSiteSearch` | unchanged signatures + graph, OKF and pipeline exports |

A v0.1 element served a v2 bundle fails loudly with a version-mismatch error
rather than silently mis-searching — refresh the element.

## Development

```bash
npm install
npm test          # vitest (unit + eval harness)
npm run typecheck
npm run build     # tsc -> dist/
npm run demo      # build + index demo/docs + vite build + serve on :4173
```

See [PLAN.md](./PLAN.md) for the roadmap,
[PIPELINE-PLAN.md](./PIPELINE-PLAN.md) for the knowledge-graph pipeline design,
and [EVALUATION.md](./EVALUATION.md) in the sibling
[kiara-rag](https://github.com/kapoorlabs/kiara-rag) repo for the measured
retrieval-quality methodology this toolkit inherits.

## License

MIT — see [LICENSE](./LICENSE). The bundled stop list is the Snowball
English stop list (BSD); the seed thesaurus is distilled from WordNet 3.1
(WordNet license, attribution preserved here).