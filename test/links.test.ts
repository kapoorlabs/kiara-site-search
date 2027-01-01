import { describe, expect, it } from "vitest";
import {
  extractHtmlLinks,
  extractMarkdownLinks,
  resolveLink,
  type RawLink,
} from "../src/graph/links.js";

const corpus = new Set([
  "index.md",
  "guide/payments.md",
  "guide/refunds.md",
  "guide/setup.html",
  "reference/api.md",
  "guide/sub/index.md",
  "guide/my payments.md",
  "workloads/pods.md",
  "workloads/controllers/_index.md",
]);

function kind(href: string, kind: RawLink["kind"] = "markdown-inline"): RawLink {
  return { href, kind };
}

describe("extractMarkdownLinks", () => {
  it("extracts inline links", () => {
    const md = "See [the payments guide](guide/payments.md) and [setup](guide/setup.html).";
    expect(extractMarkdownLinks(md)).toEqual([kind("guide/payments.md"), kind("guide/setup.html")]);
  });

  it("extracts reference-style links", () => {
    const md = "See [the guide][payments].\n\n[payments]: guide/payments.md";
    expect(extractMarkdownLinks(md)).toEqual([kind("guide/payments.md", "markdown-reference")]);
  });

  it("ignores images", () => {
    expect(extractMarkdownLinks("![logo](assets/logo.png)")).toEqual([]);
  });

  it("supports link titles and angle-free forms", () => {
    const md = '[a](guide/payments.md "Payments")';
    expect(extractMarkdownLinks(md)).toEqual([kind("guide/payments.md")]);
  });
});

describe("extractHtmlLinks", () => {
  it("extracts href values with double, single and bare quotes", () => {
    const html = '<a href="a.md">a</a><a href=\'b.md\'>b</a><a href=c.md>c</a>';
    expect(extractHtmlLinks(html).map((link) => link.href)).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("ignores anchors without href", () => {
    expect(extractHtmlLinks("<a name=\"top\">top</a>")).toEqual([]);
  });
});

describe("resolveLink", () => {
  it("resolves Hugo extensionless and _index links", () => {
    expect(resolveLink("/workloads/pods/", "index.md", corpus)).toEqual({ path: "workloads/pods.md" });
    expect(resolveLink("/workloads/controllers/", "index.md", corpus)).toEqual({
      path: "workloads/controllers/_index.md",
    });
  });

  it("drops leading site segments from /-rooted links", () => {
    expect(resolveLink("/docs/concepts/workloads/pods/#phase", "index.md", corpus)).toEqual({
      path: "workloads/pods.md",
      anchor: "phase",
    });
    expect(resolveLink("/docs/nowhere/missing/", "index.md", corpus)).toBeNull();
  });

  it("resolves extensionless Docusaurus links to .mdx files", () => {
    const mdx = new Set(["intro.mdx", "guides/install.mdx", "guides/index.mdx"]);
    expect(resolveLink("./guides/install", "intro.mdx", mdx)).toEqual({ path: "guides/install.mdx" });
    expect(resolveLink("guides/", "intro.mdx", mdx)).toEqual({ path: "guides/index.mdx" });
  });

  it("does not strip segments from relative links", () => {
    expect(resolveLink("docs/workloads/pods.md", "index.md", corpus)).toBeNull();
  });

  it("resolves a plain relative path", () => {
    expect(resolveLink("payments.md", "guide/index.md", corpus)).toEqual({ path: "guide/payments.md" });
  });

  it("resolves ./ and ../ forms", () => {
    expect(resolveLink("./refunds.md", "guide/index.md", corpus)).toEqual({ path: "guide/refunds.md" });
    expect(resolveLink("../reference/api.md", "guide/payments.md", corpus)).toEqual({
      path: "reference/api.md",
    });
  });

  it("swaps .html to .md", () => {
    expect(resolveLink("refunds.html", "guide/index.md", corpus)).toEqual({ path: "guide/refunds.md" });
  });

  it("prefers the exact path over the .md swap", () => {
    expect(resolveLink("setup.html", "guide/payments.md", corpus)).toEqual({ path: "guide/setup.html" });
  });

  it("resolves a directory link to its index document", () => {
    expect(resolveLink("sub/", "guide/payments.md", corpus)).toEqual({ path: "guide/sub/index.md" });
  });

  it("keeps the fragment as a separate anchor", () => {
    expect(resolveLink("payments.md#windows", "guide/index.md", corpus)).toEqual({
      path: "guide/payments.md",
      anchor: "windows",
    });
  });

  it("decodes percent-encoded hrefs", () => {
    expect(resolveLink("my%20payments.md", "guide/index.md", corpus)).toEqual({ path: "guide/my payments.md" });
  });

  it("returns null for external and anchor-only links", () => {
    expect(resolveLink("https://example.com/x.md", "guide/index.md", corpus)).toBeNull();
    expect(resolveLink("mailto:x@example.com", "guide/index.md", corpus)).toBeNull();
    expect(resolveLink("//cdn.example.com/x.md", "guide/index.md", corpus)).toBeNull();
    expect(resolveLink("#windows", "guide/index.md", corpus)).toBeNull();
  });

  it("resolves /-rooted links from the corpus root (OKF §6)", () => {
    expect(resolveLink("/guide/payments.md", "guide/index.md", corpus)).toEqual({ path: "guide/payments.md" });
  });

  it("treats links that climb above the root as external", () => {
    expect(resolveLink("../../guide/payments.md", "guide/index.md", corpus)).toBeNull();
  });

  it("returns null for self-links, with or without a fragment", () => {
    expect(resolveLink("payments.md", "guide/payments.md", corpus)).toBeNull();
    expect(resolveLink("payments.md#intro", "guide/payments.md", corpus)).toBeNull();
  });

  it("returns null for missing targets (no phantom edges)", () => {
    expect(resolveLink("ghost.md", "guide/index.md", corpus)).toBeNull();
  });
});

describe("resolveLink with mdx corpus", () => {
  const mdxCorpus = new Set([
    "index.md",
    "guide/index.mdx",
    "guide/setup.mdx",
  ]);

  it("resolves an extensionless link to an .mdx document", () => {
    expect(resolveLink("./setup", "guide/index.mdx", mdxCorpus)).toEqual({ path: "guide/setup.mdx" });
  });

  it("resolves a directory link to an .mdx index", () => {
    expect(resolveLink("/guide/", "index.md", mdxCorpus)).toEqual({ path: "guide/index.mdx" });
  });

  it("swaps .html to .mdx", () => {
    expect(resolveLink("setup.html", "guide/index.mdx", mdxCorpus)).toEqual({ path: "guide/setup.mdx" });
  });

  it("prefers .md over .mdx when both exist", () => {
    const both = new Set([...mdxCorpus, "guide/setup.md"]);
    expect(resolveLink("./setup", "guide/index.mdx", both)).toEqual({ path: "guide/setup.md" });
  });
});