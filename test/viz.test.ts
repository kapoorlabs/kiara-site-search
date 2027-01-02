import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildVizData, fileImageLoader, renderGraphHtml, renderVizPage } from "../src/viz/render.js";
import { loadKnowledgeSource } from "../src/okf/source.js";
import { buildModel, daysBefore, degreeOf, filterFacets, neighbourhood, visibleIds, withNeighbours } from "../src/viz/client/model.js";
import { plainText } from "../src/viz/client/search.js";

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

  it("renders explicit {#id} heading anchors without the brace text", () => {
    const data = buildVizData(
      [{ path: "guides/install.md", content: "# Install\n\n## Install it {#get-it}\n\nRun the installer.\n" }],
      { title: "Test docs" },
    );
    const html = data.nodes[0].html;
    expect(html).toContain('<h2 id="get-it">Install it</h2>');
    expect(html).not.toContain("{#get-it}");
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

  it("dates each file by its last git commit, even through symlinked temp dirs", () => {
    const dir = tempDir({ "a.md": "# A\n" });
    const git = (args: string[], date?: string) =>
      execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
      });
    git(["init", "-q"]);
    git(["add", "a.md"]);
    git(["commit", "-qm", "a"], "2020-01-02T12:00:00Z");
    writeFileSync(join(dir, "b.md"), "# B\n");
    git(["add", "b.md"]);
    git(["commit", "-qm", "b"], "2021-03-04T12:00:00Z");
    const out = join(dir, "graph.html");
    execFileSync(process.execPath, [CLI, dir, "-o", out], { encoding: "utf8" });
    const html = readFileSync(out, "utf8");
    expect(html).toContain('"updated":"2020-01-02"');
    expect(html).toContain('"updated":"2021-03-04"');
  });
});

describe("images and diagrams", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

  it("inlines local images as data URIs and leaves remote or oversized ones alone", () => {
    const root = tempDir({ "img/logo.png": "", "guides/shot.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>" });
    writeFileSync(join(root, "img/logo.png"), PNG);
    const docs = [
      {
        path: "guides/a.md",
        content: "![logo](../img/logo.png) ![abs](/img/logo.png) ![s](shot.svg) ![r](https://x.dev/a.png) ![m](missing.png)",
      },
      { path: "b.html", content: "<body><img src='img/logo.png' alt=x></body>" },
    ];
    const data = buildVizData(docs, { loadImage: fileImageLoader(root) });
    const a = data.nodes.find((n) => n.id === "guides/a.md")!.html;
    expect(a.match(/src="data:image\/png;base64,/g)).toHaveLength(2);
    expect(a).toContain('src="data:image/svg+xml;base64,');
    expect(a).toContain('src="https://x.dev/a.png"');
    expect(a).toContain('src="missing.png"');
    expect(data.nodes.find((n) => n.id === "b.html")!.html).toContain('src="data:image/png;base64,');

    const capped = buildVizData(docs, { loadImage: fileImageLoader(root, { maxBytes: 10 }) });
    expect(capped.nodes.find((n) => n.id === "guides/a.md")!.html).not.toContain("data:image/png");
  });

  it("marks Mermaid diagrams and embeds the runtime only when needed", () => {
    const docs = [
      { path: "flow.md", content: "# Flow\n\n```mermaid\ngraph TD; A-->B\n```\n" },
      { path: "plain.md", content: "# Plain\n\n```js\nlet a = 1;\n```\n" },
    ];
    const data = buildVizData(docs);
    const flow = data.nodes.find((n) => n.id === "flow.md")!;
    expect(flow.diagrams).toBe(true);
    expect(flow.html).toContain('<pre class="mermaid">graph TD; A--&gt;B');
    expect(data.nodes.find((n) => n.id === "plain.md")!.diagrams).toBeUndefined();

    const withDiagrams = renderVizPage(data, { mermaidScript: "window.MERMAID_STUB=1</script>" });
    expect(withDiagrams).toContain("atob(");
    expect(withDiagrams).not.toContain("MERMAID_STUB=1</script>");
    expect(renderGraphHtml([docs[1]!])).not.toContain("__KIARA_MERMAID__");
    expect(renderGraphHtml([docs[1]!]).length).toBeLessThan(450_000);
    expect(renderGraphHtml(docs).length).toBeGreaterThan(1_000_000);
  });

  it("ships viewer scripts that parse", () => {
    const page = renderVizPage(buildVizData(DOCS), { mermaidScript: "window.stub = 1;" });
    const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(scripts.length).toBe(2);
    for (const script of scripts) expect(() => new Function(script)).not.toThrow();
    expect(page).not.toContain("window.stub");
    expect(page).not.toMatch(/__KIARA_[A-Z_]+__/);
    expect(page.match(/<title>([^<]*)</)![1]).toBe("Docs graph");
    expect(page).toContain("@font-face");
  });
});

describe("reader enrichments", () => {
  it("embeds a full-text search index keyed by file path", () => {
    const data = buildVizData(DOCS);
    expect(data.search).toBeDefined();
    expect(data.search!.version).toBe(2);
    const paths = new Set(data.search!.rows.map((row) => row.path));
    expect(paths).toContain("guides/payments.md");
    expect(buildVizData(DOCS, { search: false }).search).toBeUndefined();
  });

  it("turns Obsidian callouts into styled boxes", () => {
    const data = buildVizData([
      { path: "c.md", content: "# C\n\n> [!warning] Mind the gap\n> Body **text**.\n\n> plain quote\n" },
    ]);
    const html = data.nodes[0]!.html;
    expect(html).toContain('<div class="callout callout-warning" role="note"><p class="callout-title">Mind the gap</p>');
    expect(html).toContain("<strong>text</strong>");
    expect(html).toContain("<blockquote>\n<p>plain quote</p>");
  });

  it("syntax-highlights fenced code but leaves Mermaid alone", () => {
    const data = buildVizData([
      { path: "h.md", content: "# H\n\n```ts\nconst a = \"<b>\";\n```\n\n```mermaid\ngraph TD; A-->B\n```\n" },
    ]);
    const html = data.nodes[0]!.html;
    expect(html).toContain('<code class="hljs language-ts"><span class="hljs-keyword">const</span>');
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain('<pre class="mermaid">');
  });
});

describe("search snippets", () => {
  it("read as prose, not Markdown", () => {
    const text = plainText(
      "| Option | Default |\n|---|---|\n| `enabled` | `true` |\n\n> [!note] Good\n> Body **bold** [link](x.md)\n- [x] Done",
    );
    expect(text).toBe("Option · Default · enabled · true · Good Body bold link Done");
    expect(plainText("Call it:\n\n```ts\nawait refunds.create()\n```\n\nThen wait.")).toBe("Call it: Then wait.");
    expect(plainText("```ts\nawait refunds.create()\n```")).toBe("await refunds.create()");
  });
});

describe("search graph filter", () => {
  const star = (spokes: number) =>
    buildModel(
      buildVizData([
        { path: "hub.md", content: `# Hub\n\n${Array.from({ length: spokes }, (_, i) => `[s${i}](s${i}.md)`).join(" ")}` },
        ...Array.from({ length: spokes }, (_, i) => ({ path: `s${i}.md`, content: `# S${i}` })),
      ], { search: false }),
    );

  it("adds a bounded number of linked files as context", () => {
    expect(withNeighbours(star(5), ["hub.md"]).size).toBe(6);
    expect(withNeighbours(star(40), ["hub.md"]).size).toBe(13);
  });

  it("drops context entirely for broad queries", () => {
    const model = star(40);
    const many = Array.from({ length: 30 }, (_, i) => `s${i}.md`);
    expect([...withNeighbours(model, many)].sort()).toEqual([...many].sort());
  });
});

describe("filter data", () => {
  const docs = [
    {
      path: "guide/a.md",
      content: [
        "# A",
        "[ok](b.md) [gone](missing.md) [gone again](./sub/nope.html#x) [site](/docs/elsewhere/)",
        "[web](https://example.com/x.md) [up](../../outside.md) [pic](img.png) [here](#top)",
      ].join("\n"),
    },
    { path: "guide/b.md", content: "# B\n[a](a.md)" },
  ];

  it("lists only relative doc links that point at missing files", () => {
    const data = buildVizData(docs, { search: false });
    const a = data.nodes.find((n) => n.id === "guide/a.md")!;
    expect(a.broken).toEqual(["./sub/nope.html#x", "missing.md"]);
    expect(data.nodes.find((n) => n.id === "guide/b.md")!.broken).toBeUndefined();
  });

  it("stores the last-changed date from the modified option", () => {
    const data = buildVizData(docs, {
      search: false,
      modified: (path) => (path === "guide/a.md" ? "2026-12-01" : undefined),
    });
    expect(data.nodes.find((n) => n.id === "guide/a.md")!.updated).toBe("2026-12-01");
    expect(data.nodes.find((n) => n.id === "guide/b.md")!.updated).toBeUndefined();
  });
});

describe("viewer filters", () => {
  const node = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: id,
    group: id.split("/")[0],
    format: "markdown" as const,
    html: "",
    ...extra,
  });
  // a -> b -> c -> d, e alone
  const model = buildModel({
    title: "t",
    nodes: [
      node("x/a", { meta: { kind: "concept", reviewers: "ann, bob" }, updated: "2026-01-10" }),
      node("x/b", { meta: { kind: "concept" }, updated: "2026-03-01", broken: ["gone.md"] }),
      node("y/c", { meta: { kind: "task" }, updated: "2026-02-01" }),
      node("y/d", { meta: { kind: "concept, task" } }),
      node("z/e"),
    ],
    edges: [
      { from: "x/a", to: "x/b", labels: [] },
      { from: "x/b", to: "y/c", labels: [] },
      { from: "y/c", to: "y/d", labels: [] },
    ],
  } as never);
  const ids = (set: Set<string> | null) => (set ? [...set].sort() : null);

  it("returns null when nothing narrows the graph", () => {
    expect(visibleIds(model, {})).toBeNull();
    expect(visibleIds(model, { minLinks: 0, field: { name: "kind", values: new Set() } })).toBeNull();
  });

  it("focuses on a file and its 1- or 2-hop neighbourhood, both directions", () => {
    expect(ids(neighbourhood(model, "y/c", 1))).toEqual(["x/b", "y/c", "y/d"]);
    expect(ids(visibleIds(model, { focus: { id: "y/c", hops: 2 } }))).toEqual(["x/a", "x/b", "y/c", "y/d"]);
  });

  it("filters by minimum links, linked-only and folders", () => {
    expect(degreeOf(model.byId.get("x/b")!)).toBe(2);
    expect(ids(visibleIds(model, { minLinks: 2 }))).toEqual(["x/b", "y/c"]);
    expect(ids(visibleIds(model, { linkedOnly: true, hiddenGroups: new Set(["y"]) }))).toEqual(["x/a", "x/b"]);
  });

  it("filters by front-matter values, change date and broken links", () => {
    expect(ids(visibleIds(model, { field: { name: "kind", values: new Set(["task"]) } }))).toEqual(["y/c", "y/d"]);
    expect(ids(visibleIds(model, { changedSince: "2026-02-01" }))).toEqual(["x/b", "y/c"]);
    expect(ids(visibleIds(model, { brokenOnly: true }))).toEqual(["x/b"]);
  });

  it("composes filters with search (AND)", () => {
    const search = new Set(["x/a"]);
    expect(ids(visibleIds(model, { search }))).toEqual(["x/a", "x/b"]);
    expect(ids(visibleIds(model, { search, brokenOnly: true }))).toEqual(["x/b"]);
  });

  it("detects useful facets and skips near-unique fields", () => {
    const facets = filterFacets(model);
    expect(facets.maxLinks).toBe(2);
    expect(facets.brokenFiles).toBe(1);
    expect(facets.newest).toBe("2026-03-01");
    expect(facets.fields.map((f) => f.name)).toEqual(["kind"]);
    expect(facets.fields[0].values[0]).toEqual(["concept", 3]);
    expect(daysBefore("2026-03-01", 30)).toBe("2026-01-30");
  });

  it("reports no date facet when every file has the same date", () => {
    const same = buildModel({
      title: "t",
      nodes: [node("a/1", { updated: "2026-01-01" }), node("a/2", { updated: "2026-01-01" })],
      edges: [],
    } as never);
    expect(filterFacets(same).newest).toBeNull();
  });
});
