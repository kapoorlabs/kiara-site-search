/**
 * Load a knowledge source: a docs directory (Markdown/HTML) or an OKF v0.3
 * bundle directory, auto-detected. Both produce the same in-memory
 * documents, so indexing and search do not care which one was given.
 */
import { existsSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { loadSiteDocuments, type IndexDocument } from "../indexer.js";
import { detectOkfBundle, readOkfBundle, type OkfBundleMeta } from "./reader.js";

export interface KnowledgeSource {
  readonly mode: "docs" | "okf";
  /** Absolute root directory; document paths are relative to it. */
  readonly root: string;
  readonly documents: readonly IndexDocument[];
  /** Bundle metadata (OKF mode). */
  readonly meta?: OkfBundleMeta;
  /** Display name: the bundle title, else the directory name. */
  readonly label: string;
  readonly warnings: readonly string[];
}

/** Error raised for the pre-0.4 `*.okf.json` graph files. */
export const LEGACY_OKF_MESSAGE =
  "OKF is now a directory bundle (Open Knowledge Format v0.3), not a .okf.json file — " +
  "point at your docs directory (or an OKF bundle directory) instead";

export async function loadKnowledgeSource(
  target: string,
  options: {
    readonly cwd?: string;
    readonly exclude?: readonly string[];
    readonly excludeFromRoot?: readonly string[];
  } = {},
): Promise<KnowledgeSource> {
  const cwd = options.cwd ?? process.cwd();
  const root = resolve(cwd, target);
  if (!existsSync(root)) {
    throw new Error(`target not found: "${target}" — pass a docs directory or an OKF bundle directory`);
  }
  if (!statSync(root).isDirectory()) {
    if (root.endsWith(".okf.json")) throw new Error(LEGACY_OKF_MESSAGE);
    throw new Error(`unsupported target "${target}" — pass a docs directory or an OKF bundle directory`);
  }

  if (await detectOkfBundle(root)) {
    const bundle = await readOkfBundle(root);
    return {
      mode: "okf",
      root: bundle.root,
      documents: bundle.concepts.map(({ path, content }) => ({ path, content })),
      meta: bundle.meta,
      label: bundle.meta.title ?? (basename(root) || "knowledge"),
      warnings: options.excludeFromRoot?.length
        ? [...bundle.warnings, "--exclude has no effect on an OKF bundle"]
        : bundle.warnings,
    };
  }

  const warnings = (options.excludeFromRoot ?? [])
    .filter((path) => !existsSync(resolve(root, path)))
    .map((path) => `--exclude "${path}" does not exist under ${target}`);
  const documents = await loadSiteDocuments(root, undefined, {
    exclude: [
      ...(options.exclude ?? []).map((path) => resolve(cwd, path)),
      ...(options.excludeFromRoot ?? []).map((path) => resolve(root, path)),
    ],
  });
  return { mode: "docs", root, documents, label: basename(root) || "docs", warnings };
}
