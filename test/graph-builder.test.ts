import { describe, expect, it } from "vitest";
import { parseMarkdownTree } from "../src/graph/markdown-tree.js";
import { buildGraph, GRAPH_GENERATOR } from "../src/graph/builder.js";
import { bundleFromGraph, CRUMB_SEPARATOR } from "../src/graph/project.js";
import { buildPipelineMeta } from "../src/pipeline/normalize.js";
import { DEFAULT_STOPWORDS } from "../src/pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS } from "../src/pipeline/synonyms.js";
import type { IndexDocument } from "../src/indexer.js";
import type { KnowledgeGraph, GraphNode } from "../src/graph/model.js";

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

const build = (overrides: Record<string, unknown> = {}): KnowledgeGraph =>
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
  it("mines terms from fenced code while plain stays fence-free", () => {
    const documents: IndexDocument[] = [
      {
        path: "code.md",
        content: "# Code\n\nLook at the zebraquux below.\n\n```bash\ncurl --resolve quuxly\n```\n",
      },
    ];
    const graph = buildGraph(documents, { graphDepth: "paragraph" });
    const paragraph = graph.nodes.find(
      (node) => node.type === "paragraph" && node.text.includes("quuxly"),
    ) as { text: string; terms: string[] };
    expect(paragraph.terms).toContain("quuxly");
    const block = parseMarkdownTree(
      "Look at the zebraquux below.\n\n```bash\ncurl --resolve quuxly\n```\n",
    ).preamble[1];
    expect(block.text).toContain("quuxly");
    expect(block.plain).not.toContain("quuxly");
  });

  it("indexes HTML text outside p and li, one block per element", () => {
    const documents: IndexDocument[] = [
      {
        path: "page.html",
        content: `<html><body>
<h1>Page</h1>
<div>snorklewacker text in a div</div>
<pre>flimflamger text in a pre</pre>
<table><tr><td>cell one wobblecraft</td><td>cell two wobblecraft</td></tr></table>
</body></html>`,
      },
    ];
    const graph = buildGraph(documents, { graphDepth: "paragraph" });
    const paragraphs = graph.nodes
      .filter((node): node is Extract<GraphNode, { type: "paragraph" }> => node.type === "paragraph")
      .map((node) => node.text);
    expect(paragraphs.some((text) => text.includes("snorklewacker"))).toBe(true);
    expect(paragraphs.some((text) => text.includes("flimflamger"))).toBe(true);
    expect(paragraphs.filter((text) => text.includes("wobblecraft"))).toHaveLength(1);
  });

  it("builds a root → document → heading → section → paragraph hierarchy", () => {
    const graph = build();
    const byType = <T extends GraphNode["type"]>(type: T) =>
      graph.nodes.filter((node): node is Extract<GraphNode, { type: T }> => node.type === type);
    expect(byType("root")).toHaveLength(1);
    expect(byType("document")).toHaveLength(4); // includes the empty doc
    expect(byType("heading").map((node) => node.text)).toEqual(["Payment Terms", "Exceptions"]);
    expect(byType("paragraph").map((node) => node.text)).toContain(
      "Invoices are due within 30 days.",
    );
    expect(graph.generator).toBe(GRAPH_GENERATOR);
  });

  it("stores raw tokens in node terms (the pipeline applies at projection)", () => {
    const graph = build();
    const paragraph = graph.nodes.find(
      (node) => node.type === "paragraph" && node.text.startsWith("Invoices"),
    ) as { terms: string[] };
    expect(paragraph.terms).toContain("invoices"); // unstemmed
    expect(paragraph.terms).toContain("days");
    expect(paragraph.terms).not.toContain("invoic");
    expect(paragraph.terms).not.toContain("30"); // numbers still excluded
  });

  it("derives file terms from the path and title", () => {
    const graph = build();
    const document = graph.nodes.find(
      (node): node is Extract<GraphNode, { type: "document" }> => node.type === "document" && node.path === "guides/payments.md",
    ) as {
      terms: string[];
      title?: string;
      url?: string;
    };
    expect(document.terms).toContain("payments"); // raw, unstemmed
    expect(document.terms).toContain("guides");
    expect(document.terms).not.toContain("payment");
    expect(document.terms).not.toContain("guid");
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
      (node): node is Extract<GraphNode, { type: "document" }> => node.type === "document" && node.path === "guides/payments.md",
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
});

describe("heading anchors", () => {
  const anchorGraph = (content: string): KnowledgeGraph =>
    buildGraph([{ path: "doc.md", content }], { graphDepth: "paragraph" });

  const anchorsOf = (graph: KnowledgeGraph): string[] =>
    graph.nodes
      .filter((node): node is Extract<GraphNode, { type: "heading" }> => node.type === "heading")
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => (node as { anchor?: string }).anchor!);

  it("keeps non-English letters in anchors", () => {
    expect(anchorsOf(anchorGraph("# Title\n\n## Déploiement\n"))).toEqual(["déploiement"]);
    expect(anchorsOf(anchorGraph("# Title\n\n## 日本語\n"))).toEqual(["日本語"]);
  });

  it("uses explicit {#id} anchors and keeps the heading text", () => {
    const graph = anchorGraph("# Title\n\n## Install it {#get-it}\n");
    const heading = graph.nodes.find(
      (node): node is Extract<GraphNode, { type: "heading" }> => node.type === "heading",
    ) as { text: string; anchor?: string };
    expect(heading.text).toBe("Install it");
    expect(heading.anchor).toBe("get-it");
  });

  it("uses HTML id attributes as anchors", () => {
    const graph = buildGraph(
      [{ path: "doc.html", content: "<html><body><h1>Doc</h1><h2 id=\"auth-tokens\">Tokens</h2></body></html>" }],
      { graphDepth: "paragraph" },
    );
    const heading = graph.nodes.find(
      (node): node is Extract<GraphNode, { type: "heading" }> => node.type === "heading",
    ) as { anchor?: string };
    expect(heading.anchor).toBe("auth-tokens");
  });

  it("numbers duplicate anchors from -1 and reserves explicit ids", () => {
    expect(anchorsOf(anchorGraph("# Title\n\n## Flags\n\n## Flags\n"))).toEqual(["flags", "flags-1"]);
    expect(anchorsOf(anchorGraph("# Title\n\n## Setup\n\n## Other {#setup}\n"))).toEqual(["setup-1", "setup"]);
  });
});

describe("bundleFromGraph", () => {
  it("projects one row per paragraph leaf with layered terms", () => {
    const bundle = bundleFromGraph(build());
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
    const bundle = bundleFromGraph(build(), {
      fields: [{ name: "version", type: "number" }],
    });
    const row = bundle.rows.find((item) => item.path === "guides/payments.md")!;
    expect(row.version).toBe(2);
    expect(row.tags).toBeUndefined();
  });

  it("emits no rows for the empty document", () => {
    const bundle = bundleFromGraph(build());
    expect(bundle.rows.filter((row) => row.path === "empty.md")).toHaveLength(0);
  });

  it("embeds the pipeline handshake meta", () => {
    const bundle = bundleFromGraph(build(), {
      meta: buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS),
    });
    expect(bundle.meta?.pipeline).toBe("kiara-normalize/1");
    expect(bundle.meta?.stopwords.length).toBeGreaterThan(0);
  });

  it("keeps section leaves as rows on depth-capped graphs", () => {
    const bundle = bundleFromGraph(build({ graphDepth: "section" }));
    const rows = bundle.rows.filter((row) => row.path === "guides/payments.md");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.paragraphTerms.length > 0)).toBe(true);
  });
});