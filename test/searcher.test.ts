import { describe, expect, it } from "vitest";
import { KiaraError } from "@kapoorlabs/kiara-ts";
import { indexDocuments } from "../src/indexer.js";
import { createSiteSearch, makeSnippet } from "../src/searcher.js";
import type { SearchRow, SiteSearchBundle } from "../src/types.js";

const BUNDLE = indexDocuments(
  [
    {
      path: "payments.md",
      content: `---
title: Payments Guide
category: billing
---

# Payments Guide

We accept bank transfer, cards and invoices. Payment terms are net 30.

## Refunds

Refunds take five business days.
`,
    },
    {
      path: "getting-started.md",
      content: `---
title: Getting Started
category: onboarding
---

# Getting Started

Installation takes a single command. Follow the setup guide to configure your workspace.
`,
    },
    {
      path: "cli.md",
      content: `---
title: CLI Reference
category: reference
---

# CLI Reference

Run commands from the terminal to build and deploy your project.
`,
    },
  ],
  { baseUrl: "/docs/" },
) as SiteSearchBundle;

const roundTripped = (): SiteSearchBundle =>
  JSON.parse(JSON.stringify(BUNDLE)) as SiteSearchBundle;

describe("createSiteSearch", () => {
  it("finds typo'd keywords and reports corrections", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("paymnt terms");
    expect(result.correctedKeywords.paymnt).toBe("payment");
    expect(result.results[0].title).toBe("Payments Guide");
    expect(result.error).toBeNull();
  });

  it("applies structured filters as equality conditions", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("installation", { filters: { category: "onboarding" } });
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results.every((row) => (row as SearchRow).category === "onboarding")).toBe(true);
  });

  it("returns a validation error for unknown filter fields", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("anything", { filters: { nonsense: "x" } });
    expect(result.error).toBeInstanceOf(KiaraError);
    expect(result.results).toHaveLength(0);
  });

  it("returns no results for an empty query", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("   ");
    expect(result.results).toHaveLength(0);
    expect(result.error).toBeNull();
  });

  it("re-ranks candidates by semantic similarity with the default embedder", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("invoice bank transfer");
    expect(result.results[0].title).toBe("Payments Guide");
    expect(result.results[0].score).toBeGreaterThan(0);
  });

  it("works with re-ranking disabled", async () => {
    const search = createSiteSearch(roundTripped(), { embed: null });
    const result = await search.search("payment terms");
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0].title).toBe("Payments Guide");
  });

  it("respects the limit option", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("the", { limit: 1 });
    expect(result.results).toHaveLength(1);
  });

  it("survives a JSON round-trip of the bundle", async () => {
    const search = createSiteSearch(roundTripped());
    const result = await search.search("terminal commands");
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.latencyMs).toBeLessThan(500);
  });
});

describe("makeSnippet", () => {
  it("centers the snippet on the first matching token", () => {
    const text = `${"word ".repeat(30)}target ${"word ".repeat(30)}`;
    const snippet = makeSnippet(text, "target");
    expect(snippet).toContain("target");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
  });

  it("falls back to the start of the text", () => {
    expect(makeSnippet("hello world", "zzz")).toBe("hello world");
  });
});