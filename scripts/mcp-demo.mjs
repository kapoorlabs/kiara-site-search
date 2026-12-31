/**
 * End-to-end stdio smoke test for the kiara-mcp server:
 * builds a tiny docs corpus, launches `dist/mcp/cli.js` as a real subprocess,
 * and exercises all four tools over the MCP protocol.
 *
 * Usage: node scripts/mcp-demo.mjs   (run `npm run build` first)
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = mkdtempSync(join(tmpdir(), "kiara-mcp-demo-"));
const docs = join(root, "docs");
mkdirSync(docs, { recursive: true });
writeFileSync(join(docs, "payments.md"), `# Payments Guide

Pay with a credit card or bank transfer.
Payments fail when the card is expired.
`);
writeFileSync(join(docs, "shipping.md"), `# Shipping Policy

We ship worldwide within five business days.
Tracking numbers are emailed after dispatch.
`);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(import.meta.dirname, "..", "dist", "mcp", "cli.js"), docs],
});
const client = new Client({ name: "kiara-mcp-demo", version: "0.3.0" });
await client.connect(transport);

try {
  const tools = await client.listTools();
  console.log("tools:", tools.tools.map((t) => t.name).join(", "), "\n");

  const search = await client.callTool({ name: "search", arguments: { query: "payment failure" } });
  console.log("search 'payment failure':");
  console.log(search.content[0].text, "\n");

  const list = await client.callTool({ name: "list_documents", arguments: {} });
  console.log("list_documents:");
  console.log(list.content[0].text, "\n");

  const doc = await client.callTool({ name: "get_document", arguments: { path: "payments.md" } });
  console.log("get_document payments.md:");
  console.log(doc.content[0].text, "\n");

  writeFileSync(join(docs, "returns.md"), `# Returns Policy

Returns are accepted within thirty days of purchase.
Refunds are issued to the original payment method.
`);
  const refreshed = await client.callTool({ name: "refresh_index", arguments: {} });
  console.log("refresh_index:");
  console.log(refreshed.content[0].text);
} finally {
  await client.close();
  rmSync(root, { recursive: true, force: true });
}
console.log("\nstdio smoke test OK");