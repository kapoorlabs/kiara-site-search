/**
 * Docs graph visualizer: turns a docs directory or OKF bundle into one
 * self-contained HTML page — files are nodes, links are labelled arrows, and
 * clicking a node opens the rendered file in an overlay.
 */
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, posix } from "node:path";
import hljs from "highlight.js/lib/common";
import { Marked } from "marked";
import { buildGraph } from "../graph/builder.js";
import { bundleFromGraph } from "../graph/project.js";
import { buildPipelineMeta } from "../pipeline/normalize.js";
import { DEFAULT_STOPWORDS } from "../pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS } from "../pipeline/synonyms.js";
import type { SiteSearchBundleV2 } from "../types.js";
import { resolveLink } from "../graph/links.js";
import { splitHeadingId } from "../graph/markdown-tree.js";
import { parseFrontMatterBlock, scalarText } from "../okf/frontmatter.js";
import type { IndexDocument } from "../indexer.js";
import { VIEWER_TEMPLATE } from "./template.js";

export interface VizNode {
  /** Corpus-relative path; also the node id. */
  readonly id: string;
  readonly title: string;
  /** Top-level folder ("" for root files) — used to colour nodes. */
  readonly group: string;
  readonly format: "markdown" | "html";
  /** Front-matter fields shown above the content (scalars only). */
  readonly meta: Readonly<Record<string, string>>;
  /** Rendered HTML body (shown in a sandbox: scripts never run). */
  readonly html: string;
  /** Base URL for the document's relative assets, when known. */
  readonly base?: string;
  /** True when the file contains Mermaid diagrams (rendered in the viewer). */
  readonly diagrams?: boolean;
  /** Relative links (as written) to .md/.html files that are not in the corpus. */
  readonly broken?: readonly string[];
  /** Last change, `YYYY-MM-DD` (git commit date, else file time), when known. */
  readonly updated?: string;
}

export interface VizEdge {
  readonly from: string;
  readonly to: string;
  /** Human-readable link labels (link text, else the href). */
  readonly labels: readonly string[];
}

export interface VizData {
  readonly title: string;
  readonly nodes: readonly VizNode[];
  readonly edges: readonly VizEdge[];
  /** Full-text Kiara index over the same files (powers typo-tolerant search). */
  readonly search?: SiteSearchBundleV2;
}

export interface VizOptions {
  /** Page title (default: "Docs graph"). */
  readonly title?: string;
  /**
   * Base URL for a document's relative assets (images), given its
   * corpus-relative path. Omit to leave relative asset URLs as-is.
   */
  readonly assetBase?: (path: string) => string;
  /**
   * Inline a local image: given the document's corpus-relative path and the
   * image `src` as written, return a `data:` URI (or undefined to leave the
   * `src` unchanged). Keeps the page self-contained when it is moved.
   */
  readonly loadImage?: (path: string, src: string) => string | undefined;
  /** Embed a full-text search index (default true; false = title search only). */
  readonly search?: boolean;
  /** Last-change date (`YYYY-MM-DD`) for a corpus-relative path, if known. */
  readonly modified?: (path: string) => string | undefined;
}

export interface VizPageOptions {
  /**
   * Mermaid runtime to embed when any file has diagrams: the script source,
   * or false to skip (diagrams then show as code). Default: the bundled
   * `mermaid` package.
   */
  readonly mermaidScript?: string | false;
}

const HTML_EXTENSIONS = new Set([".html", ".htm"]);
const ANCHOR_TAG = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const HREF_ATTR = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const IMG_TAG = /<img\b[^>]*>/gi;
const SRC_ATTR = /(\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const MERMAID_CODE = /<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g;
const MERMAID_CLASS = /\sclass\s*=\s*["'][^"']*\bmermaid\b/i;
const HEADING_TAG = /<h([1-6])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/gi;
const TITLE_TAG = /<title[^>]*>([\s\S]*?)<\/title>/i;
const BODY_TAG = /<body[^>]*>([\s\S]*?)<\/body>/i;
const FIRST_H1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i;

const marked = new Marked({ gfm: true });

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Give headings ids (when missing) so `#anchor` links scroll inside the overlay. */
function addHeadingIds(html: string): string {
  const used = new Set<string>();
  for (const [, , attrs, inner] of html.matchAll(HEADING_TAG)) {
    const { id } = splitHeadingId(inner!);
    if (id && !/\bid\s*=/.test(attrs!)) used.add(id);
  }
  return html.replace(HEADING_TAG, (whole, level: string, attrs: string, inner: string) => {
    if (/\bid\s*=/.test(attrs)) return whole;
    const heading = splitHeadingId(inner);
    let id = heading.id;
    if (!id) {
      const base = slugify(stripTags(inner)) || "section";
      id = base;
      for (let suffix = 1; used.has(id); suffix++) id = `${base}-${suffix}`;
      used.add(id);
    }
    return `<h${level} id="${escapeAttr(id)}"${attrs}>${heading.text}</h${level}>`;
  });
}

interface RenderedDoc {
  readonly title?: string;
  readonly meta: Record<string, string>;
  readonly html: string;
  /** Front-matter relationships: [human label, href]. */
  readonly relations: readonly (readonly [string, string])[];
}

/** OKF front-matter fields that point at other concepts, with edge labels. */
const RELATION_FIELDS: readonly (readonly [string, string])[] = [
  ["resource", "resource"],
  ["superseded_by", "superseded by"],
  ["computation", "computation"],
];
const NESTED_RELATION_FIELDS: readonly (readonly [string, string])[] = [
  ["executor", "executor"],
  ["attester", "attester"],
];

function relationsOf(data: Record<string, unknown> | null): [string, string][] {
  if (!data) return [];
  const relations: [string, string][] = [];
  for (const [field, label] of RELATION_FIELDS) {
    const href = scalarText(data[field]);
    if (href) relations.push([label, href]);
  }
  for (const [field, label] of NESTED_RELATION_FIELDS) {
    const value = data[field];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const href = scalarText((value as Record<string, unknown>).resource);
      if (href) relations.push([label, href]);
    }
  }
  if (Array.isArray(data.sources)) {
    for (const source of data.sources) {
      if (source && typeof source === "object") {
        const href = scalarText((source as Record<string, unknown>).resource);
        if (href) relations.push(["source", href]);
      }
    }
  }
  return relations;
}

/** Link text that is just a file path says nothing about the relationship. */
function edgeLabelFor(text: string): string {
  return /^[\w./-]+\.(?:mdx?|markdown|html?)(?:#[\w-]*)?$/i.test(text) || (!/\s/.test(text) && text.includes("/")) ? "links to" : text;
}

const CODE_BLOCK = /<pre><code(?: class="language-([\w+#.-]+)")?>([\s\S]*?)<\/code><\/pre>/g;
const CALLOUT_START = /<blockquote>\s*<p>\[!([\w-]+)\]([+-]?)[ \t]*([^\n<]*)(?:\n|(?=<\/p>))/g;
const BLOCKQUOTE_TAG = /<\/?blockquote>/g;

/** Syntax-highlight fenced code at build time (no client-side highlighter). */
function highlightCode(html: string): string {
  return html.replace(CODE_BLOCK, (whole, language: string | undefined, code: string) => {
    if (!language || !hljs.getLanguage(language)) return whole;
    try {
      const value = hljs.highlight(decodeEntities(code), { language, ignoreIllegals: true }).value;
      return `<pre><code class="hljs language-${language}">${value}</code></pre>`;
    } catch {
      return whole;
    }
  });
}

/** Obsidian/GitHub callouts: `> [!note] Title` blockquotes become styled boxes. */
function callouts(html: string): string {
  let result = "";
  let cursor = 0;
  CALLOUT_START.lastIndex = 0;
  for (let match = CALLOUT_START.exec(html); match; match = CALLOUT_START.exec(html)) {
    // Find the blockquote's matching close tag (callouts may nest quotes).
    BLOCKQUOTE_TAG.lastIndex = match.index + "<blockquote>".length;
    let depth = 1;
    let end = -1;
    for (let tag = BLOCKQUOTE_TAG.exec(html); tag; tag = BLOCKQUOTE_TAG.exec(html)) {
      depth += tag[0] === "<blockquote>" ? 1 : -1;
      if (depth === 0) {
        end = tag.index;
        break;
      }
    }
    if (end < 0) break;
    const type = match[1]!.toLowerCase();
    const title = match[3]!.trim() || type.charAt(0).toUpperCase() + type.slice(1);
    const rest = html.slice(match.index + match[0].length, end).replace(/^<\/p>\s*/, "");
    const body = rest.trim() ? (rest.startsWith("<") ? rest : `<p>${rest}`) : "";
    result +=
      html.slice(cursor, match.index) +
      `<div class="callout callout-${escapeAttr(type)}" role="note"><p class="callout-title">${title}</p>${body}</div>`;
    cursor = end + "</blockquote>".length;
    CALLOUT_START.lastIndex = cursor;
  }
  return result + html.slice(cursor);
}

function renderMarkdown(content: string): RenderedDoc {
  const { data, body } = parseFrontMatterBlock(content);
  const meta: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    const text = Array.isArray(value)
      ? value.map((item) => scalarText(item)).filter(Boolean).join(", ")
      : scalarText(value);
    if (text) meta[key] = text;
  }
  const html = highlightCode(
    callouts(
      marked
        .parse(body, { async: false })
        .replace(MERMAID_CODE, (_whole, code: string) => `<pre class="mermaid">${code}</pre>`),
    ),
  );
  const h1 = html.match(FIRST_H1);
  const title = scalarText(data?.title) ?? (h1 ? stripTags(h1[1]) : undefined);
  return { ...(title ? { title } : {}), meta, html, relations: relationsOf(data) };
}

/** Replace local image sources with inlined `data:` URIs where possible. */
function inlineImages(html: string, path: string, load: VizOptions["loadImage"]): string {
  if (!load) return html;
  return html.replace(IMG_TAG, (tag) => {
    const match = tag.match(SRC_ATTR);
    const raw = match?.[2] ?? match?.[3] ?? match?.[4];
    if (!match || !raw) return tag;
    const src = decodeEntities(raw);
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return tag;
    const uri = load(path, src);
    return uri ? tag.replace(SRC_ATTR, `${match[1]}"${escapeAttr(uri)}"`) : tag;
  });
}

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};

/**
 * An image loader for {@link VizOptions.loadImage} that reads files from disk:
 * `src` resolves against the document's folder (a leading `/` against `root`).
 * Non-image files and images over `maxBytes` (default 5 MB) are left alone.
 */
export function fileImageLoader(
  root: string,
  options: { readonly maxBytes?: number } = {},
): (path: string, src: string) => string | undefined {
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  return (path, src) => {
    let target = src.replace(/[?#].*$/, "");
    try {
      target = decodeURIComponent(target);
    } catch {
      // keep as written
    }
    const type = IMAGE_TYPES[extname(target).toLowerCase()];
    if (!type || !target) return undefined;
    const file = target.startsWith("/")
      ? join(root, posix.normalize(target))
      : join(root, dirname(path), target);
    try {
      if (statSync(file).size > maxBytes) return undefined;
      return `data:${type};base64,${readFileSync(file).toString("base64")}`;
    } catch {
      return undefined;
    }
  };
}

let bundledMermaid: string | false | undefined;
function loadBundledMermaid(): string | false {
  if (bundledMermaid === undefined) {
    try {
      const require = createRequire(import.meta.url);
      bundledMermaid = readFileSync(require.resolve("mermaid/dist/mermaid.min.js"), "utf8");
    } catch {
      bundledMermaid = false;
    }
  }
  return bundledMermaid;
}

interface ViewerAssets {
  readonly viewer: string;
  readonly app: string;
  readonly reader: string;
  readonly fonts: string;
}
let viewerAssetCache: ViewerAssets | undefined;
/** The prebuilt browser client (see scripts/build-viewer.mjs). */
function viewerAssets(): ViewerAssets {
  if (!viewerAssetCache) {
    const read = (name: string): string => {
      try {
        return readFileSync(new URL(`./assets/${name}`, import.meta.url), "utf8");
      } catch {
        throw new Error(
          `kiara-viz: viewer asset "${name}" is missing — run \`npm run build:viewer\` first.`,
        );
      }
    };
    viewerAssetCache = {
      viewer: read("viewer.js"),
      app: read("app.css"),
      reader: read("reader.css"),
      fonts: read("fonts.css"),
    };
  }
  return viewerAssetCache;
}

/** CSS that cannot close its `<style>`/`<script>` container early. */
function styleText(css: string): string {
  return css.replace(/<\/(style|script)/gi, "<\\/$1");
}

/** A `<script>` element for arbitrary JS that cannot terminate early. */
function inlineScript(source: string): string {
  if (!/<\/script|<!--|<script/i.test(source)) return `<script>${source}</script>`;
  const encoded = Buffer.from(source, "utf8").toString("base64");
  return `<script>(0,eval)(new TextDecoder().decode(Uint8Array.from(atob("${encoded}"),function(c){return c.charCodeAt(0)})))</script>`;
}

function renderHtml(content: string): RenderedDoc {
  const titleTag = content.match(TITLE_TAG);
  const body = content.match(BODY_TAG)?.[1] ?? content;
  const h1 = body.match(FIRST_H1);
  const title = titleTag ? stripTags(titleTag[1]) : h1 ? stripTags(h1[1]) : undefined;
  return { ...(title ? { title } : {}), meta: {}, html: body, relations: [] };
}

function fallbackTitle(path: string): string {
  const file = path.split("/").pop() ?? path;
  return file.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
}

const DOC_TARGET = /\.(md|markdown|mdx|html?)$/i;

/**
 * The href, when it is a relative link to a doc file that stays inside the
 * corpus root. Site-absolute (`/x/`), external, anchor-only and asset links
 * are never reported: they may be valid outside this folder.
 */
function brokenCandidate(href: string, path: string): string | null {
  const raw = href.trim();
  if (!raw || raw.startsWith("#") || raw.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  let target = raw.split("#")[0].split("?")[0];
  try {
    target = decodeURIComponent(target);
  } catch {
    // keep as written
  }
  if (!DOC_TARGET.test(target)) return null;
  const joined = posix.normalize(posix.join(posix.dirname(path), target));
  if (joined.startsWith("..")) return null;
  return raw;
}

/**
 * Tag resolvable in-corpus links with `data-kiara-path` so the viewer opens
 * them in the overlay, and collect each link's visible text for edge labels.
 */
function annotateLinks(
  html: string,
  path: string,
  corpusFiles: ReadonlySet<string>,
  labels: Map<string, Set<string>>,
  broken: Set<string>,
): string {
  return html.replace(ANCHOR_TAG, (whole, attrs: string, inner: string) => {
    const match = attrs.match(HREF_ATTR);
    const href = match?.[1] ?? match?.[2] ?? match?.[3];
    if (!href) return whole;
    const resolved = resolveLink(decodeEntities(href), path, corpusFiles);
    if (!resolved) {
      const missing = brokenCandidate(decodeEntities(href), path);
      if (missing) broken.add(missing);
      return whole;
    }
    const text = edgeLabelFor(stripTags(inner));
    if (text) {
      const set = labels.get(resolved.path) ?? new Set<string>();
      set.add(text);
      labels.set(resolved.path, set);
    }
    const anchor = resolved.anchor ? ` data-kiara-anchor="${escapeAttr(resolved.anchor)}"` : "";
    return `<a${attrs} data-kiara-path="${escapeAttr(resolved.path)}"${anchor}>${inner}</a>`;
  });
}

/** Build the node/edge data the viewer renders. */
export function buildVizData(documents: readonly IndexDocument[], options: VizOptions = {}): VizData {
  const updatedOf = (path: string): string | undefined => options.modified?.(path);
  const corpusFiles = new Set(documents.map((document) => document.path));
  const graph = buildGraph(documents, { graphDepth: "section" });
  const pathOf = new Map<string, string>();
  for (const node of graph.nodes) {
    if (node.type === "document") pathOf.set(node.id, node.path);
  }

  const linkText = new Map<string, Map<string, Set<string>>>();
  const nodes: VizNode[] = [...documents]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((document) => {
      const isHtml = HTML_EXTENSIONS.has(extname(document.path).toLowerCase());
      const rendered = isHtml ? renderHtml(document.content) : renderMarkdown(document.content);
      const labels = new Map<string, Set<string>>();
      linkText.set(document.path, labels);
      for (const [label, href] of rendered.relations) {
        const resolved = resolveLink(href, document.path, corpusFiles);
        if (!resolved) continue;
        const set = labels.get(resolved.path) ?? new Set<string>();
        set.add(label);
        labels.set(resolved.path, set);
      }
      const broken = new Set<string>();
      const html = inlineImages(
        addHeadingIds(annotateLinks(rendered.html, document.path, corpusFiles, labels, broken)),
        document.path,
        options.loadImage,
      );
      const slash = document.path.indexOf("/");
      return {
        id: document.path,
        title: rendered.title || fallbackTitle(document.path),
        group: slash === -1 ? "" : document.path.slice(0, slash),
        format: isHtml ? "html" : "markdown",
        meta: rendered.meta,
        html,
        ...(options.assetBase ? { base: options.assetBase(document.path) } : {}),
        ...(MERMAID_CLASS.test(html) ? { diagrams: true } : {}),
        ...(broken.size > 0 ? { broken: [...broken].sort() } : {}),
        ...(updatedOf(document.path) ? { updated: updatedOf(document.path) } : {}),
      };
    });

  const edges = new Map<string, { from: string; to: string; labels: Set<string> }>();
  for (const edge of graph.edges) {
    if (edge.type !== "links_to") continue;
    const from = pathOf.get(edge.from);
    const to = pathOf.get(edge.to);
    if (!from || !to) continue;
    const key = `${from}\u0000${to}`;
    const entry = edges.get(key) ?? { from, to, labels: new Set<string>() };
    const texts = linkText.get(from)?.get(to);
    if (texts && texts.size > 0) for (const text of texts) entry.labels.add(text);
    else entry.labels.add("links to");
    edges.set(key, entry);
  }

  return {
    title: options.title ?? "Docs graph",
    nodes,
    edges: [...edges.values()].map((edge) => {
      const labels = [...edge.labels];
      const specific = labels.filter((label) => label !== "links to");
      return { from: edge.from, to: edge.to, labels: specific.length > 0 ? specific : labels };
    }),
    ...(options.search === false
      ? {}
      : {
          search: bundleFromGraph(graph, {
            meta: buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS),
          }),
        }),
  };
}

/** JSON that is safe inside a `<script>` element (no `</script>` breakout). */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Render the complete, self-contained viewer page. */
export function renderGraphHtml(
  documents: readonly IndexDocument[],
  options: VizOptions & VizPageOptions = {},
): string {
  return renderVizPage(buildVizData(documents, options), options);
}

/** Render the viewer page for already-built viz data. */
export function renderVizPage(data: VizData, options: VizPageOptions = {}): string {
  const needsMermaid = data.nodes.some((node) => node.diagrams);
  const mermaid = needsMermaid ? (options.mermaidScript ?? loadBundledMermaid()) : false;
  const assets = viewerAssets();
  const title = escapeHtml(data.title);
  return VIEWER_TEMPLATE.replaceAll("__KIARA_TITLE__", () => title)
    .replace("__KIARA_FONTS__", () => styleText(assets.fonts))
    .replace("__KIARA_CSS__", () => styleText(assets.app))
    .replace("__KIARA_READER_CSS__", () => styleText(assets.reader))
    .replace("__KIARA_DATA__", () => scriptJson(data))
    .replace("__KIARA_MERMAID__", () => (mermaid ? inlineScript(mermaid) : ""))
    .replace("__KIARA_APP__", () => inlineScript(assets.viewer));
}
