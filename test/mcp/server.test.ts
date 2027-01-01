import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createKiaraMcpServer, MCP_SERVER_VERSION } from "../../src/mcp/server.js";

const packageVersion = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;

const PAYMENTS_MD = `---
title: Payments Guide
---

# Payments Guide

Pay with a credit card or bank transfer.

Payments fail when the card is expired.

## Errors

An exception occurs when the request times out.
`;

const SHIPPING_MD = `---
title: Shipping Policy
---

# Shipping Policy

We ship worldwide within five business days.

Tracking numbers are emailed after dispatch.
`;

let root: string | undefined;
const roots: string[] = [];

function makeDocsRoot(): string {
  root = mkdtempSync(join(tmpdir(), "kiara-mcp-test-"));
  roots.push(root);
  const docs = join(root, "docs");
  mkdirSync(docs, { recursive: true });
  writeFileSync(join(docs, "payments.md"), PAYMENTS_MD);
  writeFileSync(join(docs, "shipping.md"), SHIPPING_MD);
  return docs;
}

afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

/** Spin up the server in-process and connect it to a client over memory. */
async function connectServer(target: string, extra: Record<string, unknown> = {}) {
  const server = await createKiaraMcpServer({ target, cwd: root, semantic: false, ...extra });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function parsePayload(result: CallToolResult): any {
  expect(result.isError).toBeUndefined();
  return JSON.parse((result.content?.[0] as { type: "text"; text: string }).text);
}

describe("kiara mcp server", () => {
  it("reports the package version", async () => {
    expect(MCP_SERVER_VERSION).toBe(packageVersion);
    const client = await connectServer(makeDocsRoot());
    expect(client.getServerVersion()).toMatchObject({ name: "kiara-mcp", version: packageVersion });
    await client.close();
  });

  it("throws for a missing target", async () => {
    await expect(createKiaraMcpServer({ target: "./no-such-dir" })).rejects.toThrow(
      /target not found/,
    );
  });

  it("excludes paths relative to the docs directory along with the export directory", async () => {
    const docs = makeDocsRoot();
    mkdirSync(join(docs, "drafts"));
    writeFileSync(join(docs, "drafts", "draft.md"), "# A draft\n\nReference material.\n");
    mkdirSync(join(docs, "generated"));
    writeFileSync(join(docs, "generated", "index.md"), "---\nx-kiara-generated: true\n---\n");
    writeFileSync(join(docs, "generated", "previous.md"), "# Previous export\n\nReference material.\n");
    const client = await connectServer("docs", {
      exclude: ["drafts", "./shipping.md"],
      okfOut: "docs/generated",
    });

    try {
      const result = await client.callTool({ name: "list_documents", arguments: {} });
      expect(parsePayload(result as CallToolResult).documents.map((doc: { path: string }) => doc.path))
        .toEqual(["payments.md"]);
    } finally {
      await client.close();
    }
  });

  it("indexes a docs directory and answers searches", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "get_document",
      "list_documents",
      "refresh_index",
      "search",
    ]);

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "payments", content: "full" } })) as CallToolResult,
    );
    expect(search.query).toBe("payments");
    expect(search.results.length).toBeGreaterThan(0);
    expect(search.results[0].filename).toBe("payments.md");
    expect(Array.isArray(search.results[0].paragraphMatch)).toBe(true);
    expect(search.results[0].paragraphMatch.length).toBeGreaterThan(0);
    expect(search.results[0].fileContent).toContain("credit card");
    expect(search.results[0].title).toBe("Payments Guide");

    // Nothing is written to disk unless --okf-out is given.
    expect(existsSync(join(root!, "knowledge"))).toBe(false);
  });

  it("search returns small passages with line numbers by default", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "credit card" } })) as CallToolResult,
    );
    expect(search.results[0].fileContent).toBeUndefined();
    expect(search.results[0].paragraphMatch.length).toBeGreaterThan(0);
    expect(search.results[0].matchLines.length).toBe(search.results[0].paragraphMatch.length);
    expect(typeof search.results[0].matchLines[0]).toBe("number");
  });

  it("groups matched paragraphs per file with the whole file content", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);

    // "failure" normalizes to the fail/failure/failed synonym group →
    // matches "Payments fail when the card is expired."
    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "failure", limit: 3, content: "full" } })) as CallToolResult,
    );
    expect(search.results.length).toBeGreaterThan(0);
    const hit = search.results.find((r: any) => r.filename === "payments.md");
    expect(hit).toBeDefined();
    expect(hit.paragraphMatch.length).toBeGreaterThan(0);
    expect(hit.fileContent).toContain("expired");
  });

  it("returns the default top-5 limit for broad queries", async () => {
    const docs = makeDocsRoot();
    // A doc set of 6 files so the 5-cap is observable.
    for (let i = 0; i < 6; i++) {
      writeFileSync(join(docs, `doc-${i}.md`), `# Doc ${i}\n\nUnique token zebra${i} and payments.\n`);
    }
    const client = await connectServer(docs);
    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "payments" } })) as CallToolResult,
    );
    expect(search.results.length).toBeLessThanOrEqual(5);
    expect(search.results.length).toBeGreaterThan(0);
  });

  it("lists documents with paths, titles and paragraphs", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);
    const payload = parsePayload((await client.callTool({ name: "list_documents", arguments: {} })) as CallToolResult);
    const paths = payload.documents.map((doc: any) => doc.path).sort();
    expect(paths).toEqual(["payments.md", "shipping.md"]);
    const payments = payload.documents.find((doc: any) => doc.path === "payments.md");
    expect(payments.title).toBe("Payments Guide");
    expect(payments.paragraphs.join(" ")).toContain("bank transfer");
  });

  it("gets a document and fails loudly for unknown paths", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);

    const got = parsePayload(
      (await client.callTool({ name: "get_document", arguments: { path: "payments.md" } })) as CallToolResult,
    );
    expect(got.filename).toBe("payments.md");
    expect(got.fileContent).toContain("bank transfer");

    const missing = (await client.callTool({
      name: "get_document",
      arguments: { path: "nope.md" },
    })) as CallToolResult;
    expect(missing.isError).toBe(true);
    expect((missing.content?.[0] as any).text).toContain("document not found");
  });

  it("writes an OKF bundle with okfOut and serves it as a bundle", async () => {
    const docs = makeDocsRoot();
    const log: string[] = [];
    await connectServer(docs, { okfOut: "knowledge", log: (message: string) => log.push(message) });
    const bundleDir = join(root!, "knowledge");
    expect(readFileSync(join(bundleDir, "index.md"), "utf8")).toContain('okf_version: "0.3"');
    const concept = readFileSync(join(bundleDir, "payments.md"), "utf8");
    expect(concept).toMatch(/^---\ntitle: Payments Guide\ntype: Document\n/);
    expect(log.some((line) => line.includes("wrote OKF bundle"))).toBe(true);

    const client = await connectServer(bundleDir);
    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "tracking", content: "full" } })) as CallToolResult,
    );
    expect(search.results[0]?.filename ?? "").toBe("shipping.md");
    expect(search.results[0].type).toBe("Document");
    // fileContent is the concept file itself, front matter included.
    expect(search.results[0].fileContent).toContain("type: Document");

    const listed = parsePayload((await client.callTool({ name: "list_documents", arguments: {} })) as CallToolResult);
    expect(listed.documents.map((doc: any) => doc.path).sort()).toEqual(["payments.md", "shipping.md"]);
  });

  it("refuses okfOut when the target is already an OKF bundle", async () => {
    const docs = makeDocsRoot();
    await connectServer(docs, { okfOut: "bundle-a" });
    await expect(
      createKiaraMcpServer({ target: join(root!, "bundle-a"), cwd: root, okfOut: "bundle-b" }),
    ).rejects.toThrow(/already an OKF bundle/);
  });

  it("explains the move away from .okf.json graph files", async () => {
    makeDocsRoot();
    const legacy = join(root!, "knowledge-graph.okf.json");
    writeFileSync(legacy, "{}");
    await expect(createKiaraMcpServer({ target: legacy })).rejects.toThrow(/directory bundle/);
  });

  it("caps fileContent with maxFileChars in docs mode", async () => {
    const docs = makeDocsRoot();
    // 120 chars keeps the front matter + H1 + first paragraph intact, so the
    // doc still has a searchable leaf row while the cap is observable.
    const client = await connectServer(docs, { maxFileChars: 120 });

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "payments", content: "full" } })) as CallToolResult,
    );
    expect(search.results.length).toBeGreaterThan(0);
    expect(search.results[0].fileContent.length).toBeLessThanOrEqual(120);

    const doc = parsePayload(
      (await client.callTool({ name: "get_document", arguments: { path: "payments.md" } })) as CallToolResult,
    );
    expect(doc.fileContent.length).toBeLessThanOrEqual(120);
  });

  it("includes leaf-section text in list_documents at section depth", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs, { graphDepth: "section" });
    const payload = parsePayload((await client.callTool({ name: "list_documents", arguments: {} })) as CallToolResult);
    const payments = payload.documents.find((doc: any) => doc.path === "payments.md");
    expect(payments.paragraphs.length).toBeGreaterThan(0);
    expect(payments.paragraphs.join(" ")).toContain("credit card");
  });

  it("expands the row pool when one file crowds out the requested file count", async () => {
    const docs = makeDocsRoot();
    // Three files × three distinct matching paragraphs: with a 2-row pool the
    // first pass can group at most 2 files, so the widened retry must recover
    // all three (each file keeps ≥2 of its 3 rows in any top-8 slice).
    for (const name of ["alpha-a.md", "alpha-b.md", "alpha-c.md"]) {
      const letter = name.at(-2);
      writeFileSync(
        join(docs, name),
        `---\ntitle: Alpha ${letter?.toUpperCase()}\n---\n\n# Alpha ${letter?.toUpperCase()}\n\n` +
          [`alpha notes part one for ${letter}`, `alpha notes part two for ${letter}`, `alpha notes part three for ${letter}`]
            .map((text) => `${text}.\n`)
            .join("\n"),
      );
    }
    const client = await connectServer(docs, { rowPool: 2 });

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "alpha", limit: 5 } })) as CallToolResult,
    );
    expect(search.results.length).toBe(3);
    for (const hit of search.results) {
      expect(hit.paragraphMatch.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("honors raw-token indexing with normalize: false", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs, { normalize: false });
    // With the pipeline off, "failure" no longer maps to "fail" — the
    // payments doc should not surface for the synonym-only query.
    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "failure" } })) as CallToolResult,
    );
    expect(search.results.find((r: any) => r.filename === "payments.md")).toBeUndefined();
  });

  it("re-ranks question-like queries with a custom embedder", async () => {
    const docs = makeDocsRoot();
    const letters = async (texts: readonly string[]) =>
      texts.map((text) => {
        const v = new Float32Array(26);
        for (const ch of text.toLowerCase()) {
          const code = ch.charCodeAt(0) - 97;
          if (code >= 0 && code < 26) v[code] += 1;
        }
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
    const client = await connectServer(docs, { semantic: true, embedder: letters, waitForSemantic: true });
    const search = parsePayload(
      (await client.callTool({
        name: "search",
        arguments: { query: "how do I pay with a credit card" },
      })) as CallToolResult,
    );
    expect(search.results.length).toBeGreaterThan(0);
  });

  it("rejects non-OKF file targets", async () => {
    await expect(createKiaraMcpServer({ target: join(root!, "docs", "payments.md") })).rejects.toThrow(
      /unsupported target/,
    );
  });

  it("picks up added, edited and deleted documents on refresh", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);

    writeFileSync(join(docs, "fresh.md"), "# Fresh Topic\n\nA uniqrefreshtoken paragraph.\n");
    writeFileSync(
      join(docs, "payments.md"),
      PAYMENTS_MD + "\nRefunds now support instant transfers.\n",
    );
    rmSync(join(docs, "shipping.md"));

    const before = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "uniqrefreshtoken" } })) as CallToolResult,
    );
    expect(before.results.find((hit: any) => hit.filename === "fresh.md")).toBeUndefined();

    const refreshed = parsePayload((await client.callTool({ name: "refresh_index", arguments: {} })) as CallToolResult);
    expect(refreshed).toEqual({ documents: 2, added: 1, updated: 1, removed: 1 });

    const after = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "uniqrefreshtoken" } })) as CallToolResult,
    );
    expect(after.results.find((hit: any) => hit.filename === "fresh.md")).toBeDefined();
    const edited = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "instant transfers" } })) as CallToolResult,
    );
    expect(edited.results.find((hit: any) => hit.filename === "payments.md")).toBeDefined();

    const listed = parsePayload((await client.callTool({ name: "list_documents", arguments: {} })) as CallToolResult);
    const paths = listed.documents.map((doc: any) => doc.path);
    expect(paths).toContain("fresh.md");
    expect(paths).not.toContain("shipping.md");
  });

  it("keeps the old index when the docs folder disappears", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);
    rmSync(docs, { recursive: true, force: true });

    const refreshed = (await client.callTool({ name: "refresh_index", arguments: {} })) as CallToolResult;
    expect(refreshed.isError).toBe(true);
    expect((refreshed.content?.[0] as any).text).toContain("still using the previous index");

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "credit card" } })) as CallToolResult,
    );
    expect(search.results[0].filename).toBe("payments.md");
  });

  it("keeps the old index when the docs folder is emptied", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);
    rmSync(join(docs, "payments.md"));
    rmSync(join(docs, "shipping.md"));

    const refreshed = (await client.callTool({ name: "refresh_index", arguments: {} })) as CallToolResult;
    expect(refreshed.isError).toBe(true);
    expect((refreshed.content?.[0] as any).text).toContain("still using the previous index");

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "credit card" } })) as CallToolResult,
    );
    expect(search.results[0].filename).toBe("payments.md");
  });

  it("serves two concurrent refreshes", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs);
    writeFileSync(join(docs, "extra.md"), "# Extra\n\nAn extra concurrent doc.\n");

    const results = await Promise.all([
      client.callTool({ name: "refresh_index", arguments: {} }),
      client.callTool({ name: "refresh_index", arguments: {} }),
    ]);
    for (const result of results as CallToolResult[]) {
      expect(result.isError).toBeUndefined();
      const summary = JSON.parse((result.content?.[0] as { type: "text"; text: string }).text);
      expect(summary.documents).toBe(3);
    }
  });

  it("does not rewrite the OKF bundle on refresh", async () => {
    const docs = makeDocsRoot();
    const client = await connectServer(docs, { okfOut: "knowledge" });
    const bundleDir = join(root!, "knowledge");
    const before = readFileSync(join(bundleDir, "payments.md"), "utf8");

    writeFileSync(join(docs, "payments.md"), PAYMENTS_MD + "\nA brand new edited paragraph.\n");
    const refreshed = parsePayload((await client.callTool({ name: "refresh_index", arguments: {} })) as CallToolResult);
    expect(refreshed.updated).toBe(1);

    const after = readFileSync(join(bundleDir, "payments.md"), "utf8");
    expect(after).toBe(before);
    expect(after).not.toContain("brand new edited paragraph");
  });

  it("reports correct MDX line numbers for matches below imports", async () => {
    const docs = makeDocsRoot();
    writeFileSync(
      join(docs, "guide.mdx"),
      [
        "import Tabs from '@theme/Tabs';",
        "import TabItem from '@theme/TabItem';",
        "",
        "# Guide",
        "",
        "A unique mdxlinetoken paragraph lives here.",
        "",
        "Another paragraph follows.",
      ].join("\n"),
    );
    const client = await connectServer(docs);

    const search = parsePayload(
      (await client.callTool({ name: "search", arguments: { query: "mdxlinetoken" } })) as CallToolResult,
    );
    expect(search.results[0].filename).toBe("guide.mdx");
    // "A unique mdxlinetoken paragraph lives here." is line 6 of the file.
    expect(search.results[0].matchLines[0]).toBe(6);
  });
});