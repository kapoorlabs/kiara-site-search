import { describe, expect, it } from "vitest";
import { buildGraph, documentParagraphs } from "../src/graph/builder.js";
import { bundleFromGraph } from "../src/graph/project.js";
import { DEFAULT_STOPWORDS } from "../src/pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS } from "../src/pipeline/synonyms.js";
import { buildPipelineMeta } from "../src/pipeline/normalize.js";
import { createQueryCorrector } from "../src/pipeline/correct.js";
import { applyCorrections, createFileRanker } from "../src/ranker.js";
import type { SiteSearchBundleV2 } from "../src/types.js";

const META = buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS);
const DOCS = [
  { path: "pods.md", content: "# Pods\n\nA pod is the smallest deployable unit. Pods run containers.\n\n## Pod lifecycle\n\nPods move through phases.\n" },
  { path: "services.md", content: "# Services\n\nA service exposes pods on the network. Use a service to load balance traffic.\n" },
  { path: "storage.md", content: "# Volumes\n\nA volume mounts storage into a container. Persistent volumes outlive pods.\n" },
];
function ranker() {
  const graph = buildGraph(DOCS, { baseUrl: "/docs/" });
  const bundle = bundleFromGraph(graph, { meta: META }) as SiteSearchBundleV2;
  return createFileRanker(bundle, { documents: DOCS });
}

describe("createFileRanker", () => {
  it("ranks the file whose title matches first", () => {
    const r = ranker().rank("persistent volume storage");
    expect(r.files[0].path).toBe("storage.md");
    expect(r.files[0].passages.length).toBeGreaterThan(0);
  });
  it("returns at most `limit` files and nothing for an empty query", () => {
    const rk = ranker();
    expect(rk.rank("pods", 1).files).toHaveLength(1);
    expect(rk.rank("   ").files).toHaveLength(0);
  });
  it("forgives a one-edit typo", () => {
    const r = ranker().rank("servics network");
    expect(r.files[0].path).toBe("services.md");
  });
  it("drops question filler words when topical terms remain", () => {
    const r = ranker().rank("how do I make sure I use a volume");
    expect(r.files[0].path).toBe("storage.md");
  });
  it("blends an exact-surface channel so unfolded stems still rank the matching file", () => {
    const docs = [
      { path: "finalizers.md", content: "# Finalizers\nFinalizers keep an object Terminating and block deletion until cleanup finishes.\n" },
      { path: "final-stage.md", content: "# Final stage\nThe final stage will end. Final steps end and finish; the end is final.\n" },
    ];
    const graph = buildGraph(docs, { baseUrl: "/docs/" });
    const bundle = bundleFromGraph(graph, { meta: META }) as SiteSearchBundleV2;
    const r = createFileRanker(bundle, { documents: docs }).rank("finalizers terminating");
    expect(r.files[0].path).toBe("finalizers.md");
  });
});

describe("createFileRanker over a section-depth graph", () => {
  it("returns paragraph-sized passages through the paragraphs provider", () => {
    const docs = [
      ...DOCS,
      { path: "nodes.md", content: "# Nodes\n\nA node is a worker machine.\n\nThe kubelet reports node heartbeats.\n" },
    ];
    const graph = buildGraph(docs, { baseUrl: "/docs/", graphDepth: "section" });
    const bundle = bundleFromGraph(graph, { meta: META }) as SiteSearchBundleV2;
    const byPath = new Map(docs.map((d) => [d.path, d]));
    const rk = createFileRanker(bundle, { documents: docs, paragraphs: (p) => documentParagraphs(byPath.get(p)!) });
    const file = rk.rank("kubelet heartbeats").files[0];
    expect(file.path).toBe("nodes.md");
    expect(file.passages[0]).toEqual({ text: "The kubelet reports node heartbeats.", line: 5 });
  });
});

describe("rankWith", () => {
  it("keeps the lexical order when the rescorer returns null", async () => {
    const rk = ranker();
    const r = await rk.rankWith("pods", 2, async () => null);
    expect(r.files.map((f) => f.path)).toEqual(rk.rank("pods", 2).files.map((f) => f.path));
  });
  it("re-orders by the rescorer's scores", async () => {
    let last = "";
    const r = await ranker().rankWith("pods", 10, async (pool) => {
      expect(pool.length).toBeGreaterThan(1);
      last = pool[pool.length - 1].path;
      return new Map(pool.map((p, i) => [p.path, i]));
    });
    expect(r.files[0].path).toBe(last);
  });
  it("passes the typo-corrected query to the rescorer", async () => {
    let seen = "";
    await ranker().rankWith("netwrk service", 10, async (_pool, context) => {
      seen = context.correctedQuery;
      return null;
    });
    expect(seen).toContain("network");
  });
});

describe("applyCorrections", () => {
  it("replaces whole words case-insensitively", () => {
    expect(applyCorrections("Liveness prob restart", { prob: "probe" })).toBe("Liveness probe restart");
  });
});

describe("createQueryCorrector weight", () => {
  it("prefers the highest-weight in-vocabulary variant", () => {
    const vocab = new Set(["cat", "car"]);
    const norm = (w: string) => [w];
    const first = createQueryCorrector(vocab, norm).correct("cax", ["cax"]).terms;
    expect(first).toHaveLength(1);
    const weighted = createQueryCorrector(vocab, norm, (t) => (t === "car" ? 10 : 1)).correct("cax", ["cax"]).terms;
    expect(weighted).toEqual(["car"]);
  });
});
