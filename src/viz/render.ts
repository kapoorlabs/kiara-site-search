/**
 * Docs graph visualizer: turns a docs directory or OKF bundle into one
 * self-contained HTML page — files are nodes, links are labelled arrows, and
 * clicking a node opens the rendered file in an overlay.
 */
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, posix } from "node:path";
import { Marked } from "marked";
import { buildGraph } from "../graph/builder.js";
import { resolveLink } from "../graph/links.js";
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
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Give headings ids (when missing) so `#anchor` links scroll inside the overlay. */
function addHeadingIds(html: string): string {
  const seen = new Map<string, number>();
  return html.replace(HEADING_TAG, (whole, level: string, attrs: string, inner: string) => {
    if (/\bid\s*=/.test(attrs)) return whole;
    const base = slugify(stripTags(inner)) || "section";
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;
    return `<h${level} id="${escapeAttr(id)}"${attrs}>${inner}</h${level}>`;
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
  return /^[\w./-]+\.(?:md|markdown|html?)(?:#[\w-]*)?$/i.test(text) || (!/\s/.test(text) && text.includes("/")) ? "links to" : text;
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
  const html = marked
    .parse(body, { async: false })
    .replace(MERMAID_CODE, (_whole, code: string) => `<pre class="mermaid">${code}</pre>`);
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

/**
 * Tag resolvable in-corpus links with `data-kiara-path` so the viewer opens
 * them in the overlay, and collect each link's visible text for edge labels.
 */
function annotateLinks(
  html: string,
  path: string,
  corpusFiles: ReadonlySet<string>,
  labels: Map<string, Set<string>>,
): string {
  return html.replace(ANCHOR_TAG, (whole, attrs: string, inner: string) => {
    const match = attrs.match(HREF_ATTR);
    const href = match?.[1] ?? match?.[2] ?? match?.[3];
    if (!href) return whole;
    const resolved = resolveLink(decodeEntities(href), path, corpusFiles);
    if (!resolved) return whole;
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
      const html = inlineImages(
        addHeadingIds(annotateLinks(rendered.html, document.path, corpusFiles, labels)),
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
  return VIEWER_TEMPLATE.replace("__KIARA_TITLE__", () => escapeHtml(data.title))
    .replace("__KIARA_DATA__", () => scriptJson(data))
    .replace("__KIARA_MERMAID__", () => (mermaid ? inlineScript(mermaid) : ""));
}
