import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildVizData, renderGraphHtml } from "../src/viz/render.js";
import { loadKnowledgeSource } from "../src/okf/source.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "kiara-viz-test-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const DOCS = [
  {
    path: "guides/start.md",
    content: "---\ntitle: Getting started\n---\n\n# Ignored h1\n\nRead [the payments guide](payments.md#refunds) or [Stripe](https://stripe.com).\n",
  },
  { path: "guides/payments.md", content: "# Payments\n\n## Refunds\n\nSee [`guides/start.md`](start.md).\n" },
  {
    path: "pages/about.html",
    content: "<html><head><title>About us</title></head><body><p>Back to <a href=\"../guides/start.md\">start</a></p></body></html>",
  },
];

describe("buildVizData", () => {
  const data = buildVizData(DOCS, { title: "Test docs" });
  const node = (id: string) => data.nodes.find((n) => n.id === id)!;

  it("creates one node per file, grouped by top-level folder", () => {
    expect(data.title).toBe("Test docs");
    expect(data.nodes.map((n) => n.id)).toEqual(["guides/payments.md", "guides/start.md", "pages/about.html"]);
    expect(node("guides/start.md")).toMatchObject({ title: "Getting started", group: "guides", format: "markdown" });
    expect(node("pages/about.html")).toMatchObject({ title: "About us", format: "html" });
    expect(node("guides/payments.md").title).toBe("Payments");
  });

  it("labels edges with link text and falls back to 'links to' for path-like text", () => {
    const edges = Object.fromEntries(data.edges.map((e) => [`${e.from} -> ${e.to}`, e.labels]));
    expect(edges["guides/start.md -> guides/payments.md"]).toEqual(["the payments guide"]);
    expect(edges["guides/payments.md -> guides/start.md"]).toEqual(["links to"]);
    expect(edges["pages/about.html -> guides/start.md"]).toEqual(["start"]);
    expect(data.edges).toHaveLength(3);
  });

  it("renders Markdown, annotates in-corpus links, and ids headings", () => {
    const start = node("guides/start.md");
    expect(start.html).toContain('data-kiara-path="guides/payments.md"');
    expect(start.html).toContain('data-kiara-anchor="refunds"');
    expect(start.html).not.toMatch(/href="https:\/\/stripe\.com"[^>]*data-kiara-path/);
    expect(start.meta).toMatchObject({ title: "Getting started" });
    expect(node("guides/payments.md").html).toContain('<h2 id="refunds">');
    expect(node("pages/about.html").html).not.toContain("<head>");
  });

  it("labels front-matter relationships", () => {
    const okf = buildVizData([
      { path: "metrics/new.md", content: "---\ntype: Metric\ntitle: New\nsources:\n  - resource: /tables/orders.md\n---\nBody\n" },
      { path: "metrics/old.md", content: "---\ntype: Metric\ntitle: Old\nsuperseded_by: new.md\n---\nBody\n" },
      { path: "tables/orders.md", content: "---\ntype: Table\ntitle: Orders\n---\nBody\n" },
    ]);
    const labels = Object.fromEntries(okf.edges.map((e) => [`${e.from} -> ${e.to}`, e.labels]));
    expect(labels["metrics/old.md -> metrics/new.md"]).toEqual(["superseded by"]);
    expect(labels["metrics/new.md -> tables/orders.md"]).toEqual(["source"]);
  });
});

describe("renderGraphHtml", () => {
  it("produces a self-contained page that content cannot break out of", () => {
    const html = renderGraphHtml(
      [{ path: "evil.md", content: "# </script><script>alert(1)</script>\n\n$& $' text" }],
      { title: "<Docs> & co" },
    );
    expect(html).toContain("<title>&lt;Docs&gt; &amp; co</title>");
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("\\u003c/script>");
    expect(html).toContain("$&amp; $&#39; text");
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href="http/);
  });
});

describe("kiara-viz with an OKF bundle", () => {
  it("visualizes bundle concepts loaded via loadKnowledgeSource", async () => {
    const dir = tempDir({
      "index.md": "---\nokf_version: \"0.3\"\ntitle: Bundle\n---\n\n* [Revenue](metrics/revenue.md)\n",
      "metrics/revenue.md": "---\ntype: Metric\ntitle: Revenue\n---\nSee [orders](../tables/orders.md).\n",
      "tables/orders.md": "---\ntype: Table\ntitle: Orders\n---\nRows.\n",
    });
    const source = await loadKnowledgeSource(dir);
    const data = buildVizData(source.documents);
    expect(data.nodes.map((n) => n.title)).toEqual(expect.arrayContaining(["Revenue", "Orders"]));
    expect(data.edges).toContainEqual({ from: "metrics/revenue.md", to: "tables/orders.md", labels: ["orders"] });
  });
});

const CLI = join(__dirname, "..", "dist", "viz", "cli.js");
describe.skipIf(!existsSync(CLI))("kiara-viz CLI", () => {
  it("writes a single HTML file", () => {
    const dir = tempDir({ "a.md": "# A\n\n[B](b.md)\n", "b.md": "# B\n" });
    const out = join(dir, "graph.html");
    const stdout = execFileSync(process.execPath, [CLI, dir, "-o", out, "--title", "Mini"], { encoding: "utf8" });
    expect(stdout).toMatch(/2 files, 1 link/);
    const html = readFileSync(out, "utf8");
    expect(html).toContain("<title>Mini</title>");
    expect(html).toContain('"labels":["B"]');
  });
});
