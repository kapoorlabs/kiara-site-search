# @kapoorlabs/kiara-site-search

**Filter-first, private, in-process search for static sites.**

Index your Markdown or HTML once, ship a static JSON bundle, and give visitors
typo-tolerant search with structured filters — all executed in their browser.
No search server, no API keys, no tracking, no network calls at query time.

```
npm i @kapoorlabs/kiara-site-search
```

## Quick start

**1. Index your docs** (build step):

```bash
npx kiara-index ./docs -o search-index.json --base-url /docs/ \
  --field version:text
```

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
query highlighting. Style it with CSS custom properties (`--kss-border`,
`--kss-focus`, `--kss-hover`, …).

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

Every result carries `title`, `url`, `section`, `category`, `tags`, `text`
and a `score`. Invalid filters come back as `result.error` (a Kiara
validation error) instead of throwing — safe to call from UI code.

## How it works

1. **Index time** (Node): a minimal Markdown/HTML parser splits each page
   into heading sections, pulls front matter (`title`, `category`, `tags`,
   plus any `--field` declarations), and writes a plain JSON bundle.
2. **Query time** (browser): the Kiara keyword engine runs a typo-tolerant,
   one-edit-away match over the bundle's text fields, AND-ing any structured
   filter conditions — the *filter-first* pattern.
3. **Re-rank**: a tiny built-in hashing embedder re-orders the keyword stage's
   candidates by cosine similarity, so paraphrase-y queries still surface the
   right section — on-device, in microseconds, with zero external calls.

Swap in any custom embedder via `createSiteSearch(bundle, { embed })`, or pass
`{ embed: null }` for pure keyword ordering.

## When to use it (and when not to)

**Great fit:** docs sites, handbooks, blogs, agent tool catalogs — anywhere
you ship static files, want private-by-construction search, and care about
exact + filterable matches more than deep semantic recall.

**Not a fit:** large corpora needing true semantic search (use a hosted
embedding service), or server-rendered apps that already run a database.

## Development

```bash
npm install
npm test          # vitest
npm run typecheck
npm run build     # tsc -> dist/
npm run demo      # build + index demo/docs + vite build + serve on :4173
```

See [PLAN.md](./PLAN.md) for the roadmap and [EVALUATION.md](./EVALUATION.md)
in the sibling [kiara-rag](https://github.com/kapoorlabs/kiara-rag) repo for
the measured retrieval-quality methodology this toolkit inherits.

## License

MIT — see [LICENSE](./LICENSE).