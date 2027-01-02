import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { htmlTitle, htmlToText } from "../src/html.js";
import { indexDocuments, loadSiteDocuments, toUrl } from "../src/indexer.js";
import { blankMdxEsm, markdownToSections, parseFrontMatter, slugify } from "../src/markdown.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "kiara-indexer-test-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const DOC = `---
title: Payments Guide
category: billing
tags: payments, invoices
version: "2.0"
---

# Payments Guide

Intro paragraph about payments and invoices.

## Payment terms

We accept bank transfer and cards. Payment terms are net 30.

## Refunds

Refunds take five business days.
`;

describe("markdown parsing", () => {
  it("parses front matter and strips it from the body", () => {
    const { frontMatter, body } = parseFrontMatter(DOC);
    expect(frontMatter.title).toBe("Payments Guide");
    expect(frontMatter.category).toBe("billing");
    expect(frontMatter.tags).toBe("payments, invoices");
    expect(body).not.toContain("---");
    expect(body).toContain("net 30");
  });

  it("splits sections on h2 headings", () => {
    const { body } = parseFrontMatter(DOC);
    const sections = markdownToSections(body);
    expect(sections).toHaveLength(3);
    expect(sections[0].heading).toBe("");
    expect(sections[0].text).toContain("Intro paragraph");
    expect(sections[1].heading).toBe("Payment terms");
    expect(sections[1].text).toContain("net 30");
  });

  it("slugifies headings into URL anchors", () => {
    expect(slugify("Payment terms!")).toBe("payment-terms");
  });
});

describe("indexDocuments", () => {
  const bundle = indexDocuments(
    [{ path: "guide/payments.md", content: DOC }],
    { baseUrl: "/docs/", fields: [{ name: "version", type: "text" }] },
  );

  it("creates one row per section with structured metadata", () => {
    expect(bundle.rows).toHaveLength(3);
    expect(bundle.rows[0].title).toBe("Payments Guide");
    expect(bundle.rows[0].category).toBe("billing");
    expect(bundle.rows[0].tags).toBe("payments, invoices");
    expect(bundle.fields).toEqual([{ name: "version", type: "text" }]);
  });

  it("builds page URLs with base URL and section anchors", () => {
    expect(bundle.rows[0].url).toBe("/docs/guide/payments");
    expect(bundle.rows[1].url).toBe("/docs/guide/payments#payment-terms");
    expect(bundle.rows[1].section).toBe("Payment terms");
  });

  it("carries declared front-matter fields on rows", () => {
    const row = bundle.rows[1] as Record<string, unknown>;
    expect(row.version).toBe("2.0");
  });

  it("falls back to the h1 title when front matter is missing", () => {
    const bare = indexDocuments([{ path: "x/intro.md", content: "# Hello\n\nWorld body." }]);
    expect(bare.rows[0].title).toBe("Hello");
    expect(bare.rows[0].url).toBe("x/intro");
  });

  it("indexes html pages as a single row", () => {
    const htmlBundle = indexDocuments([
      {
        path: "pages/api.html",
        content:
          "<html><head><title>API</title></head><body><p>REST endpoints and webhooks</p></body></html>",
      },
    ]);
    expect(htmlBundle.rows).toHaveLength(1);
    expect(htmlBundle.rows[0].title).toBe("API");
    expect(htmlBundle.rows[0].text).toContain("REST endpoints");
    expect(htmlBundle.rows[0].url).toBe("pages/api");
  });
});

describe("html helpers", () => {
  it("extracts the title and strips tags", () => {
    const html = "<html><head><title>Docs</title></head><body><h1>Hi</h1><p>Body</p></body></html>";
    expect(htmlTitle(html)).toBe("Docs");
    expect(htmlToText(html)).toBe("Hi Body");
  });
});
describe("mdx", () => {
  it("loads .mdx files and builds extensionless urls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kiara-mdx-"));
    try {
      writeFileSync(join(dir, "install.mdx"), "# Install\n\nRun the frobnicator.\n");
      const documents = await loadSiteDocuments(dir);
      expect(documents.map((document) => document.path)).toEqual(["install.mdx"]);
      const bundle = indexDocuments(documents);
      expect(bundle.rows[0].url).toBe("install");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("mdx loading", () => {
  it("loadSiteDocuments reads .mdx files and blanks top-level imports, keeping line count", async () => {
    const content = `import Tabs from '@theme/Tabs';\n\n# Setup\n\nRun the installer.\n`;
    const dir = tempDir({ "guide/setup.mdx": content });
    const documents = await loadSiteDocuments(dir);
    const mdx = documents.find((doc) => doc.path === "guide/setup.mdx");
    expect(mdx).toBeDefined();
    expect(mdx!.content).not.toContain("import Tabs from '@theme/Tabs';");
    expect(mdx!.content.split("\n")).toHaveLength(content.split("\n").length);
  });

  it("blankMdxEsm blanks multi-line export blocks but keeps fenced and prose lines", () => {
    const content = [
      "export const meta = {",
      "  title: \"Meta\",",
      "};",
      "",
      "# Title",
      "",
      "```js",
      "import x from \"y\";",
      "```",
      "",
      "A paragraph about modules.",
      "import statements are covered here.",
    ].join("\n");
    const blanked = blankMdxEsm(content);
    const lines = blanked.split("\n");
    expect(lines).toHaveLength(content.split("\n").length);
    expect(lines[0]).toBe("");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe("");
    expect(lines[7]).toBe("import x from \"y\";");
    expect(lines[10]).toBe("A paragraph about modules.");
    expect(lines[11]).toBe("import statements are covered here.");
  });

  it("toUrl maps .mdx paths to extensionless URLs", () => {
    expect(toUrl("guide/setup.mdx", "/docs/")).toBe("/docs/guide/setup");
  });
});

describe("toUrl base URLs", () => {
  it("keeps full URLs, accepts bare slashes, and leaves relative paths alone", () => {
    expect(toUrl("guide/setup.md", "https://example.com/docs/")).toBe("https://example.com/docs/guide/setup");
    expect(toUrl("guide/setup.md", "/")).toBe("/guide/setup");
    expect(toUrl("guide/setup.md", "/docs/")).toBe("/docs/guide/setup");
    expect(toUrl("guide/setup.md", "")).toBe("guide/setup");
  });
});
