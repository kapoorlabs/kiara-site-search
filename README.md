<div align="center">

# Kiara

### Your AI agent greps your docs. Kiara hands it the answer.

A local MCP search server for your Markdown and HTML docs. Claude, Copilot, Cursor and any MCP agent
ask a question and get back **the few paragraphs that answer it, with line numbers**, instead of
grepping and reading whole files.

**[▶ Try the live demo](https://kapoorlabs.github.io/kiara-site-search/)**: grep vs Kiara on the full Kubernetes docs, running in your browser.

On the public [BEIR SciFact](#proof) benchmark it scores **0.74 nDCG@10**, above every system in the BEIR paper, neural ones included ([full results](./bench/README.md)).

[![npm version](https://img.shields.io/npm/v/@kapoorlabs/kiara-site-search.svg)](https://www.npmjs.com/package/@kapoorlabs/kiara-site-search)
[![CI](https://github.com/kapoorlabs/kiara-site-search/actions/workflows/ci.yml/badge.svg)](https://github.com/kapoorlabs/kiara-site-search/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[Live demo](https://kapoorlabs.github.io/kiara-site-search/) · [Get started](#get-started) · [Proof](#proof) · [Search box for your site](#site-search) · [Docs visualizer](#visualize) · [FAQ](#faq)

<a href="https://kapoorlabs.github.io/kiara-site-search/"><img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/demo-duel.gif" alt="The live demo on warm paper: asked “How do I record who did what against the API server?”, grep hands the agent a stack of 369 pages that doesn't contain the answer page, while Kiara hands over 3 pages with the auditing page first. Then the typo query “netwrok policy deny trafic”: Kiara fixes the typos and puts Network Policies first." width="860"></a>

</div>

## Why

When you ask a coding agent about your docs, it runs `grep`, gets matches from hundreds of files in no
order of relevance, and opens files to find the answer. That's slow, expensive, and the right page is
often buried. On the Kubernetes docs (1,792 files, 50 real questions):

| | `grep` / `rg` | **Kiara** |
| --- | --- | --- |
| Text the agent reads per question* | ~165,000 tokens | **~1,500 tokens** (about 100× less) |
| The page that answers it is in what the agent reads* | 28% of the time | **90%** of the time |
| Typos (`netwrok polcy`) | miss | **fixed automatically** |
| Time per search | 50 ms (rg) to 1.2 s (grep) | **about 5 ms** |

\* For grep, this assumes the agent opens the 5 files with the most matching lines and reads them in
full. An agent that reads only parts of files uses fewer tokens. For Kiara, it's the search response.
[More on this](#grep-tokens).

It runs on your machine: no API keys, no account, and your docs never leave your computer.

## Get started

You need Node 22 or later and a folder of `.md`, `.mdx` or `.html` files.

**1. Add Kiara to your agent.** Replace `/path/to/docs` with your docs folder.

<details open>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add my-docs -- npx -y -p @kapoorlabs/kiara-site-search kiara-mcp /path/to/docs
```
</details>

<details>
<summary><b>GitHub Copilot CLI</b>: <code>~/.copilot/mcp-config.json</code></summary>

```json
{
  "mcpServers": {
    "my-docs": {
      "type": "local",
      "command": "npx",
      "args": ["-y", "-p", "@kapoorlabs/kiara-site-search", "kiara-mcp", "/path/to/docs"],
      "tools": ["*"]
    }
  }
}
```
</details>

<details>
<summary><b>VS Code (Copilot Chat)</b>: <code>.vscode/mcp.json</code></summary>

```json
{
  "servers": {
    "my-docs": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "-p", "@kapoorlabs/kiara-site-search", "kiara-mcp", "${workspaceFolder}/docs"]
    }
  }
}
```
</details>

<details>
<summary><b>Cursor</b>: <code>.cursor/mcp.json</code> · <b>Claude Desktop</b>: <code>claude_desktop_config.json</code> · any other MCP client</summary>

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
</details>

**2. Tell the agent to search first.** Agents reach for grep out of habit. Add this to `AGENTS.md`,
`CLAUDE.md` or `.github/copilot-instructions.md`:

```markdown
## Searching the docs
Use the `search` tool from the `my-docs` MCP server for any question about the docs.
Do not grep or read files blindly: search first, then open only the files it returns.
After you add, edit or delete docs, call `refresh_index` before searching again.
```

**3. Ask a question.** For example, *"How do I make Kubernetes restart my container when it stops
responding?"* The agent calls `search` and gets the top 5 files, each with the paragraphs that matched:

```json
{
  "filename": "tasks/configure-pod-container/configure-liveness-readiness-startup-probes.md",
  "title": "Configure Liveness, Readiness and Startup Probes",
  "paragraphMatch": ["Many applications running for long periods of time eventually transition to broken states, and cannot recover except by being restarted. Kubernetes provides liveness probes to detect and remedy such situations."],
  "matchLines": [22]
}
```

That's all. Kiara indexes the folder when the agent starts it (about a second for 1,800 files), so
there's no build step. When docs change while the agent is running, it calls `refresh_index` to pick up the changes. If a refresh fails, the previous index stays in use.

| Tool | What the agent uses it for |
| --- | --- |
| `search` | The top 5 files for a question or keywords, with matching paragraphs and line numbers. Typos and synonyms are handled. |
| `get_document` | Read one file, or only the lines around a match with startLine and endLine |
| `list_documents` | See what's indexed, 100 files at a time. Filter with folder, or pass content: "paragraphs" for the text |
| `refresh_index` | Re-read the docs after files are added, edited or deleted. An OKF bundle written with `--okf-out` is only updated at startup. |

## Proof

Everything below is reproducible with `npm run bench`. The method, questions, relevance labels and
full results are published in [`bench/README.md`](./bench/README.md) and
[`bench/results/latest.md`](./bench/results/latest.md). Each of the 50 Kubernetes questions is asked three ways, and the public
[SciFact](https://github.com/beir-cellar/beir) set checks that the results hold beyond one corpus.

**On a public benchmark.** [BEIR](https://github.com/beir-cellar/beir) SciFact has 300 scientific claims
and 5,183 abstracts, scored with nDCG@10 (higher is better). Kiara's score is from our harness, using the
standard test split. Every other score is as published in the
[BEIR paper](https://arxiv.org/abs/2104.08663) (Thakur et al., NeurIPS 2021):

| System | Kind | SciFact nDCG@10 |
| --- | --- | :-: |
| **Kiara** | **keyword index + 33M re-ranker on CPU** | **0.74** |
| **Kiara, keyword index only** | **no model** | **0.69** |
| BM25 + cross-encoder | neural re-ranker | 0.69 |
| docT5query | neural document expansion | 0.68 |
| ColBERT | neural late interaction | 0.67 |
| BM25 | classic keyword search | 0.67 |
| TAS-B | dense embeddings | 0.64 |
| ANCE | dense embeddings | 0.51 |
| DPR | dense embeddings | 0.32 |
| grep / ripgrep | our run | 0.03 |

Today's large embedding models score in this same range, some a little higher, but need a big model and a
vector per page. Kiara's keyword index alone matches the neural re-ranker; its small local re-ranker
(bge-small, 8-bit, runs on CPU, optional) takes it to the top.

**Does the right page come first?** nDCG@10, higher is better:

| Asked as… | **Kiara** | BM25 | rg / grep |
| --- | :-: | :-: | :-: |
| Questions (*"how do I…?"*) | **0.75** | 0.63 | 0.19 |
| Keywords (`liveness probe restart`) | **0.84** | 0.79 | 0.49 |
| Keywords with typos (`livness prbe restart`) | **0.85** | 0.70 | 0.50 |
| Scientific claims (SciFact, 5,183 abstracts) | **0.74** | 0.68 | 0.03 |

**What does it cost the agent?** Kubernetes questions, per search:

| | **Kiara** | BM25 | rg | grep |
| --- | :-: | :-: | :-: | :-: |
| Text the agent reads (median) | **~1.5k tokens** | ~18k | ~165k | ~165k |
| Answer page in that text | **90%** | 76% | 28% | 28% |
| Time (p95) | **5 ms** | <1 ms | 55 ms | 1.3 s |

For BM25, rg and grep, the agent is assumed to read the top 5 files in full. For Kiara, it reads the
search response.

**What does it cost your machine?** For the 16 MB Kubernetes docs: about 330 MB of memory, or about
540 MB with the question re-ranker described below. Startup takes about a second.

> BM25 here is a plain in-memory index that returns whole files. Kiara's edge over it comes from
> typo correction, synonyms, matching inside sections, and returning paragraphs instead of files.

### Smarter answers to full questions

Kiara also re-ranks **full questions** by meaning with a small local embedding model (bge-small,
29 MB, downloaded once). The first start embeds your docs in the background (about 2 minutes for
1,800 files) and caches them in `~/.cache/kiara-mcp`. Searches work right away and get smarter once
that's done. Keyword searches never wait for it.

Want a lighter install? Pass `--no-semantic`, or install with `npm install --omit=optional`.

---

## More from the same index

Kiara is one engine with four ways to use it.

| You want to… | Run |
| --- | --- |
| Give your AI agent a search tool over your docs | `kiara-mcp ./docs` ([above](#get-started)) |
| Add a typo-tolerant search box to your docs website, with no backend | `kiara-index ./docs` ([how](#site-search)) |
| Explore your docs as a map and read them in a beautiful reader | `kiara-viz ./docs` ([how](#visualize)) |
| Export your docs as an open, agent-readable knowledge bundle | `kiara-index ./docs --okf` ([how](#okf)) |

<a id="site-search"></a>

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
Esc) with highlighted matches. If nothing matches, the box says so. Searches run on their device, so nothing they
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

---

<a id="visualize"></a>

## 🕸️ Visualize your docs

Turn any folder of Markdown or HTML into a **searchable, readable map** of
your docs. One command, one file, nothing to host:

```bash
npx -y -p @kapoorlabs/kiara-site-search kiara-viz ./docs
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

**Narrow down a big map**

Dense maps get readable fast. Every filter combines with the others and with
search, and the sidebar dims results for files a filter hides.

- 🎯 **Focus on one file.** <kbd>Shift</kbd>+click a file, or press **Map around
  this file** while reading it, to see only it and the files 1 or 2 links
  away. Press ✕ or <kbd>Esc</kbd> to see everything again.
- 📁 **Folders:** click a folder in the legend to hide or show it.
- 🔗 **Linked only** hides pages nothing links to or from.
- ↕️ **Spread / Dense:** the slider on the right gives files more room.
- ⚙️ **More filters** (shown only when your docs have the data):
  - **Links:** keep hubs with at least *N* links.
  - **Front matter:** pick a value of a field your pages share, such as
    `content_type: concept`.
  - **Changed:** only files changed in the last 7, 30, 90 or 365 days (from git,
    or file times outside git).
  - **Broken links:** pages whose relative links point at files that don't exist.

**Read in comfort**

Click any file (on the map, in the sidebar, or in the results) to open it in a
reader designed for long reading: a warm paper background, a book-style serif,
and text that uses the whole window, even on a wide monitor. Prefer dark? Use
the ☀️/🌙 button; your choice is remembered.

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
  <img src="https://raw.githubusercontent.com/kapoorlabs/kiara-site-search/main/docs/images/viz-diagrams.png" alt="The reader on warm paper showing a rendered Mermaid sequence diagram of how a refund flows, with the outline and links in the sidebar" width="820">
</p>

**No special format needed.** Arrows come from the ordinary links you already
write: `[Refunds](../guides/refunds.md)` in Markdown or `<a href>` in HTML. Folders of docs without any metadata work out of the
box. Point it at an
[Open Knowledge Format](#okf) bundle and
the arrows also show how concepts relate:

```bash
npx -y -p @kapoorlabs/kiara-site-search kiara-viz ./knowledge -o knowledge-map.html --title "Acme knowledge"
```

> 💡 Great for documentation reviews: generate the map in CI, attach it as a
> build artifact, and spot orphaned pages and broken structure before they
> ship.

---

<a id="okf"></a>

## 📂 Own your knowledge: Open Knowledge Format

[**Open Knowledge Format (OKF)**](https://github.com/open-knowledge-format/open-knowledge-format)
is an open standard for knowledge bases: **a folder of Markdown files with a
little front matter.** Humans can read it, `git` can diff it, and AI agents
and tools can share it.

**Turn your docs into an OKF bundle:**

```bash
npx -y -p @kapoorlabs/kiara-site-search kiara-index ./docs --okf knowledge --title "Acme docs"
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
npx -y -p @kapoorlabs/kiara-site-search kiara-index ./knowledge     # search box for your site
npx -y -p @kapoorlabs/kiara-site-search kiara-mcp ./knowledge       # search tool for your agent
```

**See your knowledge as a graph** (details in
[Visualize your docs](#visualize)):

```bash
npx -y -p @kapoorlabs/kiara-site-search kiara-viz ./knowledge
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
npx -y -p @kapoorlabs/kiara-site-search kiara-index ./docs --synonyms synonyms.txt
npx -y -p @kapoorlabs/kiara-site-search kiara-mcp ./docs --synonyms synonyms.txt
```

---

<a id="faq"></a>

## FAQ

<details>
<summary><b>Does anything leave my machine?</b></summary>

No. Kiara reads your files, builds the index in memory and answers over stdio. The only download is
the npm package and, once, the 29 MB embedding model (skip it with `--no-semantic`). No API keys, no
telemetry.
</details>

<details>
<summary><b>Why not just let the agent use grep?</b></summary>

grep is great when you know the exact word. But it matches text, not meaning, and doesn't rank by
relevance. Ask *"How do I record who did what against the API server?"* and the files with the most
matching lines are the metrics, API concepts and authentication pages; the auditing page that answers
it isn't in the top 10. Kiara puts it first, with the paragraphs that explain it. Across 50 questions,
the answer page is in grep's top 5 files 28% of the time, against 90% for Kiara's response. See
[Proof](#proof).
</details>

<a id="grep-tokens"></a>

<details>
<summary><b>grep only returns matching lines. Where do all the tokens come from?</b></summary>

From what the agent does next. grep needs a text pattern, not a question, so the agent has to guess
which words your docs use. It gets unranked matches, opens a file to check, and searches again if it's
the wrong one. Each result normally stays in its context.

Our ~165,000-token figure is a heavy case: it assumes the agent opens the 5 files with the most
matching lines and reads them in full. An agent that reads only parts of files uses fewer tokens. It
also covers a single search, not a whole task, so don't expect your total bill to drop 100×.

For a whole-task comparison, [Zilliz measured coding agents](https://github.com/zilliztech/claude-context/tree/master/evaluation)
on 30 SWE-bench tasks: about 73,000 tokens with grep only and 44,000 with semantic search added, at the
same accuracy. That's code rather than docs, and Zilliz makes a search tool too.
</details>

<details>
<summary><b>How is this different from Context7, DeepWiki or a vector database?</b></summary>

Context7 and DeepWiki serve **public** library docs from their servers. Kiara searches **your own**
folder (internal docs, a wiki export, an Obsidian vault, specs) on your machine. Unlike a vector
database, there's nothing to set up: no chunking, no embedding pipeline, no service to run. Point it at
a folder and it's ready in about a second.
</details>

<details>
<summary><b>What can it index, and how big?</b></summary>

Markdown (`.md`, `.mdx`, `.markdown`) and HTML, including front matter, in any folder layout. Top-level `import` and `export` blocks in `.mdx` files are left out of the index. Code blocks and text under every heading level are searchable. It's
built for documentation-sized collections, from a handful of files to tens of thousands of pages. The
Kubernetes docs (1,792 files, 16 MB) index in about a second and use about 330 MB of memory. For
millions of documents, use [kiara-rag](https://github.com/kapoorlabs/kiara-rag).
</details>

<details>
<summary><b>My team uses its own jargon. Can it learn synonyms?</b></summary>

Yes. See [Teach it your vocabulary](#teach-it-your-vocabulary).
</details>

<details>
<summary><b>What is Kiara underneath?</b></summary>

[kiara-ts](https://github.com/kapoorlabs/kiara-ts), a compact search engine for structured data.
This package turns your docs into a graph of files, sections and paragraphs, indexes it with Kiara, and
ranks files with typo correction, synonyms and stemming. The same engine runs in Node (MCP server, CLI)
and in the browser (search box, visualizer, live demo).
</details>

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
| `--exclude <path>` | ✅ | ✅ | Skip a file or folder relative to the docs directory (repeatable, docs mode) |
| `--base-url <prefix>` | ✅ | ✅ | URL prefix for result links, e.g. `/docs/` |
| `--field name:type` | ✅ | ✅ | Make a front-matter field filterable (`text`, `number`, `boolean`) |
| `--okf [dir]` | ✅ | | Also write your docs as an OKF bundle (default dir `knowledge`) |
| `--okf-out <dir>` | | ✅ | Same, for the MCP server |
| `--title <text>` | ✅ | | Title of the OKF bundle |
| `--synonyms <file>` | ✅ | ✅ | Use your own synonym groups |
| `--stopwords <file>` | ✅ | ✅ | Use your own list of ignored words |
| `--no-normalize` | ✅ | ✅ | Exact-word matching only (no synonyms or word stemming) |
| `--graph-depth <depth>` | ✅ | ✅ | `paragraph` or `section`. `kiara-index` defaults to `paragraph`; `kiara-mcp` defaults to `section`, which uses less memory and still returns matching paragraphs |
| `--max-file-chars <n>` | | ✅ | Cap how much file text is sent to the agent |
| `--no-semantic` | | ✅ | Keyword ranking only (skip meaning-based re-ranking of questions) |
| `--semantic-cache <dir>` | | ✅ | Where to cache document embeddings (default `~/.cache/kiara-mcp`) |
| `--wait-semantic` | | ✅ | Wait for embeddings before answering the first search |
| `-v, --version` | ✅ | ✅ | Print the package version |

`kiara-viz` options:

| Option | What it does |
| --- | --- |
| `-o, --out <file>` | Where to write the map (default `docs-graph.html`) |
| `--exclude <path>` | Skip a file or folder relative to the docs directory (repeatable, docs mode) |
| `--title <text>` | Title shown at the top of the page |
| `-v, --version` | Print the package version |

Run any command with `--help` for details.
Give options such as `--title` their value before the next flag. The command
`kiara-viz ./docs --title --version` reports that `--title` needs a value.

For example, `kiara-index ./docs --exclude drafts --exclude generated/api` skips both paths under `./docs`.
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

PRs welcome! Read [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, the checks to run and how we keep PRs
easy to review. Design notes live in [PIPELINE-PLAN.md](./PIPELINE-PLAN.md) and the roadmap in [PLAN.md](./PLAN.md).

## License

MIT — see [LICENSE](./LICENSE). The built-in stop-word list is the Snowball
English list (BSD), and the thesaurus is distilled from WordNet 3.1
(Princeton WordNet license).
