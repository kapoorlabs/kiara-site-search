import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseFrontMatterBlock, withFrontMatter } from "../src/okf/frontmatter.js";
import { detectOkfBundle, readOkfBundle } from "../src/okf/reader.js";
import { htmlDocumentToMarkdown, planOkfBundle, writeOkfBundle } from "../src/okf/writer.js";
import { buildGraph } from "../src/graph/builder.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "kiara-okf-test-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** Modelled on the OKF v0.3 Appendix A worked example. */
const FINANCE_BUNDLE = {
  "index.md": `---
okf_version: "0.3"
title: Acme finance
description: Income-statement metrics and their sanctioned computations.
license: CC-BY-4.0
---

# Metrics

* [Income statement (fiscal year)](metrics/income-statement.md) - Headline figures.
`,
  "metrics/income-statement.md": `---
type: Metric
title: Income statement (fiscal year)
description: Headline income-statement figures for a fiscal year.
tags: [finance, income-statement]
status: stable
generated: { by: reference_agent/gemini-2.5-pro, at: "2026-06-20T22:53:05Z" }
sources:
  - id: fpa-handbook
    resource: https://wiki.acme/finance/fpa-handbook
---

# Definition
The income statement reports [revenue](../computations/revenue.md) for a fiscal year.
`,
  "computations/revenue.md": `---
type: Attested Computation
title: Revenue for fiscal year
description: Recognized revenue for a fiscal year.
executor:
  resource: /references/skills/run-on-bq.md
---

# Query

Revenue is summed from the orders table.
`,
  "references/skills/run-on-bq.md": `---
type: Skill
title: Run on BigQuery
---

Run SQL on BigQuery and return the job id.
`,
  "computations/log.md": "# Log\n\n## 2026-05-22\n* **Creation**: revenue\n",
  "README.md": "# Finance bundle\n",
  "notes/draft.md": "# Draft without front matter\n",
  "references/attesters/sql-equality.py": "print('ok')\n",
  ".git/HEAD": "ref: refs/heads/main\n",
};

describe("front matter", () => {
  it("parses YAML 1.2 mappings with nested values", () => {
    const { data, body, strict } = parseFrontMatterBlock(FINANCE_BUNDLE["metrics/income-statement.md"]);
    expect(strict).toBe(true);
    expect(data?.tags).toEqual(["finance", "income-statement"]);
    expect((data?.generated as Record<string, unknown>).by).toBe("reference_agent/gemini-2.5-pro");
    expect(body.trimStart()).toMatch(/^# Definition/);
  });

  it("reads invalid YAML loosely and warns", () => {
    const result = parseFrontMatterBlock("---\ntitle: Retries: the basics\ntags: [a, b]\n---\nBody\n");
    expect(result.warning).toMatch(/not valid YAML/);
    expect(result.data).toEqual({ title: "Retries: the basics", tags: ["a", "b"] });
    expect(result.body).toBe("Body\n");
  });

  it("returns null data without a block", () => {
    expect(parseFrontMatterBlock("# Title\n").data).toBeNull();
  });

  it("adds keys without re-serializing existing ones", () => {
    const original = "---\n# keep this comment\ntitle:   'Spaced'\n---\n\nBody\n";
    const updated = withFrontMatter(original, { type: "Document" });
    expect(updated).toBe("---\n# keep this comment\ntitle:   'Spaced'\ntype: Document\n---\n\nBody\n");
  });

  it("rebuilds the block instead of duplicating an empty key", () => {
    const updated = withFrontMatter("---\ntype: \"\"\ntitle: A\n---\nBody\n", { type: "Document" });
    expect(parseFrontMatterBlock(updated).data).toEqual({ type: "Document", title: "A" });
    expect(updated.match(/^type:/gm)).toHaveLength(1);
  });
});

describe("OKF reader", () => {
  it("reads concepts and bundle metadata, skipping reserved and non-concept files", async () => {
    const bundle = await readOkfBundle(tempDir(FINANCE_BUNDLE));
    expect(bundle.meta).toMatchObject({ okfVersion: "0.3", title: "Acme finance", license: "CC-BY-4.0" });
    expect(bundle.concepts.map((concept) => concept.path)).toEqual([
      "computations/revenue.md",
      "metrics/income-statement.md",
      "references/skills/run-on-bq.md",
    ]);
    expect(bundle.warnings).toEqual(["notes/draft.md: skipped, not a concept (no front matter `type`)"]);
  });

  it("does not follow symbolic links out of the bundle root", async () => {
    const outside = tempDir({ "secret.md": "---\ntype: Secret\n---\nhidden\n" });
    const root = tempDir(FINANCE_BUNDLE);
    symlinkSync(join(outside, "secret.md"), join(root, "secret.md"));
    const bundle = await readOkfBundle(root);
    expect(bundle.concepts.some((concept) => concept.path === "secret.md")).toBe(false);
    expect(bundle.warnings.some((warning) => warning.startsWith("secret.md: skipped"))).toBe(true);
  });

  it("detects bundles by okf_version or by structure", async () => {
    expect(await detectOkfBundle(tempDir(FINANCE_BUNDLE))).toBe(true);
    expect(await detectOkfBundle(tempDir({ "a.md": "---\ntype: Note\n---\nA\n", "README.md": "# R\n" }))).toBe(true);
    expect(await detectOkfBundle(tempDir({ "a.md": "---\ntype: Note\n---\nA\n", "b.md": "# Plain doc\n" }))).toBe(false);
    expect(await detectOkfBundle(tempDir({ "a.md": "---\ntype: Note\n---\nA\n", "b.html": "<p>x</p>" }))).toBe(false);
    expect(await detectOkfBundle(tempDir({}))).toBe(false);
  });

  it("does not detect a folder with an .mdx file as a bundle", async () => {
    expect(
      await detectOkfBundle(tempDir({ "a.md": "---\ntype: Note\n---\nA\n", "b.mdx": "# Plain doc\n" })),
    ).toBe(false);
  });

  it("turns body links and path fields into graph edges", async () => {
    const bundle = await readOkfBundle(tempDir(FINANCE_BUNDLE));
    const graph = buildGraph(bundle.concepts);
    const pathOf = new Map(
      graph.nodes.flatMap((node) => (node.type === "document" ? [[node.id, node.path] as const] : [])),
    );
    const links = graph.edges
      .filter((edge) => edge.type === "links_to")
      .map((edge) => `${pathOf.get(edge.from)} -> ${pathOf.get(edge.to)}`);
    expect(links).toContain("metrics/income-statement.md -> computations/revenue.md");
    expect(links).toContain("computations/revenue.md -> references/skills/run-on-bq.md");
    const metric = graph.nodes.find((node) => node.type === "document" && node.path === "metrics/income-statement.md");
    expect(metric?.type === "document" && metric.attrs).toMatchObject({
      type: "Metric",
      tags: ["finance", "income-statement"],
      status: "stable",
    });
  });
});

describe("OKF writer", () => {
  const docs = [
    { path: "index.md", content: "# Home\n\nWelcome. See the [guide](guide/setup.md) and [log](log.md).\n" },
    { path: "log.md", content: "# Release log\n\nNotes.\n" },
    {
      path: "guide/setup.md",
      content: "---\ntitle: Setup\ntags: [start]\n---\n\nInstall it. Back [home](../index.md), [api](/api/My%20Ref.html#auth).\n\n```md\n[not a link](../index.md)\n```\n",
    },
    {
      path: "api/My Ref.html",
      content: "<html><head><title>API reference</title></head><body><nav>menu</nav><main><h1>API</h1><p>Use <code>token</code> to <a href=\"../guide/setup.md\">set up</a>.</p><ul><li>One</li><li>Two</li></ul></main></body></html>",
    },
  ];

  it("maps paths, adds front matter, rewrites links and writes index files", () => {
    const plan = planOkfBundle(docs, { title: "Demo docs" });
    expect([...plan.pathMap]).toEqual([
      ["api/My Ref.html", "api/My Ref.md"],
      ["guide/setup.md", "guide/setup.md"],
      ["index.md", "overview.md"],
      ["log.md", "changelog.md"],
    ]);
    expect([...plan.files.keys()]).toEqual([
      "api/My Ref.md",
      "api/index.md",
      "changelog.md",
      "guide/index.md",
      "guide/setup.md",
      "index.md",
      "overview.md",
    ]);

    const overview = plan.files.get("overview.md")!;
    expect(overview).toMatch(/^---\ntype: Document\ntitle: Home\ndescription: Welcome\. See the guide and log\.\nx-kiara-source: index\.md\n---\n/);
    expect(overview).toContain("[guide](guide/setup.md)");
    expect(overview).toContain("[log](changelog.md)");

    const setup = plan.files.get("guide/setup.md")!;
    expect(setup.startsWith("---\ntitle: Setup\ntags: [start]\ntype: Document\n")).toBe(true);
    expect(setup).toContain("[home](../overview.md)");
    expect(setup).toContain("[api](../api/My%20Ref.md#auth)");
    expect(setup).toContain("[not a link](../index.md)"); // code fences untouched

    const api = plan.files.get("api/My Ref.md")!;
    expect(api).toContain("title: API reference");
    expect(api).toContain("# API\n\nUse `token` to [set up](../guide/setup.md).\n\n- One\n- Two\n");
    expect(api).not.toContain("menu");

    const root = plan.files.get("index.md")!;
    expect(root).toMatch(/^---\nokf_version: "0\.3"\ntitle: Demo docs\nx-kiara-generated: true\n---\n/);
    expect(root).toContain("* [Home](overview.md) - Welcome. See the guide and log.");
    expect(root).toContain("* [Api](api/index.md) - 1 document");
    expect(plan.files.get("api/index.md")).toContain("* [API reference](My%20Ref.md)");
    expect(plan.files.get("api/index.md")).not.toMatch(/^---/);
  });

  it("strips inline Markdown from generated descriptions but keeps identifiers", () => {
    const plan = planOkfBundle([{ path: "a.md", content: "# A\n\nSet **max_retry_count** via `cfg` and _see_ [docs](b.md).\n" }]);
    expect(plan.files.get("a.md")).toContain("description: Set max_retry_count via cfg and see docs.");
  });

  it("writes .mdx documents as .md concepts", () => {
    const plan = planOkfBundle([
      { path: "guide/setup.mdx", content: "---\ntitle: Setup\n---\n\nInstall it.\n" },
    ]);
    expect([...plan.pathMap]).toEqual([["guide/setup.mdx", "guide/setup.md"]]);
    expect([...plan.files.keys()]).toEqual(["guide/index.md", "guide/setup.md", "index.md"]);
    expect(plan.files.get("guide/setup.md")).toContain("Install it.");
  });

  it("is deterministic", () => {
    expect([...planOkfBundle(docs).files]).toEqual([...planOkfBundle(docs).files]);
  });

  it("writes a bundle the reader reads back", async () => {
    const out = join(tempDir(), "knowledge");
    const result = await writeOkfBundle(docs, out, { title: "Demo docs" });
    expect(result.conceptCount).toBe(4);
    const bundle = await readOkfBundle(out);
    expect(bundle.meta.title).toBe("Demo docs");
    expect(bundle.concepts).toHaveLength(4);
    expect(bundle.warnings).toEqual([]);
    expect(await detectOkfBundle(out)).toBe(true);
  });

  it("regenerates its own output but keeps the root front matter", async () => {
    const out = join(tempDir(), "knowledge");
    await writeOkfBundle(docs, out);
    const index = join(out, "index.md");
    writeFileSync(index, readFileSync(index, "utf8").replace("title: Knowledge", "title: Curated\nlicense: MIT"));
    writeFileSync(join(out, "stale.md"), "---\ntype: Old\n---\n");
    await writeOkfBundle(docs.slice(0, 2), out);
    const regenerated = readFileSync(index, "utf8");
    expect(regenerated).toContain("title: Curated\nlicense: MIT");
    expect(() => readFileSync(join(out, "stale.md"))).toThrow();
  });

  it("refuses to overwrite foreign directories or the source docs", async () => {
    const foreign = tempDir({ "notes.md": "# mine\n" });
    await expect(writeOkfBundle(docs, foreign)).rejects.toThrow(/refusing to overwrite/);
    const source = tempDir();
    await expect(writeOkfBundle(docs, source, { sourceDir: source })).rejects.toThrow(/contains the source docs/);
  });

  it("converts nested HTML blocks without losing text", () => {
    const markdown = htmlDocumentToMarkdown("<body><ul><li><p>Step one</p></li></ul><blockquote><p>Note &amp; tip</p></blockquote><pre><code>a &lt; b</code></pre></body>");
    expect(markdown).toBe("- Step one\n\n> Note & tip\n\n```\na < b\n```\n");
  });
});
