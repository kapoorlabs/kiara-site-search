#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { loadSiteDocuments } from "./indexer.js";
import { buildGraph, GRAPH_GENERATOR, type GraphDepth } from "./graph/builder.js";
import { bundleFromOkf } from "./graph/project.js";
import { parseStopwordFile, DEFAULT_STOPWORDS } from "./pipeline/stopwords.js";
import { parseSynonymFile, DEFAULT_SYNONYM_GROUPS } from "./pipeline/synonyms.js";
import { RAW_MARKER, buildPipelineMeta } from "./pipeline/normalize.js";
import type { FieldSpec } from "./types.js";
import type { SynonymGroup } from "./pipeline/synonyms.js";

const USAGE = `kiara-index — build a knowledge graph and Kiara search bundle from a directory of Markdown/HTML files

Usage:
  kiara-index <dir> [options]

Options:
  -o, --out <file>        Output bundle path (default: search-index.json)
      --okf [file]        Knowledge-graph output path (default: knowledge-graph.okf.json)
      --base-url <prefix> Prefix for page URLs, e.g. "/docs/" (default: "")
      --stopwords <file>  Stop-word list file (one word per line) — replaces the built-in Snowball list
      --synonyms <file>   Synonym file (canonical, synonym, … per line) — replaces the built-in seed
      --graph-depth <d>   Deepest graph node: paragraph | section (default: paragraph)
      --no-normalize      Index raw tokens: skip stop-word removal, stemming and synonyms
                          (applies when the OKF is projected onto the search index)
      --field name:type   Extra structured field from front matter; type is
                          text | number | boolean (repeatable)
  -h, --help              Show this help
`;

interface CliOptions {
  dir: string;
  out: string;
  okf: string;
  baseUrl: string;
  stopwordsFile: string | null;
  synonymsFile: string | null;
  graphDepth: GraphDepth;
  normalize: boolean;
  fields: FieldSpec[];
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    dir: "",
    out: "search-index.json",
    okf: "knowledge-graph.okf.json",
    baseUrl: "",
    stopwordsFile: null,
    synonymsFile: null,
    graphDepth: "paragraph",
    normalize: true,
    fields: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "-o" || arg === "--out") {
      options.out = argv[++i] ?? fail("Missing value for --out");
    } else if (arg === "--okf") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        options.okf = next;
        i++;
      }
    } else if (arg === "--base-url") {
      options.baseUrl = argv[++i] ?? fail("Missing value for --base-url");
    } else if (arg === "--stopwords") {
      options.stopwordsFile = argv[++i] ?? fail("Missing value for --stopwords");
    } else if (arg === "--synonyms") {
      options.synonymsFile = argv[++i] ?? fail("Missing value for --synonyms");
    } else if (arg === "--graph-depth") {
      const value = argv[++i] ?? fail("Missing value for --graph-depth");
      if (value !== "paragraph" && value !== "section") {
        fail(`Invalid --graph-depth "${value}" (expected paragraph|section)`);
      }
      options.graphDepth = value;
    } else if (arg === "--no-normalize") {
      options.normalize = false;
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

function readLexiconFile<T>(
  file: string,
  kind: "stopwords" | "synonyms",
  parse: (text: string) => T,
): T {
  try {
    return parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail(
      `Invalid --${kind} file "${file}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function fail(message: string): never {
  process.stderr.write(`kiara-index: ${message}\n\n${USAGE}`);
  process.exit(1);
}

const options = parseArgs(process.argv.slice(2));

try {
  const stopwordList = options.stopwordsFile
    ? readLexiconFile(options.stopwordsFile, "stopwords", parseStopwordFile)
    : DEFAULT_STOPWORDS;
  const synonymGroups = options.synonymsFile
    ? readLexiconFile(options.synonymsFile, "synonyms", parseSynonymFile)
    : DEFAULT_SYNONYM_GROUPS;

  const documents = await loadSiteDocuments(options.dir);
  // Graphs are pipeline-free (OKF v1.1): terms hold raw tokens. The lexicon
  // flags configure the projection (OKF → bundle), not the graph builder.
  const graph = buildGraph(documents, {
    baseUrl: options.baseUrl,
    rootLabel: basename(options.dir) || "docs",
    fields: options.fields,
    graphDepth: options.graphDepth,
    generator: GRAPH_GENERATOR,
  });
  // In --no-normalize mode the index holds raw tokens, so the meta must say
  // "raw" — a pipeline marker would make readers normalize queries asymmetrically.
  const meta = options.normalize
    ? buildPipelineMeta(stopwordList, synonymGroups)
    : { pipeline: RAW_MARKER, stopwords: [], synonyms: [] };
  const bundle = bundleFromOkf(graph, { fields: options.fields, meta });

  mkdirSync(dirname(options.okf), { recursive: true });
  writeFileSync(options.okf, `${JSON.stringify(graph, null, 2)}\n`);
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, JSON.stringify(bundle));
  console.log(
    `kiara-index: ${graph.nodes.length} graph nodes, ${bundle.rows.length} searchable sections ` +
      `from ${options.dir} -> ${options.out} (+ ${options.okf})`,
  );
} catch (error) {
  process.stderr.write(
    `kiara-index: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}