import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chunkDocument, createSemanticIndex, type Embedder } from "../src/semantic.js";

/** Deterministic fake: normalised a–z letter counts (26 dims). */
function letterVector(text: string): Float32Array {
  const v = new Float32Array(26);
  for (const ch of text.toLowerCase()) {
    const code = ch.charCodeAt(0) - 97;
    if (code >= 0 && code < 26) v[code] += 1;
  }
  const norm = Math.hypot(...v) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

const fake: Embedder = async (texts) => texts.map(letterVector);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("chunkDocument", () => {
  it("prefixes title and path words, keeps short docs in one chunk", () => {
    const chunks = chunkDocument(
      "guides/run-pods.md",
      "---\ntitle: Run pods\n---\n# Running pods\n\nPara one.\n\nPara two.",
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0].startsWith("Running pods\nguides run pods\n")).toBe(true);
    expect(chunks[0]).toContain("Para one.");
    expect(chunks[0]).toContain("Para two.");
  });

  it("splits long docs into bounded chunks", () => {
    const para = "x".repeat(100);
    const content = "# Long\n\n" + Array.from({ length: 60 }, () => para).join("\n\n");
    const prefix = "Long\nlong\n";
    const chunks = chunkDocument("long.md", content, 300);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(300 + prefix.length + 200);
  });

  it("caps the chunk count with maxChunks", () => {
    const para = "y".repeat(100);
    const content = "# Long\n\n" + Array.from({ length: 60 }, () => para).join("\n\n");
    expect(chunkDocument("long.md", content, 300, 2)).toHaveLength(2);
  });
});

describe("createSemanticIndex", () => {
  const docs = [
    { path: "a.md", content: "# Alpha\n\naaaa" },
    { path: "b.md", content: "# Bee\n\nbbbb" },
  ];

  it("embeds documents and scores files by max chunk cosine", async () => {
    const idx = await createSemanticIndex(docs, { embed: fake, cacheFile: null });
    expect(await idx.whenReady).toBe(true);
    expect(idx.ready).toBe(true);
    const cosine = await idx.cosineByFile("bbbb", ["a.md", "b.md"]);
    expect(cosine).not.toBeNull();
    expect(cosine!.get("b.md")!).toBeGreaterThan(cosine!.get("a.md")!);
  });

  it("round-trips vectors through the cache", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kiara-sem-"));
    dirs.push(dir);
    const calls: ("query" | "passage")[] = [];
    const counting: Embedder = async (texts, kind) => {
      calls.push(kind);
      return texts.map(letterVector);
    };
    const first = await createSemanticIndex(docs, { embed: counting, cacheFile: join(dir, "c") });
    expect(await first.whenReady).toBe(true);
    expect(calls).toContain("passage");

    calls.length = 0;
    const second = await createSemanticIndex(docs, { embed: counting, cacheFile: join(dir, "c") });
    expect(second.ready).toBe(true);
    expect(await second.whenReady).toBe(true);
    expect(calls).not.toContain("passage");
  });

  it("reuses seeded vectors and embeds only the changed document", async () => {
    const first = await createSemanticIndex(docs, { embed: fake, cacheFile: null });
    expect(await first.whenReady).toBe(true);
    expect(first.vectors().size).toBe(2);

    const passages: string[] = [];
    const kinds: ("query" | "passage")[] = [];
    const counting: Embedder = async (texts, kind) => {
      kinds.push(kind);
      if (kind === "passage") passages.push(...texts);
      return texts.map(letterVector);
    };
    const changed = [{ path: "a.md", content: "# Alpha\n\nnew content entirely" }, docs[1]];
    const second = await createSemanticIndex(changed, { embed: counting, cacheFile: null, seed: first.vectors() });
    expect(await second.whenReady).toBe(true);
    expect(kinds).toContain("passage");
    // Only the changed document's chunk was embedded as a passage.
    expect(passages).toHaveLength(1);
    expect(passages[0]).toContain("new content entirely");
    expect(passages).not.toContain("bbbb");
  });
});
