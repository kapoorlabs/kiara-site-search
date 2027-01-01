#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { optionValue } from "./cli-args.js";
import { loadKnowledgeSource } from "./okf/source.js";
import { writeOkfBundle } from "./okf/writer.js";
import { buildGraph, GRAPH_GENERATOR, type GraphDepth } from "./graph/builder.js";
import { bundleFromGraph } from "./graph/project.js";
import { parseStopwordFile, DEFAULT_STOPWORDS } from "./pipeline/stopwords.js";
import { parseSynonymFile, DEFAULT_SYNONYM_GROUPS } from "./pipeline/synonyms.js";
import { RAW_MARKER, buildPipelineMeta } from "./pipeline/normalize.js";
import type { FieldSpec } from "./types.js";
import type { SynonymGroup } from "./pipeline/synonyms.js";
import { VERSION } from "./version.js";

const USAGE = `kiara-index — build a Kiara search bundle from a docs directory or an OKF bundle

Usage:
  kiara-index <dir> [options]

<dir> is a directory of Markdown/HTML files, or an Open Knowledge Format
(OKF v0.3) bundle directory — detected automatically.

Options:
  -o, --out <file>        Output bundle path (default: search-index.json)
      --exclude <path>    Skip a file or folder relative to the docs directory (repeatable)
      --okf [dir]         Also write the docs as an OKF bundle directory
                          (default dir: knowledge)
      --title <text>      OKF bundle title (default: the docs directory name)
      --base-url <prefix> Prefix for page URLs, e.g. "/docs/" (default: "")
      --stopwords <file>  Stop-word list file (one word per line) — replaces the built-in Snowball list
      --synonyms <file>   Synonym file (canonical, synonym, … per line) — replaces the built-in seed
      --graph-depth <d>   Deepest graph node: paragraph | section (default: paragraph)
      --no-normalize      Index raw tokens: skip stop-word removal, stemming and synonyms
      --field name:type   Extra structured field from front matter; type is
                          text | number | boolean (repeatable)
  -v, --version           Print the version
  -h, --help              Show this help
`;

interface CliOptions {
  dir: string;
  out: string;
  exclude: string[];
  okf: string | null;
  title: string | null;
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
    exclude: [],
    okf: null,
    title: null,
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
    } else if (arg === "-v" || arg === "--version") {
      process.stdout.write(`${VERSION}\n`);
      process.exit(0);
    } else if (arg === "-o" || arg === "--out") {
      options.out = optionValue(argv[++i]) ?? fail("Missing value for --out");
    } else if (arg === "--exclude") {
      const path = argv[++i];
      if (!path || path.startsWith("-")) fail("Missing value for --exclude");
      options.exclude.push(path);
    } else if (arg === "--okf") {
      const next = argv[i + 1];
      // `--okf <dir> <docs>`: a value only when another positional follows,
      // or the docs dir was already given.
      const takesValue =
        next !== undefined && !next.startsWith("-") && (options.dir !== "" || argv.slice(i + 2).some((a) => !a.startsWith("-")));
      options.okf = takesValue ? next : "knowledge";
      if (takesValue) i++;
    } else if (arg === "--title") {
      options.title = optionValue(argv[++i]) ?? fail("Missing value for --title");
    } else if (arg === "--base-url") {
      options.baseUrl = optionValue(argv[++i]) ?? fail("Missing value for --base-url");
    } else if (arg === "--stopwords") {
      options.stopwordsFile = optionValue(argv[++i]) ?? fail("Missing value for --stopwords");
    } else if (arg === "--synonyms") {
      options.synonymsFile = optionValue(argv[++i]) ?? fail("Missing value for --synonyms");
    } else if (arg === "--graph-depth") {
      const value = optionValue(argv[++i]) ?? fail("Missing value for --graph-depth");
      if (value !== "paragraph" && value !== "section") {
        fail(`Invalid --graph-depth "${value}" (expected paragraph|section)`);
      }
      options.graphDepth = value;
    } else if (arg === "--no-normalize") {
      options.normalize = false;
    } else if (arg === "--field") {
      const raw = optionValue(argv[++i]) ?? fail("Missing value for --field");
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

  const source = await loadKnowledgeSource(options.dir, {
    exclude: options.okf ? [options.okf] : [],
    excludeFromRoot: options.exclude,
  });
  for (const warning of source.warnings) process.stderr.write(`kiara-index: warning: ${warning}\n`);
  if (options.okf && source.mode === "okf") {
    fail(`--okf: "${options.dir}" is already an OKF bundle`);
  }
  // Graphs are pipeline-free: terms hold raw tokens. The lexicon flags
  // configure the projection (graph → search bundle), not the graph builder.
  const graph = buildGraph(source.documents, {
    baseUrl: options.baseUrl,
    rootLabel: source.label,
    fields: options.fields,
    graphDepth: options.graphDepth,
    generator: GRAPH_GENERATOR,
  });
  // In --no-normalize mode the index holds raw tokens, so the meta must say
  // "raw" — a pipeline marker would make readers normalize queries asymmetrically.
  const meta = options.normalize
    ? buildPipelineMeta(stopwordList, synonymGroups)
    : { pipeline: RAW_MARKER, stopwords: [], synonyms: [] };
  const bundle = bundleFromGraph(graph, { fields: options.fields, meta });

  let okfNote = "";
  if (options.okf) {
    const written = await writeOkfBundle(source.documents, options.okf, {
      sourceDir: source.root,
      title: options.title ?? source.label,
    });
    for (const warning of written.warnings) process.stderr.write(`kiara-index: warning: ${warning}\n`);
    okfNote = ` (+ OKF bundle: ${written.conceptCount} concepts -> ${options.okf}/)`;
  }
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, JSON.stringify(bundle));
  console.log(
    `kiara-index: ${graph.nodes.length} graph nodes, ${bundle.rows.length} searchable sections ` +
      `from ${source.mode === "okf" ? "OKF bundle " : ""}${options.dir} -> ${options.out}${okfNote}`,
  );
} catch (error) {
  process.stderr.write(
    `kiara-index: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}
