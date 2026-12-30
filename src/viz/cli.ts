#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { optionValue } from "../cli-args.js";
import { loadKnowledgeSource } from "../okf/source.js";
import { buildVizData, fileImageLoader, renderVizPage } from "./render.js";
import { VERSION } from "../version.js";

const USAGE = `kiara-viz — see your docs as an interactive graph

Usage:
  kiara-viz <dir> [options]

<dir> is a directory of Markdown/HTML files, or an Open Knowledge Format
(OKF v0.3) bundle directory — detected automatically.

Writes one self-contained HTML file (no server, no network): a searchable map
of your docs plus a comfortable reader. Every file is a node, every link is a
labelled arrow; search (typos welcome) narrows the map to what matches, and
clicking a file opens it rendered — images, code, callouts and Mermaid
diagrams included. Press ✕ or Esc to return to the map.

Options:
  -o, --out <file>     Output HTML file (default: docs-graph.html)
      --exclude <path> Skip a file or folder relative to the docs directory (repeatable)
      --title <text>   Page title (default: the bundle title or directory name)
  -v, --version        Print the version
  -h, --help           Show this help
`;

function fail(message: string): never {
  process.stderr.write(`kiara-viz: ${message}\n\nRun "kiara-viz --help" for usage.\n`);
  process.exit(1);
}

interface CliOptions {
  dir: string;
  out: string;
  exclude: string[];
  title: string | null;
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { dir: "", out: "docs-graph.html", exclude: [], title: null };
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
    } else if (arg === "--title") {
      options.title = optionValue(argv[++i]) ?? fail("Missing value for --title");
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

/** Relative URL from the output file to a document's folder, so images resolve. */
function assetBaseFor(outFile: string, root: string): (path: string) => string {
  const outDir = dirname(outFile);
  return (path) => {
    const docDir = dirname(join(root, path));
    const rel = relative(outDir, docDir).split(sep).join("/");
    return rel ? `${encodeURI(rel)}/` : "./";
  };
}

/** Last-change date per corpus path: one `git log` for the whole tree, else file mtime. */
function fileDates(root: string): (path: string) => string | undefined {
  const dates = new Map<string, string>();
  try {
    const quiet = { encoding: "utf8" as const, stdio: ["ignore", "pipe", "ignore"] as ["ignore", "pipe", "ignore"] };
    // Compare real paths: git reports the resolved top level (e.g. /private/tmp on macOS).
    const base = realpathSync(root);
    const top = realpathSync(execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel"], quiet).trim());
    const log = execFileSync("git", ["-C", root, "log", "--format=%x00%cs", "--name-only", "--", "."], {
      ...quiet,
      maxBuffer: 512 * 1024 * 1024,
    });
    let date = "";
    for (const line of log.split("\n")) {
      if (line.startsWith("\u0000")) {
        date = line.slice(1).trim();
      } else if (line && date) {
        const rel = relative(base, join(top, line)).split(sep).join("/");
        if (!rel.startsWith("..") && !dates.has(rel)) dates.set(rel, date);
      }
    }
  } catch {
    // not a git checkout: fall back to file times
  }
  return (path) => {
    const known = dates.get(path);
    if (known) return known;
    try {
      return statSync(join(root, path)).mtime.toISOString().slice(0, 10);
    } catch {
      return undefined;
    }
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const out = resolve(options.out);
  let source;
  try {
    source = await loadKnowledgeSource(options.dir, { exclude: [out], excludeFromRoot: options.exclude });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  for (const warning of source.warnings) process.stderr.write(`kiara-viz: warning: ${warning}\n`);

  const data = buildVizData(source.documents, {
    title: options.title ?? source.label,
    assetBase: assetBaseFor(out, source.root),
    loadImage: fileImageLoader(source.root),
    modified: fileDates(source.root),
  });
  const html = renderVizPage(data);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);

  const rel = relative(process.cwd(), out);
  const shown = rel && !rel.startsWith("..") ? rel : out;
  const kind = source.mode === "okf" ? "OKF bundle" : "docs";
  process.stdout.write(
    `kiara-viz: ${data.nodes.length} files, ${data.edges.length} links (${kind}) → ${shown}\n` +
      `Open it in your browser: click a file to read it, ✕ or Esc to come back.\n`,
  );
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
