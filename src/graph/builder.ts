/**
 * Knowledge-graph builder: documents → in-memory knowledge graph.
 * Hierarchy: root → document → heading → section → paragraph, with
 * `links_to` edges between documents that reference each other — through
 * body links or OKF path fields in front matter (`resource`,
 * `superseded_by`, `sources[].resource`, …).
 */
import { extname } from "node:path";
import { extractHtmlLinks, extractMarkdownLinks, resolveLink } from "./links.js";
import { htmlTitle, htmlToText } from "../html.js";
import { parseFrontMatterBlock, scalarText } from "../okf/frontmatter.js";
import { humanizeBasename, toUrl, type IndexDocument } from "../indexer.js";
import type { FieldSpec } from "../types.js";
import { normalizeTextRaw, buildFileTermsRaw } from "../pipeline/normalize.js";
import { GraphBuilder } from "./graph.js";
import { parseMarkdownTree, splitHeadingId, type HeadingTreeNode, type MarkdownBlock } from "./markdown-tree.js";
import type { KnowledgeGraph } from "./model.js";

export const GRAPH_GENERATOR = "kiara-site-search/0.7.0";

export type GraphDepth = "paragraph" | "section";

export interface GraphBuildOptions {
  /** Prefix prepended to page URLs, e.g. "/docs/". */
  readonly baseUrl?: string;
  /** Root node label (default: "docs"). */
  readonly rootLabel?: string;
  /** Extra structured fields collected from front matter (coerces attrs). */
  readonly fields?: readonly FieldSpec[];
  /** Deepest content node kept in the graph (default "paragraph"). */
  readonly graphDepth?: GraphDepth;
  /** Generator stamp (default: this package's name/version). */
  readonly generator?: string;
  /** Fixed `created` timestamp (tests; default: now). */
  readonly created?: string;
}

const HTML_EXTENSIONS = new Set([".html", ".htm"]);

// td, th and dd are absent so a table row, or a term and its definition, stays one passage.
const HTML_BLOCK_BREAK =
  /<dt\b[^>]*>|<\/?(?:address|article|aside|blockquote|body|caption|details|div|dl|fieldset|figcaption|figure|footer|form|header|hr|html|li|main|nav|ol|p|pre|section|summary|table|tbody|tfoot|thead|tr|ul)\b[^>]*>/gi;

/**
 * Build the knowledge graph for a corpus. Documents are processed in
 * sorted-path order so node ids are deterministic.
 */
export function buildGraph(
  documents: readonly IndexDocument[],
  options: GraphBuildOptions = {},
): KnowledgeGraph {
  const depth = options.graphDepth ?? "paragraph";
  // Graphs are pipeline-free: node terms hold raw tokens. The normalization
  // pipeline applies at projection time (bundleFromGraph), driven by the
  // bundle meta — source documents stay human-readable and lexicon-independent.
  const termsOf = (raw: string) => normalizeTextRaw(raw).terms;

  const builder = new GraphBuilder();
  const root = builder.addRoot(options.rootLabel ?? "docs");
  const sorted = [...documents].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const corpusFiles = new Set(sorted.map((document) => document.path));

  /** Deferred link edges: target paths become node ids once all docs exist. */
  const pendingLinks: { from: string; to: string; via: string; anchor?: string }[] = [];
  const pathToId = new Map<string, string>();

  for (const document of sorted) {
    const isHtml = HTML_EXTENSIONS.has(extname(document.path).toLowerCase());
    const url = toUrl(document.path, options.baseUrl ?? "");
    const parsed = isHtml
      ? parseHtmlDocument(document)
      : parseMarkdownDocument(document, options.fields ?? []);

    const docId = builder.addDocument({
      path: document.path,
      terms: buildFileTermsRaw(document.path, parsed.title),
      ...(parsed.title ? { title: parsed.title } : {}),
      ...(url ? { url } : {}),
      ...(Object.keys(parsed.attrs).length > 0 ? { attrs: parsed.attrs } : {}),
    });
    pathToId.set(document.path, docId);
    builder.addContains(root, docId);

    const emitHeading = (node: HeadingTreeNode, parentId: string): void => {
      const headingId = builder.addHeading({
        level: node.level,
        text: node.text,
        terms: termsOf(node.text),
        anchor: node.anchor ?? uniqueAnchor(node.text, parsed.usedAnchors),
      });
      builder.addContains(parentId, headingId);
      if (depth === "section") {
        builder.addContains(headingId, addSectionLeaf(builder, node.blocks, termsOf, headingId));
        return;
      }
      const sectionId = builder.addSection({
        terms: termsOf(blocksPlainText(node.blocks)),
        headingId,
      });
      builder.addContains(headingId, sectionId);
      for (const block of node.blocks) {
        builder.addContains(sectionId, builder.addParagraph({ text: block.text, terms: termsOf(block.searchable) }));
      }
      for (const child of node.children) emitHeading(child, headingId);
    };
    const reserveAnchors = (nodes: readonly HeadingTreeNode[]): void => {
    for (const node of nodes) {
      if (node.anchor) parsed.usedAnchors.add(node.anchor);
      reserveAnchors(node.children);
    }
  };
  reserveAnchors(parsed.headings);
  for (const heading of parsed.headings) emitHeading(heading, docId);

    if (parsed.preamble.length > 0) {
      // Content before the first heading attaches to an implicit section.
      const sectionId =
        depth === "section"
          ? addSectionLeaf(builder, parsed.preamble, termsOf)
          : builder.addSection({ terms: termsOf(blocksPlainText(parsed.preamble)) });
      builder.addContains(docId, sectionId);
      if (depth === "paragraph") {
        for (const block of parsed.preamble) {
          builder.addContains(
            sectionId,
            builder.addParagraph({ text: block.text, terms: termsOf(block.searchable) }),
          );
        }
      }
    }

    for (const link of parsed.links) {
      const resolved = resolveLink(link.href, document.path, corpusFiles);
      if (resolved) {
        pendingLinks.push({ from: docId, to: resolved.path, via: link.href, ...(resolved.anchor ? { anchor: resolved.anchor } : {}) });
      }
    }
  }

  for (const link of pendingLinks) {
    const toId = pathToId.get(link.to);
    if (toId) builder.addLink(link.from, toId, link.via, link.anchor);
  }

  return builder.build(options.generator ?? GRAPH_GENERATOR, options.created);
}

/** A paragraph of a document in reading order, with its heading lineage. */
export interface DocumentParagraph {
  /** Display text (code included). */
  readonly text: string;
  /** Term source (fenced code included), as indexed. */
  readonly plain: string;
  readonly headings: readonly string[];
}

/** Paragraph blocks of one document, parsed exactly as `buildGraph` parses them. */
export function documentParagraphs(document: IndexDocument): DocumentParagraph[] {
  const isHtml = HTML_EXTENSIONS.has(extname(document.path).toLowerCase());
  const parsed = isHtml ? parseHtmlDocument(document) : parseMarkdownDocument(document, []);
  const out: DocumentParagraph[] = parsed.preamble.map((block) => ({ text: block.text, plain: block.searchable, headings: [] }));
  const walk = (node: HeadingTreeNode, lineage: readonly string[]): void => {
    const headings = [...lineage, node.text];
    for (const block of node.blocks) out.push({ text: block.text, plain: block.searchable, headings });
    for (const child of node.children) walk(child, headings);
  };
  for (const heading of parsed.headings) walk(heading, []);
  return out;
}

/** Add a leaf section carrying its whole span (depth-capped graphs). */
function addSectionLeaf(
  builder: GraphBuilder,
  blocks: readonly MarkdownBlock[],
  termsOf: (raw: string) => string[],
  headingId?: string,
): string {
  return builder.addSection({
    terms: termsOf(blocksPlainText(blocks)),
    text: blocksDisplayText(blocks),
    ...(headingId ? { headingId } : {}),
  });
}

function blocksPlainText(blocks: readonly MarkdownBlock[]): string {
  return blocks.map((block) => block.searchable).join(" ");
}

function blocksDisplayText(blocks: readonly MarkdownBlock[]): string {
  return blocks.map((block) => block.text).join("\n");
}

function uniqueAnchor(text: string, used: Set<string>): string {
  const base = slugify(text) || "section";
  let anchor = base;
  for (let suffix = 1; used.has(anchor); suffix++) anchor = `${base}-${suffix}`;
  used.add(anchor);
  return anchor;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}

interface ParsedDocument {
  title: string;
  attrs: Record<string, string | number | boolean | string[]>;
  headings: HeadingTreeNode[];
  preamble: MarkdownBlock[];
  links: readonly { href: string }[];
  usedAnchors: Set<string>;
}

function parseMarkdownDocument(document: IndexDocument, fields: readonly FieldSpec[]): ParsedDocument {
  const { data, body } = parseFrontMatterBlock(document.content);
  const frontMatter = data ?? {};
  const tree = parseMarkdownTree(body);
  return {
    title: scalarText(frontMatter.title) ?? tree.title ?? humanizeBasename(document.path),
    attrs: coerceAttrs(frontMatter, fields),
    headings: tree.headings,
    preamble: tree.preamble,
    links: [...extractMarkdownLinks(body), ...pathFieldLinks(frontMatter)],
    usedAnchors: new Set(),
  };
}

/** OKF front-matter fields whose values are paths to other concepts. */
const PATH_FIELDS = ["resource", "superseded_by", "computation"] as const;
const NESTED_PATH_FIELDS = ["executor", "attester"] as const;

/** Links carried by front-matter path fields (OKF §4.2–4.4). */
function pathFieldLinks(frontMatter: Record<string, unknown>): { href: string }[] {
  const hrefs: string[] = [];
  for (const field of PATH_FIELDS) {
    const value = scalarText(frontMatter[field]);
    if (value) hrefs.push(value);
  }
  for (const field of NESTED_PATH_FIELDS) {
    const value = frontMatter[field];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const resource = scalarText((value as Record<string, unknown>).resource);
      if (resource) hrefs.push(resource);
    }
  }
  const sources = frontMatter.sources;
  if (Array.isArray(sources)) {
    for (const source of sources) {
      if (source && typeof source === "object") {
        const resource = scalarText((source as Record<string, unknown>).resource);
        if (resource) hrefs.push(resource);
      }
    }
  }
  return hrefs.map((href) => ({ href }));
}

/** Map an HTML document onto the same tree shape the markdown parser produces. */
function parseHtmlDocument(document: IndexDocument): ParsedDocument {
  const body = document.content
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const headings: HeadingTreeNode[] = [];
  const preamble: MarkdownBlock[] = [];
  const stack: HeadingTreeNode[] = [];
  let owner: HeadingTreeNode["blocks"] | null = null;

  const appendBlocks = (segment: string): void => {
    const withoutTitle = segment.replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi, " ");
    for (const piece of withoutTitle.split(HTML_BLOCK_BREAK)) {
      const text = htmlToText(piece);
      if (!text) continue;
      const block: MarkdownBlock = { text, plain: text, searchable: text };
      if (owner) owner.push(block);
      else preamble.push(block);
    }
  };

  const segments = body.split(/(<h[2-6][^>]*>[\s\S]*?<\/h[2-6]>)/i);
  for (const segment of segments) {
    const heading = /^<h([2-6])([^>]*)>([\s\S]*?)<\/h\1>$/i.exec(segment);
    if (heading) {
      const level = Number(heading[1]);
      const anchor = htmlId(heading[2]);
      const text = htmlToText(heading[3]);
      if (!text) continue;
      while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
      const node: HeadingTreeNode = { level, text, ...(anchor ? { anchor } : {}), blocks: [], children: [] };
      const parent = stack.length > 0 ? stack[stack.length - 1] : null;
      if (parent) parent.children.push(node);
      else headings.push(node);
      stack.push(node);
      owner = node.blocks;
      continue;
    }
    appendBlocks(segment);
  }

  return {
    title: htmlTitle(document.content) ?? firstHeading(body, 1) ?? humanizeBasename(document.path),
    attrs: {},
    headings,
    preamble,
    links: extractHtmlLinks(document.content),
    usedAnchors: new Set(),
  };
}

function firstHeading(html: string, level: number): string | null {
  const match = new RegExp(`<h${level}[^>]*>([\\s\\S]*?)</h${level}>`, "i").exec(html);
  return match ? htmlToText(match[1]) || null : null;
}

function htmlId(attributes: string): string | undefined {
  const match = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes);
  const id = match?.[1] ?? match?.[2] ?? match?.[3];
  // The map viewer URL-decodes anchors, so a literal % is unsafe.
  return id && /^[^\s%"<>]+$/.test(id) ? id : undefined;
}

/**
 * Front-matter → node attrs. Scalars and lists of scalars are kept (keys keep
 * their case); nested objects are skipped. FieldSpecs coerce numbers and
 * booleans; absent values (null, "", []) are dropped.
 */
function coerceAttrs(
  frontMatter: Record<string, unknown>,
  fields: readonly FieldSpec[],
): Record<string, string | number | boolean | string[]> {
  const attrs: Record<string, string | number | boolean | string[]> = {};
  for (const [key, value] of Object.entries(frontMatter)) {
    const spec = fields.find((candidate) => candidate.name.toLowerCase() === key.toLowerCase());
    if (Array.isArray(value)) {
      const items = value.map(scalarText).filter((item): item is string => item !== undefined);
      if (items.length > 0) attrs[key] = items;
      continue;
    }
    if (value instanceof Date) {
      attrs[key] = value.toISOString();
      continue;
    }
    const text = scalarText(value);
    if (text === undefined) continue;
    if (spec?.type === "number") {
      const parsed = typeof value === "number" ? value : Number(text);
      attrs[key] = Number.isNaN(parsed) ? text : parsed;
    } else if (spec?.type === "boolean") {
      attrs[key] = typeof value === "boolean" ? value : text.toLowerCase() === "true";
    } else if (spec) {
      attrs[key] = text;
    } else {
      attrs[key] = typeof value === "number" || typeof value === "boolean" ? value : text;
    }
  }
  return attrs;
}
