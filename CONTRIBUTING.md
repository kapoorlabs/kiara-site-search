# Contributing to Kiara site search

Thank you for helping. Kiara is small on purpose: one package that gives AI agents and people
fast, accurate search over a folder of docs. Every change should keep it that way:
easy to install, fast, and honest about its numbers.

New here? Issues labelled **good first issue** are a good start. If you are planning something bigger,
open an issue first so we can agree on the shape before you write the code.

## Set up

You need Node 20 or newer.

```bash
git clone https://github.com/kapoorlabs/kiara-site-search
cd kiara-site-search
npm install
npm run build
npm test
```

Try your change by hand:

| What you changed | Try it with |
|---|---|
| Search or the MCP server | `npm run mcp:demo` |
| The search widget | `npm run demo`, then open http://localhost:4173 |
| The map (kiara-viz) | `npm run build && node dist/viz/cli.js demo/docs -o /tmp/map.html`, then open the file |
| The GitHub Pages site | `npm run site:data && npm run site:dev` |

## Where things live

| Folder | What it does |
|---|---|
| `src/` (top level) | Indexer, ranker, searcher, built on [`@kapoorlabs/kiara-ts`](https://www.npmjs.com/package/@kapoorlabs/kiara-ts) |
| `src/pipeline/` | Query clean-up: typo fixes, stop words, synonyms |
| `src/graph/` | Link graph: finds and resolves links between files |
| `src/mcp/` | The `kiara-mcp` server for AI agents |
| `src/okf/` | Open Knowledge Format reader and writer |
| `src/viz/` | `kiara-viz`: the map and the reader (`client/` runs in the browser) |
| `site/` | The GitHub Pages demo |
| `bench/` | Benchmarks against grep, ripgrep and BM25 ([how to run](bench/README.md)) |
| `test/` | Vitest tests, including a retrieval-quality eval |

## Before you open a pull request

Run the same checks as CI:

```bash
npm run typecheck && npm test && npm run build
```

Also run these for the matching kind of change:

- **Changes to ranking, tokens, the pipeline or the MCP server.** Run `npm run bench` and paste the before and after tables into the PR.
  A change that makes search quality (nDCG@10) or speed (p95) worse needs a clear reason.
  Never edit the benchmark labels just to make a score go up.
- **Changes to the map, the reader, the widget or the site.** Add a screenshot or a short clip, at desktop and phone width.
  Check that the keyboard works and that the browser console has no errors.
- **Bug fixes.** Add a test that fails without the fix.

## Pull request hygiene

- **One change per PR.** Keep it small. A focused 200-line PR gets reviewed fast; a 2,000-line one waits.
- **Explain the why.** The diff shows what changed. Say what problem it solves and how you checked it.
- **Tests come with the code.** New behaviour gets a focused test in the closest existing test file.
- **No drive-by changes.** Don't reformat, rename or upgrade dependencies unless the PR is about that.
- **Keep the install light.** A new runtime dependency needs a reason in the PR description.
- **Commit messages.** Use the imperative mood and stay short: "Resolve Hugo-style links", not "fixed stuff".
- **Generated files stay out.** Don't commit `dist/`, `site-dist/` or files that the build writes to `site/public/`.
- **Docs follow behaviour.** If users will notice the change, update the README in the same PR.

## Reviews

A maintainer usually replies within a few days. Expect questions: they are about the code, not about you.
Push follow-up commits rather than force-pushing, so the review history stays readable. We squash when merging.

## Reporting bugs and ideas

Open an issue. It helps a lot to include:

- what you ran,
- what you expected,
- what happened,
- your Node version and OS,
- and, for search problems, the query and the doc you expected to come first.

By contributing you agree that your work is released under the [MIT license](LICENSE).
