import { describe, expect, it } from "vitest";
import { parseMarkdownTree } from "../src/graph/markdown-tree.js";
import { buildGraph, GRAPH_GENERATOR } from "../src/graph/builder.js";
import { bundleFromOkf, CRUMB_SEPARATOR } from "../src/graph/project.js";
import { buildPipelineMeta } from "../src/pipeline/normalize.js";
import { DEFAULT_STOPWORDS } from "../src/pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS } from "../src/pipeline/synonyms.js";
import type { IndexDocument } from "../src/indexer.js";
import type { OkfGraph, OkfNode } from "../src/graph/model.js";

const docs = (): IndexDocument[] => [
  {
    path: "guides/payments.md",
    content: `---
title: Payments Guide
version: 2
---
# Payments Guide

Invoices are due within 30 days.

## Payment Terms

Net terms apply to all invoices. See the [refunds guide](../refunds.md#windows).

### Exceptions

Handle every failure with care.
`,
  },
  {
    path: "refunds.md",
    content: `# Refund Policy

We accept returns within 30 days.
`,
  },
  {
    path: "empty.md",
    content: `---
title: Empty
---
`,
  },
  {
    path: "landing.html",
    content: `<html><head><title>Landing</title></head><body>
<h1>Landing</h1>
<p>Welcome to the site.</p>
<p>Read the <a href="guides/payments.html">payments guide</a>.</p>
</body></html>`,
  },
];

const build = (overrides: Record<string, unknown> = {}): OkfGraph =>
  buildGraph(docs(), {
    baseUrl: "/docs/",
    rootLabel: "docs",
    fields: [{ name: "version", type: "number" }],
    graphDepth: "paragraph",
    ...overrides,
  } as never);

describe("parseMarkdownTree", () => {
  it("extracts the H1 title and nests headings", () => {
    const tree = parseMarkdownTree("# Title\n\nintro text\n\n## One\n\ntext a\n\n### Deep\n\ntext b\n");
    expect(tree.title).toBe("Title");
    expect(tree.preamble).toHaveLength(1);
    expect(tree.headings).toHaveLength(1);
    expect(tree.headings[0].level).toBe(2);
    expect(tree.headings[0].text).toBe("One");
    expect(tree.headings[0].children).toHaveLength(1);
    expect(tree.headings[0].children[0].text).toBe("Deep");
  });

  it("degrades extra H1s to level 2", () => {
    const tree = parseMarkdownTree("# Title\n\n## Real\n\n# Another\n");
    expect(tree.headings.map((heading) => [heading.level, heading.text])).toEqual([
      [2, "Real"],
      [2, "Another"],
    ]);
  });

  it("ignores headings inside code fences but keeps their text", () => {
    const tree = parseMarkdownTree(
      "# Title\n\n## Real\n\n```md\n## not a heading\n# neither\n```\n",
    );
    expect(tree.headings).toHaveLength(1);
    const block = tree.headings[0].blocks[0];
    expect(block.text).toContain("## not a heading");
  });

  it("attaches blocks to their owning heading", () => {
    const tree = parseMarkdownTree("# T\n\n## A\n\nfirst\n\n## B\n\nsecond\n");
    expect(tree.headings[0].blocks).toHaveLength(1);
    expect(tree.headings[0].blocks[0].text).toBe("first");
    expect(tree.headings[1].blocks[0].text).toBe("second");
  });
});

describe("buildGraph", () => {
  it("builds a root → document → heading → section → paragraph hierarchy", () => {
    const graph = build();
    const byType = <T extends OkfNode["type"]>(type: T) =>
      graph.nodes.filter((node): node is Extract<OkfNode, { type: T }> => node.type === type);
    expect(byType("root")).toHaveLength(1);
    expect(byType("document")).toHaveLength(4); // includes the empty doc
    expect(byType("heading").map((node) => node.text)).toEqual(["Payment Terms", "Exceptions"]);
    expect(byType("paragraph").map((node) => node.text)).toContain(
      "Invoices are due within 30 days.",
    );
    expect(graph.generator).toBe(GRAPH_GENERATOR);
  });

  it("normalizes node terms through the pipeline", () => {
    const graph = build();
    const paragraph = graph.nodes.find(
      (node) => node.type === "paragraph" && node.text.startsWith("Invoices"),
    ) as { terms: string[] };
    expect(paragraph.terms).toContain("invoic");
    expect(paragraph.terms).toContain("dai"); // days → dai
    expect(paragraph.terms).not.toContain("the");
    expect(paragraph.terms).not.toContain("30");
  });

  it("derives file terms from the path and title", () => {
    const graph = build();
    const document = graph.nodes.find(
      (node): node is Extract<OkfNode, { type: "document" }> => node.type === "document" && node.path === "guides/payments.md",
    ) as {
      terms: string[];
      title?: string;
      url?: string;
    };
    expect(document.terms).toContain("payment");
    expect(document.terms).toContain("guid");
    expect(document.title).toBe("Payments Guide");
    expect(document.url).toBe("/docs/guides/payments");
  });

  it("edges intra-corpus links and skips external ones", () => {
    const graph = build();
    const links = graph.edges.filter((edge) => edge.type === "links_to");
    expect(links).toHaveLength(2);
    const md = links.find((edge) => edge.via?.includes("refunds"))!;
    expect(md.anchor).toBe("windows");
    expect(md.via).toBe("../refunds.md#windows");
  });

  it("coerces front-matter attrs per field specs", () => {
    const graph = build();
    const document = graph.nodes.find(
      (node): node is Extract<OkfNode, { type: "document" }> => node.type === "document" && node.path === "guides/payments.md",
    ) as {
      attrs?: Record<string, unknown>;
    };
    expect(document.attrs?.version).toBe(2);
    expect(document.attrs?.title).toBe("Payments Guide");
  });

  it("caps depth at section with --graph-depth section", () => {
    const graph = build({ graphDepth: "section" });
    const paragraphs = graph.nodes.filter((node) => node.type === "paragraph");
    expect(paragraphs).toHaveLength(0);
    const sections = graph.nodes.filter((node) => node.type === "section");
    expect(sections.length).toBeGreaterThan(0);
    const leaf = sections.find((node) => (node as { text?: string }).text?.includes("Net terms"));
    expect((leaf as { text?: string }).text).toContain("Net terms");
  });

  it("skips the pipeline with normalize: false", () => {
    const graph = build({ normalize: false });
    const paragraph = graph.nodes.find(
      (node) => node.type === "paragraph" && String(node.text).startsWith("Invoices"),
    ) as { terms: string[] };
    expect(paragraph.terms).toContain("invoices"); // raw, unstemmed
    expect(paragraph.terms).not.toContain("dai");
  });
});

describe("bundleFromOkf", () => {
  it("projects one row per paragraph leaf with layered terms", () => {
    const bundle = bundleFromOkf(build());
    expect(bundle.version).toBe(2);
    const rows = bundle.rows.filter((row) => row.path === "guides/payments.md");
    expect(rows).toHaveLength(3);

    const deep = rows.find((row) => row.text.startsWith("Handle every failure"))!;
    expect(deep.headingTerms).toContain("error"); // "Exceptions" canonicalized
    expect(deep.sectionTerms.split(" ").length).toBeGreaterThan(0);
    expect(deep.paragraphTerms).toContain("error"); // failure → error
    expect(deep.paragraphTerms).not.toContain("failure");
    expect(deep.crumbs.split(CRUMB_SEPARATOR)).toEqual([
      "Payments Guide",
      "Payment Terms",
      "Exceptions",
    ]);
    expect(deep.url).toBe("/docs/guides/payments#exceptions");
    expect(deep.fileTerms).toContain("payment");
  });

  it("copies declared custom fields and skips arrays", () => {
    const bundle = bundleFromOkf(build(), {
      fields: [{ name: "version", type: "number" }],
    });
    const row = bundle.rows.find((item) => item.path === "guides/payments.md")!;
    expect(row.version).toBe(2);
    expect(row.tags).toBeUndefined();
  });

  it("emits no rows for the empty document", () => {
    const bundle = bundleFromOkf(build());
    expect(bundle.rows.filter((row) => row.path === "empty.md")).toHaveLength(0);
  });

  it("embeds the pipeline handshake meta", () => {
    const bundle = bundleFromOkf(build(), {
      meta: buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS),
    });
    expect(bundle.meta?.pipeline).toBe("kiara-normalize/1");
    expect(bundle.meta?.stopwords.length).toBeGreaterThan(0);
  });

  it("keeps section leaves as rows on depth-capped graphs", () => {
    const bundle = bundleFromOkf(build({ graphDepth: "section" }));
    const rows = bundle.rows.filter((row) => row.path === "guides/payments.md");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.paragraphTerms.length > 0)).toBe(true);
  });
});