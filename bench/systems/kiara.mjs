import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createKiaraMcpServer } from "../../dist/mcp/server.js";

const CLI = new URL("../../dist/mcp/cli.js", import.meta.url).pathname;
const CACHE_DIR = new URL("../.cache/semantic/", import.meta.url).pathname;

function parse(result, relevantPaths) {
  const text = result.content?.[0]?.text ?? "";
  let payload;
  try { payload = JSON.parse(text); } catch { return { ranked: [], payloadChars: text.length, rel2Text: false }; }
  const hits = payload.results ?? [];
  const ranked = hits.map((h) => String(h.filename).replace(/^\.?\//, ""));
  return { ranked, payloadChars: text.length };
}

/** mode: "memory" | "stdio" | "lexical" (in-memory, keyword index only: no embedding model). */
export function kiaraSystem(mode) {
  const lexical = mode === "lexical";
  let client, server;
  return {
    name: mode === "memory" ? "kiara" : lexical ? "kiara-lexical" : "kiara-stdio",
    async setup(ds) {
      // Pre-warm the semantic vector cache (untimed): measured startup is the warm-cache start.
      if (!lexical) {
        const w0 = performance.now();
        const warm = await createKiaraMcpServer({ target: ds.docsDir, log: () => {}, semanticCacheDir: CACHE_DIR, waitForSemantic: true });
        await warm.close();
        console.error("semantic prewarm ms", Math.round(performance.now() - w0));
      }
      const t0 = performance.now();
      client = new Client({ name: "bench", version: "1" });
      if (mode !== "stdio") {
        server = await createKiaraMcpServer({ target: ds.docsDir, log: () => {}, semanticCacheDir: CACHE_DIR, semantic: !lexical });
        const [a, b] = InMemoryTransport.createLinkedPair();
        await server.connect(a);
        await client.connect(b);
      } else {
        await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, ds.docsDir, "--semantic-cache", CACHE_DIR], stderr: "ignore" }));
      }
      // Ready = first search answered (includes any lazy warm-up).
      await client.callTool({ name: "search", arguments: { query: "warmup", limit: 1 } });
      return { startupMs: performance.now() - t0 };
    },
    async search(text, limit) {
      const r = await client.callTool({ name: "search", arguments: { query: text, limit } });
      return { ...parse(r), raw: r.content?.[0]?.text ?? "" };
    },
    async close() { await client.close(); if (server) await server.close(); },
  };
}
