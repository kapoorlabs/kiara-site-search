/**
 * OKF v0.3 bundle reader (consumer side, spec §3 and §8.1).
 *
 * A bundle is a directory of Markdown concepts. A concept is a `.md` file
 * that is not reserved (`index.md`, `log.md`) and whose front matter has a
 * non-empty `type`. The bundle-root `index.md` front matter carries bundle
 * metadata. Dot entries are not part of the bundle; symbolic links that
 * leave the bundle root are not followed.
 */
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { isAbsent, parseFrontMatterBlock, scalarText, type FrontMatterData } from "./frontmatter.js";

export const OKF_SPEC_VERSION = "0.3";
export const RESERVED_FILENAMES: ReadonlySet<string> = new Set(["index.md", "log.md"]);

/** Bundle metadata from the bundle-root `index.md` (§8.1). */
export interface OkfBundleMeta {
  readonly okfVersion?: string;
  readonly title?: string;
  readonly description?: string;
  readonly license?: string;
  /** The whole root front matter, extension keys included. */
  readonly frontMatter: FrontMatterData;
}

export interface OkfConcept {
  /** Bundle-relative POSIX path, e.g. `tables/orders.md`. */
  readonly path: string;
  /** The whole file: front matter and body, exactly as on disk. */
  readonly content: string;
  readonly frontMatter: FrontMatterData;
}

export interface OkfBundle {
  /** Absolute path of the bundle root. */
  readonly root: string;
  readonly meta: OkfBundleMeta;
  /** Concepts in sorted path order. */
  readonly concepts: readonly OkfConcept[];
  /** Files skipped or read loosely, for diagnostics. */
  readonly warnings: readonly string[];
}

/** Files that commonly live in bundles without being concepts (§3.2 rule 2). */
const NON_CONCEPT_DOCS = new Set(["readme.md", "agents.md", "contributing.md", "skill.md", "changelog.md", "license.md"]);

/** Read every concept of the OKF bundle at `dir`. */
export async function readOkfBundle(dir: string): Promise<OkfBundle> {
  const root = await realpath(resolve(dir));
  const warnings: string[] = [];
  const concepts: OkfConcept[] = [];
  let meta: OkfBundleMeta = { frontMatter: {} };

  for (const path of await listMarkdown(root, root, warnings)) {
    const content = await readFile(join(root, ...path.split("/")), "utf8");
    const basename = path.split("/").pop() ?? path;
    if (RESERVED_FILENAMES.has(basename)) {
      if (path === "index.md") meta = bundleMeta(content, warnings);
      continue;
    }
    const parsed = parseFrontMatterBlock(content);
    if (parsed.warning) warnings.push(`${path}: ${parsed.warning}`);
    if (!parsed.data || isAbsent(parsed.data.type)) {
      if (!NON_CONCEPT_DOCS.has(basename.toLowerCase())) {
        warnings.push(`${path}: skipped, not a concept (no front matter \`type\`)`);
      }
      continue;
    }
    concepts.push({ path, content, frontMatter: parsed.data });
  }

  if (meta.okfVersion && meta.okfVersion !== OKF_SPEC_VERSION) {
    warnings.push(`index.md: okf_version "${meta.okfVersion}" is not ${OKF_SPEC_VERSION}; reading best-effort`);
  }
  return { root, meta, concepts, warnings };
}

/**
 * True when `dir` looks like an OKF bundle: the root `index.md` declares
 * `okf_version`, or the directory has no HTML or MDX and every Markdown file
 * that is not reserved (or a README-style file) is a concept.
 */
export async function detectOkfBundle(dir: string): Promise<boolean> {
  let root: string;
  try {
    root = await realpath(resolve(dir));
    if (!(await stat(root)).isDirectory()) return false;
  } catch {
    return false;
  }
  try {
    const index = await readFile(join(root, "index.md"), "utf8");
    if (!isAbsent(parseFrontMatterBlock(index).data?.okf_version)) return true;
  } catch {
    // no root index.md: fall through to the structural check
  }

  const warnings: string[] = [];
  if ((await listFiles(root, root, warnings, /\.(?:mdx|html?)$/i)).length > 0) return false;
  let concepts = 0;
  for (const path of await listMarkdown(root, root, warnings)) {
    const basename = (path.split("/").pop() ?? path).toLowerCase();
    if (RESERVED_FILENAMES.has(basename) || NON_CONCEPT_DOCS.has(basename)) continue;
    const { data } = parseFrontMatterBlock(await readFile(join(root, ...path.split("/")), "utf8"));
    if (!data || isAbsent(data.type)) return false;
    concepts++;
  }
  return concepts > 0;
}

function bundleMeta(content: string, warnings: string[]): OkfBundleMeta {
  const parsed = parseFrontMatterBlock(content);
  if (parsed.warning) warnings.push(`index.md: ${parsed.warning}`);
  const data = parsed.data ?? {};
  const pick = (key: string) => scalarText(data[key]);
  const okfVersion = pick("okf_version");
  const title = pick("title");
  const description = pick("description");
  const license = pick("license");
  return {
    frontMatter: data,
    ...(okfVersion ? { okfVersion } : {}),
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(license ? { license } : {}),
  };
}

function listMarkdown(root: string, dir: string, warnings: string[]): Promise<string[]> {
  return listFiles(root, dir, warnings, /\.md$/);
}

/**
 * Sorted bundle-relative paths of matching files, skipping dot entries,
 * `node_modules` and symbolic links that leave the root or point at directories.
 */
async function listFiles(root: string, dir: string, warnings: string[], pattern: RegExp): Promise<string[]> {
  const files: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    const rel = relative(root, full).split(sep).join("/");
    let isDirectory = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      try {
        const target = await realpath(full);
        if (target !== root && !target.startsWith(root + sep)) {
          warnings.push(`${rel}: skipped, symbolic link leaves the bundle root`);
          continue;
        }
        isDirectory = (await stat(target)).isDirectory();
        if (isDirectory) {
          warnings.push(`${rel}: skipped, symbolic link to a directory`);
          continue;
        }
      } catch {
        warnings.push(`${rel}: skipped, broken symbolic link`);
        continue;
      }
    } else if (!isDirectory && !(await lstat(full)).isFile()) {
      continue;
    }
    if (isDirectory) files.push(...(await listFiles(root, full, warnings, pattern)));
    else if (pattern.test(entry.name)) files.push(rel);
  }
  return files;
}
