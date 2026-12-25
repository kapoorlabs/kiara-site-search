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
| 🤖 **Let your AI agent search your docs** | `kiara-mcp ./docs` | A search tool for Claude Desktop, VS Code or any MCP client that returns the most relevant files and the exact paragraphs that answer the question |
| 🕸️ **Explore and read your docs** | `kiara-viz ./docs` | One HTML file with a map of how your docs connect, typo-tolerant full-text search, and a comfortable paper-style reader. Works offline |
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
matched and their line numbers** — a small answer instead of whole files, so
it can quote precisely and open only what it needs:

```json
{
  "filename": "payments.md",
  "title": "Payments Guide",
  "paragraphMatch": ["Pay with a credit card or bank transfer. Payments fail when the card is expired."],
  "matchLines": [12]
}
```

Pass `"content": "full"` to also get each whole file.

| Tool | What the agent uses it for |
| --- | --- |
| `search` | Find the top 5 files for a question (typo- and synonym-tolerant) |
| `list_documents` | See everything that's available |
| `get_document` | Read one file in full |

### Why not just let the agent grep?

Agents search docs with `grep`/`rg` by default. On the Kubernetes docs (1,792 files, 50 real questions),
the agent finds the right file far more often with Kiara, gets the answer ~6× faster than `rg`, and reads ~100× less text:

| Asked as… | Kiara | BM25 | rg / grep |
| --- | :-: | :-: | :-: |
| Questions ("how do I…?") | **0.74** | 0.63 | 0.19 |
| Keywords | **0.84** | 0.79 | 0.49 |
| Keywords with typos | **0.85** | 0.70 | 0.50 |
| Scientific claims (SciFact, 5,183 abstracts) | **0.74** | 0.68 | 0.03 |

<sub>nDCG@10, higher is better.</sub>

| Per search (Kubernetes docs) | Kiara | rg | grep |
| --- | :-: | :-: | :-: |
| Time (p95) | **9 ms** | 56 ms | 1,249 ms |
| Text the agent has to read (median) | **~1.5k tokens** | ~165k tokens | ~165k tokens |
| Right file in what it reads | **90%** | 28% | 28% |

Reproduce it yourself with `npm run bench` (results land in `bench/results/latest.md`).

### Tell your agent to use it

Add this to your `AGENTS.md`, `CLAUDE.md` or `.github/copilot-instructions.md`:

```markdown
## Searching the docs
Use the `search` tool from the `my-docs` MCP server for any question about the docs.
Do not grep or read files blindly: search first, then open only the files it returns
(with `get_document` or the given line numbers).
```

### Smarter answers to questions

When `@huggingface/transformers` is installed (it comes with `npm install`), Kiara also re-ranks
**full questions** by meaning with a small local model (bge-small, nothing leaves your machine).
The first run embeds your docs in the background (about 2 minutes for 1,800 files) and caches the
result in `~/.cache/kiara-mcp`; searches work immediately and get smarter once it finishes.
Keyword searches never wait for it.

Prefer a lighter install? Use `--no-semantic`, or install with `npm install --omit=optional`.

Everything runs locally: your docs never leave your machine.

---

<a id="visualize"></a>

## 🕸️ Visualize your docs

Turn any folder of Markdown or HTML into a **searchable, readable map** of
your docs. One command, one file, nothing to host:

```bash
npx kiara-viz ./docs
# kiara-viz: 42 files, 118 links (docs) → docs-graph.html
```

Open `docs-graph.html` in any browser, or attach it to a PR or wiki. It works
offline, even after you move or email it.

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-graph.png" alt="A warm, paper-coloured page: a file tree on the left, and on the right a map where each doc is a coloured dot and arrows show how docs link to each other" width="820">
</p>

**See how everything connects**

- 🔵 **Every file is a dot**, coloured by folder. Hubs that many pages link to
  are bigger, and pages nobody links to stand out at the edge.
- ➡️ **Every link is an arrow** from the page that links to the page it points
  at, labelled with the link text (`Revenue`) or the relationship
  (`superseded by`).
- ✨ **Hover** a file to light up its neighbours. **Scroll** to zoom smoothly,
  **drag** files around, and the map settles back fluidly.
- 📁 **The sidebar** lists every file by folder (**Files**) and every link
  (**Links**), so long link lists never crowd the map. Hide it with
  <kbd>Ctrl</kbd>+<kbd>\\</kbd>, or drag its edge to resize.

**Find anything in seconds**

Press <kbd>/</kbd> (or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd>) and type.
Search covers the full text of every page, forgives typos, and jumps you to
the right section:

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-search.png" alt="Searching for the typo 'refnd': results for 'refund' with highlighted snippets in the sidebar, and the map shrunk to the six matching files plus their closest neighbours" width="820">
</p>

- 🔤 **Typos are fine.** `refnd` finds *refund*, and the results say so.
- 🎯 **Only what matters stays on the map.** Matching files are outlined, a
  few of their closest neighbours stay as faded context, and everything else
  disappears. Clear the search to get the whole map back.
- 📍 **Results point to the section**, with the matching words highlighted.
  Use <kbd>↑</kbd>/<kbd>↓</kbd> and <kbd>Enter</kbd> to open one without
  touching the mouse.

**Read in comfort**

Click any file (on the map, in the sidebar, or in the results) to open it in a
reader designed for long reading: a warm paper background, a book-style serif,
and a comfortable line length. Prefer dark? Use the ☀️/🌙 button; your choice
is remembered.

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-reader.png" alt="The reader: a refunds guide set in a serif font on warm paper, with a tip callout, highlighted code, and an outline and list of links in the sidebar" width="820">
</p>

- 📝 **Everything renders:** headings, tables, task lists, syntax-highlighted
  code, callouts (`> [!note]`, `> [!tip]`, `> [!warning]`), local images, and
  ` ```mermaid ` diagrams that follow light/dark mode. A diagram with a typo
  shows its source and the error instead of a blank space.
- 🧭 **The sidebar follows along:** an outline of the page, plus every page it
  links to and every page that links back, each with its link label.
- 🔗 **Links just work.** Links to other docs open them in the reader, and
  external links open in a new tab.
- ✕ **Close with ✕, Esc, or the browser's Back button** to return to the map,
  focused on the file you just read and its neighbours.
- 📎 **Share one page:** the address ends in `#doc=path/to/file.md`, so the
  page opens straight to that file.

<p align="center">
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-diagrams.png" alt="Dark mode reader showing a rendered Mermaid sequence diagram for how a refund flows" width="820">
</p>

**No special format needed.** Arrows come from the ordinary links you already
write: `[Refunds](../guides/refunds.md)` in Markdown or `<a href>` in HTML. Folders of docs without any metadata work out of the
box. Point it at an
[Open Knowledge Format](#-own-your-knowledge-open-knowledge-format) bundle and
the arrows also show how concepts relate:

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

**Beats grep for agents:** finds the right file more often than BM25 and `rg` on real
questions, keywords and typos. See [the benchmark](#why-not-just-let-the-agent-grep).

**Great for:** docs sites, handbooks, internal wikis, blogs, and agent
knowledge bases. Use it anywhere you ship files and want search that just
works.

**Not for:** millions of documents or full RAG pipelines. For those, pair it with
[kiara-rag](https://github.com/kapoorlabs/kiara-rag).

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
| `--no-semantic` | | ✅ | Keyword ranking only (skip meaning-based re-ranking of questions) |
| `--semantic-cache <dir>` | | ✅ | Where to cache document embeddings (default `~/.cache/kiara-mcp`) |
| `--wait-semantic` | | ✅ | Wait for embeddings before answering the first search |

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
