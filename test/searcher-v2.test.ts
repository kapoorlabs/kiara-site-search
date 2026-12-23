import { describe, expect, it } from "vitest";
import { buildGraph } from "../src/graph/builder.js";
import { bundleFromGraph } from "../src/graph/project.js";
import {
  DEFAULT_STOPWORDS,
} from "../src/pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS } from "../src/pipeline/synonyms.js";
import { buildPipelineMeta, normalizeTextRaw } from "../src/pipeline/normalize.js";
import { createSiteSearch } from "../src/searcher.js";
import type { SearchRowV2, SiteSearchBundleV2 } from "../src/types.js";

const META = buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS);

/** A v2 bundle built through the real graph pipeline from markdown docs. */
const DOCS = [
  {
    path: "payments.md",
    content: `# Payments Guide

We accept bank transfer, cards and invoices. Payment terms are net 30.

## Payment Errors

A failed charge raises an error you can retry.
`,
  },
  {
    path: "getting-started.md",
    content: `# Getting Started

Installation takes a single command. Follow the setup guide to configure your workspace.
`,
  },
];

/** Hand-built v2 bundle with precise layer contents for scoring assertions. */
function handBundle(rows: SearchRowV2[]): SiteSearchBundleV2 {
  return {
    version: 2,
    fields: [],
    rows,
    meta: META,
  };
}

function row(overrides: Partial<SearchRowV2>): SearchRowV2 {
  return {
    url: "/docs/a/",
    title: "Doc A",
    path: "a.md",
    fileTerms: "doc",
    headingTerms: "",
    sectionTerms: "",
    paragraphTerms: "",
    text: "placeholder",
    crumbs: "Doc A",
    ...overrides,
  };
}

describe("createSiteSearch (v2 layered search)", () => {
  it("matches a typo'd query against normalized paragraph terms", async () => {
    const search = createSiteSearch(handBundle([
      row({ url: "/docs/payments/", title: "Payments Guide", path: "payments.md", paragraphTerms: "payment term net", text: "Payment terms are net 30." }),
    ]), { embed: null });
    const result = await search.search("paymnt terms");
    expect(result.error).toBeNull();
    expect(result.results).toHaveLength(1);
    expect(result.results[0].title).toBe("Payments Guide");
    expect(result.correctedKeywords["paymnt"]).toBe("payment");
  });

  it("resolves synonyms: 'exception' reaches text that only says 'error'", async () => {
    // The doc below never contains "exception" — only the synonym layer can bridge it.
    const search = createSiteSearch(handBundle([
      row({ paragraphTerms: "error handl retry", text: "A failed charge raises an error you can retry." }),
    ]), { embed: null });
    const result = await search.search("exception handling");
    expect(result.error).toBeNull();
    expect(result.results).toHaveLength(1);
  });

  it("ranks a heading-layer match above a paragraph-layer match", async () => {
    const bundle = handBundle([
      row({ url: "/docs/a/", title: "A", headingTerms: "refund", paragraphTerms: "unrelated filler", text: "A text" }),
      row({ url: "/docs/b/", title: "B", headingTerms: "other", paragraphTerms: "refund", text: "B text" }),
    ]);
    const search = createSiteSearch(bundle, { embed: null });
    const result = await search.search("refund");
    expect(result.results.map((entry) => entry.title)).toEqual(["A", "B"]);
    expect(result.results[0].score).toBeGreaterThan(result.results[1].score);
  });

  it("scales the score by the number of matched query terms", async () => {
    const search = createSiteSearch(handBundle([
      row({ paragraphTerms: "payment term net", text: "Payment terms are net 30." }),
    ]), { embed: null });
    const one = await search.search("net");
    const two = await search.search("payment net");
    expect(one.results[0].score).toBeCloseTo(1.0);
    expect(two.results[0].score).toBeCloseTo(2.0);
  });

  it("attaches a breadcrumb derived from the crumbs field", async () => {
    const search = createSiteSearch(handBundle([
      row({
        url: "/docs/payments/",
        title: "Payments Guide",
        crumbs: "Payments Guide\u001fPayment Errors",
        paragraphTerms: "error retry",
        text: "raises an error you can retry",
      }),
    ]), { embed: null });
    const result = await search.search("error");
    expect(result.results[0].breadcrumb).toEqual(["Payments Guide", "Payment Errors"]);
  });

  it("applies structured filters as equality conditions", async () => {
    const bundle = handBundle([
      row({ url: "/docs/a/", title: "A", path: "a.md", paragraphTerms: "alpha", text: "alpha" }),
      row({ url: "/docs/b/", title: "B", path: "b.md", paragraphTerms: "alpha", text: "alpha two" }),
    ]);
    const search = createSiteSearch(bundle, { embed: null });
    const result = await search.search("alpha", { filters: { path: "b.md" } });
    expect(result.results.map((entry) => entry.title)).toEqual(["B"]);
  });

  it("returns a validation error for unknown filter fields", async () => {
    const search = createSiteSearch(handBundle([
      row({ paragraphTerms: "alpha", text: "alpha" }),
    ]), { embed: null });
    const result = await search.search("alpha", { filters: { nope: "x" } });
    expect(result.error).not.toBeNull();
  });

  it("returns no results for an empty query", async () => {
    const search = createSiteSearch(handBundle([row({ paragraphTerms: "alpha" })]), { embed: null });
    const result = await search.search("   ");
    expect(result.results).toEqual([]);
  });

  it("respects the limit option", async () => {
    const rows = [0, 1, 2].map((index) =>
      row({ url: `/docs/${index}/`, title: `Doc ${index}`, paragraphTerms: "alpha", text: `alpha doc ${index}` }),
    );
    const search = createSiteSearch(handBundle(rows), { embed: null });
    const result = await search.search("alpha", { limit: 2 });
    expect(result.results).toHaveLength(2);
  });

  it("fails fast on a v2 bundle without pipeline meta", () => {
    const broken: SiteSearchBundleV2 = { version: 2, fields: [], rows: [] };
    expect(() => createSiteSearch(broken)).toThrow(/pipeline metadata/);
  });

  it("queries raw-mode bundles with raw tokens (no normalization)", async () => {
    const rawMeta = { pipeline: "kiara-raw/1", stopwords: [], synonyms: [] } as const;
    const bundle: SiteSearchBundleV2 = {
      version: 2,
      fields: [],
      rows: [row({ paragraphTerms: "Payment Terms Net", text: "Payment terms" })],
      meta: rawMeta,
    };
    const search = createSiteSearch(bundle, { embed: null });
    // Raw mode keeps original casing tokens; the field is case-insensitive.
    const result = await search.search("payment terms");
    expect(result.results).toHaveLength(1);
  });

  it("still serves v1 bundles through the legacy flat path", async () => {
    const v1Bundle = {
      version: 1 as const,
      fields: [],
      rows: [
        {
          url: "/docs/payments/",
          title: "Payments Guide",
          section: "Payment Terms",
          category: "billing",
          tags: "",
          text: "Payment terms are net 30. A failed charge raises an error.",
        },
      ],
    };
    const search = createSiteSearch(v1Bundle);
    const result = await search.search("exception handling");
    // v1 has no synonym layer — the raw text still matches via one-edit keywords.
    expect(result.results.length).toBe(0);
    const direct = await search.search("payment terms");
    expect(direct.results.length).toBe(1);
  });

  it("works end-to-end from markdown through the graph pipeline", async () => {
    const graph = buildGraph(DOCS, { baseUrl: "/docs/" });
    const bundle = bundleFromGraph(graph, { meta: META });
    const search = createSiteSearch(bundle, { embed: null });
    const result = await search.search("exception handling");
    expect(result.error).toBeNull();
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0].url).toContain("payments");
    // Typo forgiveness end-to-end.
    const typo = await search.search("paymnt");
    expect(typo.results.length).toBeGreaterThan(0);
  });

  it("normalizes the query with the bundle's own lists, not the defaults", async () => {
    // A custom meta whose synonym map differs from the default thesaurus:
    // its canonical "exception" is stored in stemmed form ("except"), while
    // the default thesaurus canonicalizes "failure" → "error".
    const customMeta = buildPipelineMeta(DEFAULT_STOPWORDS, [["exception", "failure"]]);
    const bundle = handBundle([
      row({ paragraphTerms: "except", text: "exception" }),
      row({ paragraphTerms: "error", text: "failure" }),
    ]);
    const search = createSiteSearch({ ...bundle, meta: customMeta }, { embed: null });
    // With this meta, "failure" canonicalizes to the stemmed "except" — matching only the first row.
    const result = await search.search("failure");
    expect(result.results).toHaveLength(1);
    expect(result.results[0].text).toBe("exception");
  });

  it("normalizes raw-mode queries symmetrically with normalizeTextRaw", async () => {
    expect(normalizeTextRaw("Payment terms!").terms).toEqual(["payment", "terms"]);
  });
});