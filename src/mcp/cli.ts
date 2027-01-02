#!/usr/bin/env node
import { optionValue } from "../cli-args.js";
import type { FieldSpec } from "../types.js";
import type { GraphDepth } from "../graph/builder.js";
import { startMcpServer, type KiaraMcpOptions } from "./server.js";
import { VERSION } from "../version.js";

const USAGE = `kiara-mcp — local MCP server exposing Kiara knowledge-graph search over stdio

Usage:
  kiara-mcp <target> [options]

The target is a docs directory (Markdown/HTML) or an Open Knowledge Format
(OKF v0.3) bundle directory — detected automatically. Both are indexed in
memory at startup; nothing is written unless you pass --okf-out.

Options:
  --stopwords <file>   Stop-word list file — replaces the built-in Snowball list
  --synonyms <file>    Synonym file — replaces the built-in seed
  --no-normalize       Index raw tokens: skip stop-word removal, stemming and
                       synonyms
  --graph-depth <d>    Deepest graph node: section | paragraph (default: section)
  --base-url <prefix>  Prefix for page URLs, e.g. "/docs/" (docs mode)
  --exclude <path>     Skip a file or folder relative to the docs directory (repeatable)
  --field name:type    Extra structured field from front matter; type is
                       text | number | boolean (repeatable)
  --okf-out <dir>      Also write the docs as an OKF bundle directory (docs mode)
  --max-file-chars <n> Truncate indexed file content to n characters (default: off)
  --row-pool <n>       Row pool per search call (default: 200; raised automatically
                       when one file crowds out the requested result count)
  --no-semantic        Lexical only: skip local embedding re-rank of questions
  --semantic-cache <d> Directory for cached chunk vectors (default ~/.cache/kiara-mcp)
  --wait-semantic      Embed all docs before serving (default: background)
  -v, --version        Print the version
  -h, --help           Show this help

Tools exposed to the MCP client:
  search { query, limit?, content? }  Top files with best passages (+ full files with content: "full")
  list_documents { folder?, content?, limit?, offset? }  Paths and titles, 100 at a time
  get_document { path, startLine?, endLine? }  One document, or only the given lines
  refresh_index {}            Re-read the docs after they change

Example MCP client config (e.g. Claude Desktop):
  { "mcpServers": { "kiara": { "command": "npx", "args":
      ["-y", "-p", "@kapoorlabs/kiara-site-search", "kiara-mcp", "/path/to/docs"] } } }
`;

/** Mutable accumulator for CLI parsing (KiaraMcpOptions props are readonly). */
interface ParsedMcpArgs {
  target: string;
  stopwordsFile: string | null;
  synonymsFile: string | null;
  normalize: boolean;
  graphDepth: GraphDepth;
  baseUrl: string;
  exclude: string[];
  fields: FieldSpec[];
  okfOut: string | null;
  maxFileChars?: number;
  rowPool?: number;
  semantic: boolean;
  semanticCacheDir?: string;
  waitForSemantic: boolean;
  help: boolean;
}

function parseArgs(argv: readonly string[]): ParsedMcpArgs {
  const options: ParsedMcpArgs = {
    target: "",
    stopwordsFile: null,
    synonymsFile: null,
    normalize: true,
    graphDepth: "section",
    baseUrl: "",
    exclude: [],
    fields: [],
    okfOut: null,
    semantic: true,
    waitForSemantic: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "-v" || arg === "--version") {
      process.stdout.write(`${VERSION}\n`);
      process.exit(0);
    } else if (arg === "--stopwords") {
      options.stopwordsFile = optionValue(argv[++i]) ?? fail("Missing value for --stopwords");
    } else if (arg === "--synonyms") {
      options.synonymsFile = optionValue(argv[++i]) ?? fail("Missing value for --synonyms");
    } else if (arg === "--no-normalize") {
      options.normalize = false;
    } else if (arg === "--graph-depth") {
      const value = optionValue(argv[++i]) ?? fail("Missing value for --graph-depth");
      if (value !== "paragraph" && value !== "section") {
        fail(`Invalid --graph-depth "${value}" (expected paragraph|section)`);
      }
      options.graphDepth = value as GraphDepth;
    } else if (arg === "--base-url") {
      options.baseUrl = optionValue(argv[++i]) ?? fail("Missing value for --base-url");
    } else if (arg === "--exclude") {
      const path = argv[++i];
      if (!path || path.startsWith("-")) fail("Missing value for --exclude");
      options.exclude.push(path);
    } else if (arg === "--field") {
      const raw = optionValue(argv[++i]) ?? fail("Missing value for --field");
      const [name, type = "text"] = raw.split(":");
      if (!name || !["text", "number", "boolean"].includes(type)) {
        fail(`Invalid --field "${raw}" (expected name:text|number|boolean)`);
      }
      options.fields = [...options.fields, { name, type: type as FieldSpec["type"] }];
    } else if (arg === "--okf-out") {
      options.okfOut = optionValue(argv[++i]) ?? fail("Missing value for --okf-out");
    } else if (arg === "--max-file-chars") {
      const raw = optionValue(argv[++i]) ?? fail("Missing value for --max-file-chars");
      const value = Number(raw);
      if (!Number.isInteger(value) || value <= 0) {
        fail(`Invalid --max-file-chars "${raw}" (expected a positive integer)`);
      }
      options.maxFileChars = value;
    } else if (arg === "--row-pool") {
      const raw = optionValue(argv[++i]) ?? fail("Missing value for --row-pool");
      const value = Number(raw);
      if (!Number.isInteger(value) || value <= 0) {
        fail(`Invalid --row-pool "${raw}" (expected a positive integer)`);
      }
      options.rowPool = value;
    } else if (arg === "--no-semantic") {
      options.semantic = false;
    } else if (arg === "--semantic-cache") {
      options.semanticCacheDir = optionValue(argv[++i]) ?? fail("Missing value for --semantic-cache");
    } else if (arg === "--wait-semantic") {
      options.waitForSemantic = true;
    } else if (arg.startsWith("-")) {
      fail(`Unknown option "${arg}"`);
    } else if (!options.target) {
      options.target = arg;
    } else {
      fail(`Unexpected argument "${arg}"`);
    }
  }
  if (options.help) {
    process.stderr.write(USAGE);
    process.exit(0);
  }
  if (!options.target) fail("Missing <target> argument (docs directory or OKF bundle directory)");
  return options;
}

function fail(message: string): never {
  process.stderr.write(`kiara-mcp: ${message}\n\n${USAGE}`);
  process.exit(1);
}

const options = parseArgs(process.argv.slice(2));

let server: Awaited<ReturnType<typeof startMcpServer>> | undefined;
let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = 0;
  void Promise.resolve(server?.close())
    .catch(() => {})
    .finally(() => {
      process.stdin.destroy();
      // Let the event loop drain: process.exit() aborts inside onnxruntime's native destructors.
      setTimeout(() => process.exit(0), 3000).unref();
    });
}
// Clean shutdown on signals; stdin end means the client disconnected.
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("end", shutdown);

try {
  server = await startMcpServer(options);
  if (shuttingDown) await server.close();
} catch (error) {
  process.stderr.write(`kiara-mcp: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
