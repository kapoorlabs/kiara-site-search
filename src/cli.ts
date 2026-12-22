#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { indexSite } from "./indexer.js";
import type { FieldSpec } from "./types.js";

const USAGE = `kiara-index — build a Kiara search bundle from a directory of Markdown/HTML files

Usage:
  kiara-index <dir> [options]

Options:
  -o, --out <file>        Output bundle path (default: search-index.json)
      --base-url <prefix> Prefix for page URLs, e.g. "/docs/" (default: "")
      --field name:type   Extra structured field from front matter; type is
                          text | number | boolean (repeatable)
  -h, --help              Show this help
`;

interface CliOptions {
  dir: string;
  out: string;
  baseUrl: string;
  fields: FieldSpec[];
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { dir: "", out: "search-index.json", baseUrl: "", fields: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "-o" || arg === "--out") {
      options.out = argv[++i] ?? fail("Missing value for --out");
    } else if (arg === "--base-url") {
      options.baseUrl = argv[++i] ?? fail("Missing value for --base-url");
    } else if (arg === "--field") {
      const raw = argv[++i] ?? fail("Missing value for --field");
      const [name, type = "text"] = raw.split(":");
      if (!name || !["text", "number", "boolean"].includes(type)) {
        fail(`Invalid --field "${raw}" (expected name:text|number|boolean)`);
      }
      options.fields.push({ name, type: type as FieldSpec["type"] });
    } else if (arg.startsWith("-")) {
      fail(`Unknown option "${arg}"`);
    } else if (!options.dir) {
      options.dir = arg;
    } else {
      fail(`Unexpected argument "${arg}"`);
    }
  }
  if (!options.dir) fail("Missing <dir> argument");
  return options;
}

function fail(message: string): never {
  process.stderr.write(`kiara-index: ${message}\n\n${USAGE}`);
  process.exit(1);
}

const options = parseArgs(process.argv.slice(2));
const bundle = await indexSite(options);
mkdirSync(dirname(options.out), { recursive: true });
writeFileSync(options.out, JSON.stringify(bundle));
console.log(
  `kiara-index: ${bundle.rows.length} searchable sections from ${options.dir} -> ${options.out}`,
);