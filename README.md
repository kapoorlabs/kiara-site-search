<div align="center">

# 🧭 kiara-site-search

**Search that understands your docs — on your website, in your AI agent, as a
map you can explore, and in an open format you own.**

Typos forgiven · synonyms understood · no server · no API keys · no tracking

[![npm version](https://img.shields.io/npm/v/@kapoorlabs/kiara-site-search.svg)](https://www.npmjs.com/package/@kapoorlabs/kiara-site-search)
[![CI](https://github.com/kapoorlabs/kiara-site-search/actions/workflows/ci.yml/badge.svg)](https://github.com/kapoorlabs/kiara-site-search/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

---

## What you can do with it

| You want to… | Run | You get |
| --- | --- | --- |
| 🔍 **Add search to your docs site** | `kiara-index ./docs` | A search box that finds the right section even when visitors misspell or use different words, with no backend |
| 🤖 **Let your AI agent search your docs** | `kiara-mcp ./docs` | A search tool for Claude Desktop, VS Code or any MCP client that returns the matching paragraph and the whole file |
| 🕸️ **See how your docs connect** | `kiara-viz ./docs` | One HTML file with an interactive map of your docs: every file is a dot, every link an arrow. Click any file to read it |
| 📂 **Own your knowledge in an open format** | `kiara-index ./docs --okf` | Your docs as an [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format) bundle: plain Markdown that any OKF tool can read, visualize or extend |

All four start from the same thing you already have: **a folder of Markdown
or HTML files.**

## What your users experience

Your docs say one thing; people type another. kiara closes that gap:

| Someone searches for… | Your docs actually say… | kiara finds |
| --- | --- | --- |
| `paymnt terms` | "Payment terms are net 30…" | **Payments Guide** ✅ *(typo fixed)* |
| `seutp` | "## Setup" | **Getting Started › Setup** ✅ *(typo fixed)* |
| `exception handling` | "## Error handling" | **Troubleshooting › Error handling** ✅ *(synonym)* |
| `upload failure` | "When an upload hits an error…" | **Troubleshooting › Error handling** ✅ *(synonym)* |
| `uplaod fault` | same | **Troubleshooting › Error handling** ✅ *(typo + synonym)* |

Results point to the **exact section**, with a breadcrumb such as
`Payments Guide › Refunds`, not just the page.

---

## 🔍 Add search to your docs site

Takes about two minutes, with no account and no server.

```mermaid
flowchart LR
    A["📝 your docs folder"] -->|"kiara-index"| B["📦 search-index.json"]
    B --> C["🌐 your static site<br/>&lt;kiara-search&gt;"]
    C --> D["⚡ results in the<br/>visitor's browser"]
```

**1. Install**

```bash
npm i @kapoorlabs/kiara-site-search
```

**2. Index your docs** (add this to your build):

```bash
npx kiara-index ./docs -o public/search-index.json --base-url /docs/
```

**3. Add the search box** to any page:

```html
<script type="module">
  import "@kapoorlabs/kiara-site-search/element";
</script>

<kiara-search src="/search-index.json" placeholder="Search the docs…"></kiara-search>
```

**That's it.** Visitors get instant, keyboard-friendly results (↑ ↓ Enter
Esc) with highlighted matches. Searches run on their device, so nothing they
type leaves the page.

<details>
<summary><b>Make it yours</b>: styling, result count, click handling</summary>

```html
<kiara-search src="/search-index.json" limit="8"></kiara-search>

<style>
  kiara-search {
    --kss-border: #d0d7de;
    --kss-focus: #0969da;
    --kss-hover: #f6f8fa;
    --kss-mark-bg: #fff8c5;
    --kss-radius: 8px;
  }
</style>

<script>
  // Fires when a result is chosen, just before navigating — handy for analytics.
  document.addEventListener("kiara-select", (e) => console.log(e.detail.url));
</script>
```

Other variables: `--kss-bg`, `--kss-input-bg`, `--kss-muted`, `--kss-focus-ring`.
</details>

<details>
<summary><b>Filter results</b>: by version, category or any front matter field</summary>

Expose front-matter fields when indexing:

```bash
npx kiara-index ./docs -o public/search-index.json --field version:text --field category:text
```

Then filter from JavaScript:

```ts
import { createSiteSearch } from "@kapoorlabs/kiara-site-search";

const search = createSiteSearch(await (await fetch("/search-index.json")).json());
const { results } = await search.search("refund", { filters: { version: "v2" }, limit: 5 });
// results[i] → { title, url, breadcrumb: ["Payments Guide", "Refunds"], text, score }
```
</details>

---

## 🤖 Let your AI agent search your docs

Give Claude, Copilot or your own agent **a search tool over your docs**, so
it answers from your real documentation instead of guessing.

Add this to your MCP client config (Claude Desktop shown; VS Code and other
clients use the same command):

```json
{
  "mcpServers": {
    "my-docs": {
      "command": "npx",
      "args": ["-y", "-p", "@kapoorlabs/kiara-site-search", "kiara-mcp", "/path/to/docs"]
    }
  }
}
```

Restart the client and ask *"how do refunds work?"*. The agent calls
`search` and gets the best-matching files with **the exact paragraphs that
matched and the full file**, so it can quote precisely and follow links to
related docs:

```json
{
  "filename": "payments.md",
  "title": "Payments Guide",
  "paragraphMatch": ["Pay with a credit card or bank transfer. Payments fail when the card is expired."],
  "fileContent": "# Payments Guide\n\nPay with a credit card or bank transfer…"
}
```

| Tool | What the agent uses it for |
| --- | --- |
| `search` | Find the top 5 files for a question (typo- and synonym-tolerant) |
| `list_documents` | See everything that's available |
| `get_document` | Read one file in full |

Everything runs locally: your docs never leave your machine.

---

<a id="visualize"></a>

## 🕸️ Visualize your docs

See your whole documentation set at a glance: what links to what, which
pages are hubs, and which ones nobody links to. One command, and nothing to
host:

```bash
npx kiara-viz ./docs
# kiara-viz: 42 files, 118 links (docs) → docs-graph.html
```

Open `docs-graph.html` in any browser, or attach it to a PR or wiki. It's a
single file that works offline.

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-graph.png" alt="Interactive graph: each doc is a coloured dot, arrows show links labelled 'source', 'superseded by' and 'Revenue'" width="820">
</p>

**What you see**

- 🔵 **Files are nodes.** Each Markdown or HTML file is a dot, coloured by
  folder (see the legend). Files with more links are bigger.
- ➡️ **Links are labelled arrows.** An arrow points from the file that links
  to the file it links to. The label tells you *why*: the link text people
  click (`Revenue`), or the relationship for OKF bundles (`source`,
  `superseded by`).
- ✨ **Hover a file** to highlight its neighbours and read its link labels;
  everything else fades out.

**Read any file without leaving the map**

Click a file and it opens right on top of the graph, fully rendered
(headings, tables, code, links, **images and Mermaid diagrams**), with its
connections listed above the text.

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-reader.png" alt="A file opened over the graph: title and path, 'Links to' and 'Linked from' chips, rendered Markdown, and an X button at the top right" width="820">
</p>

```mermaid
flowchart LR
    G["🕸️ Graph"] -- "click a file" --> R["📄 Rendered file<br/>+ its links"]
    R -- "click a link" --> R2["📄 Linked file"]
    R -- "✕ · Esc · Back" --> G
    R2 -- "Back" --> R
```

- **✕ (top right), Esc, or the browser's Back button** takes you straight back
  to the graph, right where you were.
- **Links inside the file** open the linked file in the same view, and Back
  returns to the previous one. External links open in a new tab.
- **Find a file** with the search box (press Enter to open the first match),
  **drag** to rearrange, **scroll** to zoom, and use **Fit to screen** to see
  everything again.
- **Images and diagrams just work.** Local images (`![](img/arch.png)`) are
  embedded into the page, and ` ```mermaid ` blocks render as diagrams that
  follow light/dark mode. It all works offline, even after you move or email
  the file. A diagram with a typo shows its source and the error instead of a
  blank space.

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-diagrams.png" alt="A file opened in the reader showing a rendered Mermaid flowchart and sequence diagram, a clear error message for a broken diagram, and an embedded screenshot" width="820">
</p>

- **Share a link to one file:** the address ends in `#doc=path/to/file.md`,
  so the page opens straight to that file.

**Works on OKF bundles too.** Point it at any
[Open Knowledge Format](#-own-your-knowledge-open-knowledge-format) folder and
the arrows show how concepts relate:

```bash
npx kiara-viz ./knowledge -o knowledge-map.html --title "Acme knowledge"
```

> 💡 Great for documentation reviews: generate the map in CI, attach it as a
> build artifact, and spot orphaned pages and broken structure before they
> ship.

---

## 📂 Own your knowledge: Open Knowledge Format

[**Open Knowledge Format (OKF)**](https://github.com/open-knowledge-format/open-knowledge-format)
is an open standard for knowledge bases: **a folder of Markdown files with a
little front matter.** Humans can read it, `git` can diff it, and AI agents
and tools can share it.

**Turn your docs into an OKF bundle:**

```bash
npx kiara-index ./docs --okf knowledge --title "Acme docs"
```

```text
knowledge/
├── index.md          ← table of contents for the whole bundle
├── payments.md       ← your doc, plus a title, type and description
└── guide/
    ├── index.md
    └── setup.md      ← links still work
```

Your text is untouched: kiara only *adds* a few front-matter lines, converts
HTML pages to Markdown, and keeps every link working.

**Search any OKF bundle**, whether yours or one produced by another tool or
agent:

```bash
npx kiara-index ./knowledge     # search box for your site
npx kiara-mcp ./knowledge       # search tool for your agent
```

**See your knowledge as a graph** (details in
[Visualize your docs](#visualize)):

```bash
npx kiara-viz ./knowledge
```

Prefer the official OKF tooling? Its reference viewer works too:

```bash
git clone https://github.com/open-knowledge-format/open-knowledge-format
cd open-knowledge-format && pip install -e .
python -m reference_agent visualize --bundle /path/to/knowledge
```

---

## Teach it your vocabulary

kiara ships with a built-in English thesaurus (error ≈ exception ≈ failure ≈
fault, …). To use your team's own terms, supply a synonyms file. It
**replaces** the built-in list:

```text
# synonyms.txt — first word is the canonical term
deploy, release, ship, rollout
k8s, kubernetes, cluster
```

```bash
npx kiara-index ./docs --synonyms synonyms.txt
npx kiara-mcp ./docs --synonyms synonyms.txt
```

---

## Why kiara

| | kiara | Lunr / MiniSearch | Fuse.js | Pagefind | Hosted (Algolia…) |
| --- | :-: | :-: | :-: | :-: | :-: |
| No backend, no account | ✅ | ✅ | ✅ | ✅ | ❌ |
| Forgives typos | ✅ | partial | ✅ | ✅ | ✅ |
| Understands synonyms out of the box | ✅ | ❌ | ❌ | ❌ | ✅ (configured) |
| Jumps to the exact section | ✅ | ❌ | ❌ | partial | ✅ |
| Search tool for AI agents (MCP) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Interactive map of your docs | ✅ | ❌ | ❌ | ❌ | ❌ |
| Open Knowledge Format in and out | ✅ | ❌ | ❌ | ❌ | ❌ |
| Visitors' searches stay private | ✅ | ✅ | ✅ | ✅ | ❌ |

**Fast:** under 10 ms per search across 1,000 paragraphs, measured in the
visitor's browser.

**Great for:** docs sites, handbooks, internal wikis, blogs, and agent
knowledge bases. Use it anywhere you ship files and want search that just
works.

**Not for:** huge corpora that need deep semantic ("meaning") search. For
that, pair it with [kiara-rag](https://github.com/kapoorlabs/kiara-rag).

---

<details>
<summary><b>CLI reference</b></summary>

```text
kiara-index <docs-or-okf-dir> [options]   build a search index for your site
kiara-mcp   <docs-or-okf-dir> [options]   run a local MCP search server
kiara-viz   <docs-or-okf-dir> [options]   write an interactive map of your docs
```

| Option | `kiara-index` | `kiara-mcp` | What it does |
| --- | :-: | :-: | --- |
| `-o, --out <file>` | ✅ | | Where to write the index (default `search-index.json`) |
| `--base-url <prefix>` | ✅ | ✅ | URL prefix for result links, e.g. `/docs/` |
| `--field name:type` | ✅ | ✅ | Make a front-matter field filterable (`text`, `number`, `boolean`) |
| `--okf [dir]` | ✅ | | Also write your docs as an OKF bundle (default dir `knowledge`) |
| `--okf-out <dir>` | | ✅ | Same, for the MCP server |
| `--title <text>` | ✅ | | Title of the OKF bundle |
| `--synonyms <file>` | ✅ | ✅ | Use your own synonym groups |
| `--stopwords <file>` | ✅ | ✅ | Use your own list of ignored words |
| `--no-normalize` | ✅ | ✅ | Exact-word matching only (no synonyms or word stemming) |
| `--graph-depth section` | ✅ | ✅ | Smaller index: match sections instead of paragraphs |
| `--max-file-chars <n>` | | ✅ | Cap how much file text is sent to the agent |

`kiara-viz` options:

| Option | What it does |
| --- | --- |
| `-o, --out <file>` | Where to write the map (default `docs-graph.html`) |
| `--title <text>` | Title shown at the top of the page |

Run any command with `--help` for details.
</details>

<details>
<summary><b>Upgrading from an earlier version</b></summary>

- **0.4:** `*.okf.json` files are no longer supported. OKF now means the open
  folder format above. Point the tools at your docs folder (or an OKF bundle)
  instead. `--okf` now takes a folder and is opt-in, and `kiara-mcp` writes
  nothing to disk unless you pass `--okf-out`.
- **0.2:** rebuild your index. An older `<kiara-search>` element reports a
  version-mismatch error instead of returning wrong results.

Full details are in the [CHANGELOG](./CHANGELOG.md).
</details>

## Contributing

```bash
npm install
npm test           # unit tests + retrieval-quality eval
npm run demo       # index demo/docs and serve the demo site on :4173
npm run mcp:demo   # try the MCP tools against a sample folder
```

Design notes live in [PIPELINE-PLAN.md](./PIPELINE-PLAN.md) and the roadmap in
[PLAN.md](./PLAN.md). PRs welcome.

## License

MIT — see [LICENSE](./LICENSE). The built-in stop-word list is the Snowball
English list (BSD), and the thesaurus is distilled from WordNet 3.1
(Princeton WordNet license).
