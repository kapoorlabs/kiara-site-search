/**
 * OKF v0.3 bundle writer (producer side): turns a docs corpus into a
 * directory of concept documents that any OKF consumer can read.
 *
 * - Markdown keeps its body and front matter; only missing keys are added
 *   (`type`, `title`, `description`), never re-serialized.
 * - HTML pages become Markdown concepts.
 * - Reserved names are avoided: `index.md` → `overview.md`, `log.md` →
 *   `changelog.md`; the original path is kept in `x-kiara-source`.
 * - Intra-corpus links are rewritten to exact relative bundle paths.
 * - Every directory gets an `index.md` listing; the root one carries bundle
 *   metadata (`okf_version`, `title`, `description`).
 *
 * Output is deterministic: same input, same bytes.
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { humanizeBasename, type IndexDocument } from "../indexer.js";
import { resolveLink, rewriteMarkdownLinks } from "../graph/links.js";
import { parseMarkdownTree, type HeadingTreeNode } from "../graph/markdown-tree.js";
import { htmlTitle } from "../html.js";
import {
  isAbsent,
  parseFrontMatterBlock,
  scalarText,
  toYaml,
  withFrontMatter,
  type FrontMatterData,
} from "./frontmatter.js";
import { OKF_SPEC_VERSION } from "./reader.js";

export const GENERATED_KEY = "x-kiara-generated";
export const SOURCE_KEY = "x-kiara-source";

export interface OkfWriteOptions {
  /** Bundle title for the root `index.md` (default: "Knowledge"). */
  readonly title?: string;
  /** One-sentence bundle description for the root `index.md`. */
  readonly description?: string;
  /** `type` given to documents that have none (default: "Document"). */
  readonly defaultType?: string;
  /** Source docs directory; guards against writing over it. */
  readonly sourceDir?: string;
}

export interface OkfBundlePlan {
  /** Bundle-relative path → file content. Sorted by path. */
  readonly files: ReadonlyMap<string, string>;
  /** Source document path → concept path. */
  readonly pathMap: ReadonlyMap<string, string>;
  readonly warnings: readonly string[];
}

export interface OkfWriteResult extends OkfBundlePlan {
  readonly outDir: string;
  readonly conceptCount: number;
  readonly indexCount: number;
}

const DESCRIPTION_LIMIT = 200;
const HTML_EXTENSION = /\.html?$/i;
const RESERVED_RENAMES: Record<string, string> = { index: "overview", log: "changelog" };

/** Plan an OKF bundle for `documents` without touching the file system. */
export function planOkfBundle(
  documents: readonly IndexDocument[],
  options: OkfWriteOptions & { readonly existingRootIndex?: string } = {},
): OkfBundlePlan {
  const sorted = [...documents].sort((a, b) => compare(a.path, b.path));
  const corpusFiles = new Set(sorted.map((document) => document.path));
  const pathMap = conceptPaths(sorted.map((document) => document.path));
  const warnings: string[] = [];
  const files = new Map<string, string>();
  const entries: IndexEntry[] = [];

  for (const document of sorted) {
    const target = pathMap.get(document.path)!;
    const rewrite = (body: string) =>
      rewriteMarkdownLinks(body, (href) => rewriteHref(href, document.path, target, corpusFiles, pathMap));
    const isHtml = HTML_EXTENSION.test(document.path);
    const markdown = isHtml ? htmlDocumentToMarkdown(document.content) : document.content;
    const parsed = parseFrontMatterBlock(markdown);
    if (parsed.warning) warnings.push(`${document.path}: ${parsed.warning}`);
    const data = parsed.data ?? {};
    const tree = parseMarkdownTree(parsed.body);

    const title =
      scalarText(data.title) ??
      (isHtml ? htmlTitle(document.content)?.trim() || null : null) ??
      tree.title ??
      capitalize(humanizeBasename(document.path));
    const description = scalarText(data.description) ?? summarize(firstParagraph(tree));

    const additions: FrontMatterData = {};
    if (isAbsent(data.type)) additions.type = options.defaultType ?? "Document";
    if (isAbsent(data.title)) additions.title = title;
    if (isAbsent(data.description) && description) additions.description = description;
    if (target !== document.path) additions[SOURCE_KEY] = document.path;

    files.set(target, withFrontMatter(markdown, additions, rewrite));
    entries.push({ path: target, title, description });
  }

  for (const [path, content] of indexFiles(entries, options)) files.set(path, content);
  return { files: new Map([...files].sort(([a], [b]) => compare(a, b))), pathMap, warnings };
}

/**
 * Write an OKF bundle to `outDir`. A non-empty `outDir` is replaced only
 * when it holds a bundle this tool generated (root `index.md` has
 * `x-kiara-generated: true`); its root front matter is kept (§8.1).
 */
export async function writeOkfBundle(
  documents: readonly IndexDocument[],
  outDir: string,
  options: OkfWriteOptions = {},
): Promise<OkfWriteResult> {
  const out = resolve(outDir);
  if (options.sourceDir) {
    const source = resolve(options.sourceDir);
    if (source === out || source.startsWith(out + sep)) {
      throw new Error(`refusing to write the OKF bundle to ${out}: it contains the source docs`);
    }
  }
  const existingRootIndex = await prepareOutDir(out);
  const plan = planOkfBundle(documents, { ...options, ...(existingRootIndex ? { existingRootIndex } : {}) });
  for (const [path, content] of plan.files) {
    const file = join(out, ...path.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, "utf8");
  }
  const indexCount = [...plan.files.keys()].filter((path) => path === "index.md" || path.endsWith("/index.md")).length;
  return { ...plan, outDir: out, conceptCount: plan.pathMap.size, indexCount };
}

/** Empty a previously generated bundle; returns its root `index.md`, if any. */
async function prepareOutDir(out: string): Promise<string | undefined> {
  let entries: string[];
  try {
    entries = (await readdir(out)).filter((name) => !name.startsWith("."));
  } catch {
    return undefined;
  }
  if (entries.length === 0) return undefined;
  let index: string | undefined;
  try {
    index = await readFile(join(out, "index.md"), "utf8");
  } catch {
    index = undefined;
  }
  if (index === undefined || parseFrontMatterBlock(index).data?.[GENERATED_KEY] !== true) {
    throw new Error(
      `refusing to overwrite ${out}: it is not empty and was not generated by kiara (no \`${GENERATED_KEY}: true\` in index.md)`,
    );
  }
  for (const name of entries) await rm(join(out, name), { recursive: true, force: true });
  return index;
}

/** Map source paths to concept paths: `.md` extension, no reserved names, no case collisions. */
function conceptPaths(paths: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  const taken = new Set<string>();
  const wanted = paths.map((path) => ({ path, target: conceptPath(path) }));
  // Files that keep their path claim it before renamed files.
  const ordered = [...wanted.filter((item) => item.target === item.path), ...wanted.filter((item) => item.target !== item.path)];
  for (const { path, target } of ordered) {
    let candidate = target;
    for (let suffix = 2; taken.has(candidate.toLowerCase()); suffix++) {
      candidate = target.replace(/\.md$/, `-${suffix}.md`);
    }
    taken.add(candidate.toLowerCase());
    map.set(path, candidate);
  }
  return new Map(paths.map((path) => [path, map.get(path)!]));
}

function conceptPath(path: string): string {
  const slash = path.lastIndexOf("/");
  const dir = slash === -1 ? "" : path.slice(0, slash + 1);
  let stem = path.slice(slash + 1).replace(/\.(mdx?|markdown|html?)$/i, "");
  stem = RESERVED_RENAMES[stem.toLowerCase()] ?? stem;
  return `${dir}${stem}.md`;
}

function rewriteHref(
  href: string,
  sourcePath: string,
  targetPath: string,
  corpusFiles: ReadonlySet<string>,
  pathMap: ReadonlyMap<string, string>,
): string | null {
  const resolved = resolveLink(href, sourcePath, corpusFiles);
  if (!resolved) return null;
  const destination = pathMap.get(resolved.path);
  if (!destination) return null;
  const fromDir = targetPath.includes("/") ? targetPath.slice(0, targetPath.lastIndexOf("/")) : "";
  const relativePath = relative(fromDir || ".", destination).split(sep).join("/");
  const encoded = relativePath.split("/").map((segment) => (segment === ".." ? segment : encodeURIComponent(segment))).join("/");
  return resolved.anchor ? `${encoded}#${resolved.anchor}` : encoded;
}

interface IndexEntry {
  readonly path: string;
  readonly title: string;
  readonly description: string | undefined;
}

/** One `index.md` per directory (§8); the root one carries bundle metadata. */
function indexFiles(
  entries: readonly IndexEntry[],
  options: OkfWriteOptions & { readonly existingRootIndex?: string },
): Map<string, string> {
  const directories = new Map<string, { concepts: IndexEntry[]; children: Set<string> }>();
  const ensure = (dir: string) => {
    let node = directories.get(dir);
    if (!node) {
      node = { concepts: [], children: new Set() };
      directories.set(dir, node);
      if (dir) {
        const parent = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
        ensure(parent).children.add(dir);
      }
    }
    return node;
  };
  ensure("");
  for (const entry of entries) {
    ensure(entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "").concepts.push(entry);
  }
  const countUnder = (dir: string) => entries.filter((entry) => entry.path.startsWith(`${dir}/`)).length;

  const files = new Map<string, string>();
  for (const [dir, node] of directories) {
    const name = dir.split("/").pop() ?? dir;
    const lines: string[] = [];
    if (node.concepts.length > 0) {
      lines.push(`# ${dir ? capitalize(humanizeBasename(name)) : "Documents"}`, "");
      for (const entry of node.concepts.sort((a, b) => compare(a.path, b.path))) {
        const file = entry.path.split("/").pop()!;
        lines.push(`* [${escapeLinkText(entry.title)}](${encodeURIComponent(file)})${entry.description ? ` - ${entry.description}` : ""}`);
      }
      lines.push("");
    }
    if (node.children.size > 0) {
      lines.push("# Directories", "");
      for (const child of [...node.children].sort(compare)) {
        const childName = child.split("/").pop()!;
        const count = countUnder(child);
        lines.push(`* [${escapeLinkText(capitalize(humanizeBasename(childName)))}](${encodeURIComponent(childName)}/index.md) - ${count} document${count === 1 ? "" : "s"}`);
      }
      lines.push("");
    }
    const body = lines.join("\n");
    files.set(dir ? `${dir}/index.md` : "index.md", dir ? body : rootIndex(body, options));
  }
  return files;
}

function rootIndex(body: string, options: OkfWriteOptions & { readonly existingRootIndex?: string }): string {
  const existing = options.existingRootIndex ? parseFrontMatterBlock(options.existingRootIndex) : null;
  if (existing?.raw != null && existing.raw.trim() !== "") {
    const additions: FrontMatterData = isAbsent(existing.data?.okf_version) ? { okf_version: OKF_SPEC_VERSION } : {};
    return withFrontMatter(`---\n${existing.raw}\n---\n\n${body}`, additions);
  }
  const meta: FrontMatterData = { okf_version: OKF_SPEC_VERSION, title: options.title ?? "Knowledge" };
  if (options.description) meta.description = options.description;
  meta[GENERATED_KEY] = true;
  return `---\n${toYaml(meta)}---\n\n${body}`;
}

function firstParagraph(tree: { preamble: { plain: string }[]; headings: HeadingTreeNode[] }): string | undefined {
  const fromPreamble = tree.preamble.find((block) => block.plain.trim());
  if (fromPreamble) return fromPreamble.plain;
  const visit = (nodes: readonly HeadingTreeNode[]): string | undefined => {
    for (const node of nodes) {
      const block = node.blocks.find((candidate) => candidate.plain.trim());
      if (block) return block.plain;
      const nested = visit(node.children);
      if (nested) return nested;
    }
    return undefined;
  };
  return visit(tree.headings);
}

/** One line, at most DESCRIPTION_LIMIT characters, cut at a word boundary. */
function summarize(text: string | undefined): string | undefined {
  const line = text
    ?.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(`+)(.*?)\1/g, "$2")
    .replace(/(?<![\w*])(\*\*|__|\*|_)(\S(?:.*?\S)?)\1(?![\w*])/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return undefined;
  if (line.length <= DESCRIPTION_LIMIT) return line;
  const cut = line.slice(0, DESCRIPTION_LIMIT - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > DESCRIPTION_LIMIT / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

// ---------------------------------------------------------------------------
// HTML → Markdown (enough for documentation pages; not a general converter)

/** Convert an HTML page to a Markdown document body. */
export function htmlDocumentToMarkdown(html: string): string {
  const source = (/<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html) ?? /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html))?.[1] ?? html;
  const cleaned = source
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<(script|style|nav|footer|template|noscript)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  const blocks: string[] = [];
  const pattern = /<(h[1-6]|p|li|pre|blockquote|dt|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of cleaned.matchAll(pattern)) {
    const tag = match[1].toLowerCase();
    if (tag === "pre") {
      const code = decodeEntities(match[2].replace(/<[^>]+>/g, "")).replace(/^\n+|\s+$/g, "");
      if (code) blocks.push("```\n" + code + "\n```");
      continue;
    }
    const text = inlineMarkdown(match[2]);
    if (!text) continue;
    if (tag.startsWith("h")) blocks.push(`${"#".repeat(Number(tag[1]))} ${text}`);
    else if (tag === "li") blocks.push(`- ${text}`);
    else if (tag === "blockquote") blocks.push(`> ${text}`);
    else blocks.push(text);
  }
  // Adjacent list items render as one list.
  return blocks.join("\n\n").replace(/^(- .*)\n\n(?=- )/gm, "$1\n") + "\n";
}

function inlineMarkdown(html: string): string {
  return decodeEntities(
    html
      .replace(/<\/?(p|li|ul|ol|div|pre)\b[^>]*>/gi, " ") // nested blocks flatten into this one
      .replace(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (_, double, single, text) => {
        const label = text.replace(/<[^>]+>/g, "").trim();
        const href = String(double ?? single).trim().replace(/ /g, "%20");
        return label ? `[${label}](${href})` : "";
      })
      .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, code) => `\`${code.replace(/<[^>]+>/g, "")}\``)
      .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
      .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&");
}

function escapeLinkText(text: string): string {
  return text.replace(/([[\]])/g, "\\$1");
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
