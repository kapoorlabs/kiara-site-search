/**
 * Knowledge-graph builder (plan §6): documents → OKF graph.
 * Hierarchy: root → document → heading → section → paragraph, with
 * `links_to` edges between documents that reference each other.
 */
import { extname } from "node:path";
import { extractHtmlLinks, extractMarkdownLinks, resolveLink } from "./links.js";
import { htmlTitle, htmlToText } from "../html.js";
import { parseFrontMatter } from "../markdown.js";
import { humanizeBasename, toUrl, type IndexDocument } from "../indexer.js";
import type { FieldSpec } from "../types.js";
import {
  normalizeText,
  normalizeTextRaw,
  buildFileTerms,
  type NormalizeOptions,
} from "../pipeline/normalize.js";
import { OkfBuilder } from "./okf.js";
import { buildSynonymMap } from "../pipeline/synonyms.js";
import { parseMarkdownTree, type HeadingTreeNode, type MarkdownBlock } from "./markdown-tree.js";
import type { OkfGraph } from "./model.js";

export const GRAPH_GENERATOR = "kiara-site-search/0.2.0";

export type GraphDepth = "paragraph" | "section";

export interface GraphBuildOptions {
  /** Prefix prepended to page URLs, e.g. "/docs/". */
  readonly baseUrl?: string;
  /** Root node label (default: "docs"). */
  readonly rootLabel?: string;
  /** Extra structured fields collected from front matter (coerces attrs). */
  readonly fields?: readonly FieldSpec[];
  /** Stop-word list override (default: built-in Snowball list). */
  readonly stopwordList?: readonly string[];
  /** Synonym-group override (default: built-in WordNet-derived seed). */
  readonly synonymGroups?: readonly (readonly string[])[];
  /** Run the normalization pipeline (default true; false = raw tokens). */
  readonly normalize?: boolean;
  /** Deepest content node kept in the graph (default "paragraph"). */
  readonly graphDepth?: GraphDepth;
  /** Generator stamp (default: this package's name/version). */
  readonly generator?: string;
  /** Fixed `created` timestamp (tests; default: now). */
  readonly created?: string;
}

const HTML_EXTENSIONS = new Set([".html", ".htm"]);

/**
 * Build the OKF knowledge graph for a corpus. Documents are processed in
 * sorted-path order so node ids are deterministic.
 */
export function buildGraph(
  documents: readonly IndexDocument[],
  options: GraphBuildOptions = {},
): OkfGraph {
  const normalize = options.normalize !== false;
  const depth = options.graphDepth ?? "paragraph";
  const normOpts: NormalizeOptions = {
    stopwords: options.stopwordList ? new Set(options.stopwordList) : undefined,
    synonyms: options.synonymGroups ? buildSynonymMap(options.synonymGroups) : undefined,
  };
  const termsOf = (raw: string) =>
    normalize ? normalizeText(raw, normOpts).terms : normalizeTextRaw(raw).terms;

  const builder = new OkfBuilder();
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
      terms: buildFileTerms(document.path, parsed.title, normOpts),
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
        anchor: uniqueAnchor(node.text, parsed.usedAnchors),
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
        builder.addContains(sectionId, builder.addParagraph({ text: block.text, terms: termsOf(block.plain) }));
      }
      for (const child of node.children) emitHeading(child, headingId);
    };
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
            builder.addParagraph({ text: block.text, terms: termsOf(block.plain) }),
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

/** Add a leaf section carrying its whole span (depth-capped graphs). */
function addSectionLeaf(
  builder: OkfBuilder,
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
  return blocks.map((block) => block.plain).join(" ");
}

function blocksDisplayText(blocks: readonly MarkdownBlock[]): string {
  return blocks.map((block) => block.text).join("\n");
}

function uniqueAnchor(text: string, used: Set<string>): string {
  const base = slugify(text) || "section";
  let anchor = base;
  for (let suffix = 2; used.has(anchor); suffix++) anchor = `${base}-${suffix}`;
  used.add(anchor);
  return anchor;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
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
  const { frontMatter, body } = parseFrontMatter(document.content);
  const tree = parseMarkdownTree(body);
  return {
    title: frontMatter.title ?? tree.title ?? humanizeBasename(document.path),
    attrs: coerceAttrs(frontMatter, fields),
    headings: tree.headings,
    preamble: tree.preamble,
    links: extractMarkdownLinks(body),
    usedAnchors: new Set(),
  };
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
    for (const match of segment.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const text = htmlToText(match[2]);
      if (!text) continue;
      const block: MarkdownBlock = { text, plain: text };
      if (owner) owner.push(block);
      else preamble.push(block);
    }
  };

  const segments = body.split(/(<h[2-6][^>]*>[\s\S]*?<\/h[2-6]>)/i);
  for (const segment of segments) {
    const heading = /^<h([2-6])[^>]*>([\s\S]*?)<\/h\1>$/i.exec(segment);
    if (heading) {
      const level = Number(heading[1]);
      const text = htmlToText(heading[2]);
      if (!text) continue;
      while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
      const node: HeadingTreeNode = { level, text, blocks: [], children: [] };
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

/** Front-matter → node attrs: coerced per FieldSpec, otherwise string data. */
function coerceAttrs(
  frontMatter: Record<string, string>,
  fields: readonly FieldSpec[],
): Record<string, string | number | boolean | string[]> {
  const attrs: Record<string, string | number | boolean | string[]> = {};
  for (const [key, value] of Object.entries(frontMatter)) {
    const spec = fields.find((candidate) => candidate.name.toLowerCase() === key);
    if (spec?.type === "number") {
      const parsed = Number(value);
      attrs[key] = Number.isNaN(parsed) ? value : parsed;
    } else if (spec?.type === "boolean") {
      attrs[key] = value === "true";
    } else if (value.includes(",")) {
      const items = value.split(",").map((item) => item.trim()).filter(Boolean);
      attrs[key] = items.length > 1 ? items : value;
    } else {
      attrs[key] = value;
    }
  }
  return attrs;
}