/**
 * Recursive markdown heading parser (plan §6) — replaces `markdownToSections`
 * in the indexer only (the v0.1 helper stays exported for compatibility).
 *
 * Produces a heading tree: H1 is the document title, H2–H6 nest by level,
 * each heading's direct content span is kept as paragraph blocks, and code
 * fences are honored (fence content stays in display text and in `searchable`;
 * only `plain` leaves it out of term mining).
 */

/** One blank-line-separated content block. */
export interface MarkdownBlock {
  /** Display text: markdown stripped, fenced code content preserved. */
  readonly text: string;
  /** Fence-free text — the OKF description source. */
  readonly plain: string;
  /** Text that search matches: like `plain`, plus fenced code content. */
  readonly searchable: string;
}

export interface HeadingTreeNode {
  /** 2–6. */
  level: number;
  text: string;
  /** Explicit id from {#id} or an HTML id attribute. */
  anchor?: string;
  /** Direct content span (content before any deeper heading). */
  blocks: MarkdownBlock[];
  children: HeadingTreeNode[];
}

export interface ParsedMarkdownTree {
  /** First H1, or null. */
  title: string | null;
  /** Paragraph blocks before the first heading. */
  preamble: MarkdownBlock[];
  /** Top-level heading trees (H2, or deeper headings when no H2 exists). */
  headings: HeadingTreeNode[];
}

const HEADING = /^(#{1,6})[ \t]+(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

const HEADING_ID = /^(.*?)\s*\{#([\p{L}\p{M}\p{N}_.:-]+)(?:\s[^}]*)?\}$/u;

/** Split a trailing `{#id}` from heading text. */
export function splitHeadingId(text: string): { text: string; id?: string } {
  const match = HEADING_ID.exec(text.trim());
  return match && match[1] ? { text: match[1], id: match[2] } : { text };
}

interface Span {
  lines: string[];
  fenced: boolean;
}

export function parseMarkdownTree(body: string): ParsedMarkdownTree {
  const tree: ParsedMarkdownTree = { title: null, preamble: [], headings: [] };
  const stack: HeadingTreeNode[] = [];
  const blocks: MarkdownBlock[] = [];
  const blockTargets: (HeadingTreeNode["blocks"] | typeof tree.preamble)[] = [];

  let span: Span | null = null;
  let inFence = false;
  let fenceOpener = "";

  const target = (): HeadingTreeNode["blocks"] | typeof tree.preamble =>
    stack.length > 0 ? stack[stack.length - 1].blocks : tree.preamble;

  const flush = () => {
    if (!span || span.lines.every((line) => !line.trim())) {
      span = null;
      return;
    }
    const raw = span.lines.join("\n").trim();
    let text: string;
    let plain: string;
    let searchable: string;
    if (span.fenced) {
      // Keep fenced code content in the display text; `plain` mines terms fence-free.
      const withoutFences = raw.replace(/```[\s\S]*?```/g, " ").replace(/~{3,}[\s\S]*?~{3,}/g, " ");
      const code = raw
        .split(/\r?\n/)
        .filter((line) => !FENCE.test(line))
        .join("\n")
        .trim();
      text = [stripInline(withoutFences), code].filter(Boolean).join("\n").trim();
      plain = withoutFences;
      searchable = [withoutFences.trim(), code].filter(Boolean).join("\n");
    } else {
      text = stripInline(raw);
      plain = raw;
      searchable = raw;
    }
    if (text || plain) {
      blocks.push({ text, plain, searchable });
      blockTargets.push(target());
    }
    span = null;
  };

  for (const line of body.split(/\r?\n/)) {
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch) {
      if (!inFence) {
        flush();
        inFence = true;
        fenceOpener = fenceMatch[1];
        span = { lines: [line], fenced: true };
      } else if (fenceMatch[1][0] === fenceOpener[0] && fenceMatch[1].length >= fenceOpener.length) {
        inFence = false;
        span?.lines.push(line);
        flush();
      } else {
        span?.lines.push(line);
      }
      continue;
    }
    if (inFence) {
      span?.lines.push(line);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      const { text, id } = splitHeadingId(heading[2].replace(/ +#+\s*$/, "").trim());
      if (level === 1 && tree.title === null) {
        tree.title = text;
        continue;
      }
      const nodeLevel = level === 1 ? 2 : level; // extra H1s degrade to H2
      while (stack.length > 0 && stack[stack.length - 1].level >= nodeLevel) stack.pop();
      const node: HeadingTreeNode = {
        level: nodeLevel,
        text,
        ...(id ? { anchor: id } : {}),
        blocks: [],
        children: [],
      };
      const parent = stack.length > 0 ? stack[stack.length - 1] : null;
      if (parent) parent.children.push(node);
      else tree.headings.push(node);
      stack.push(node);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (!span) span = { lines: [], fenced: false };
    span.lines.push(line);
  }
  flush();

  // Distribute blocks to their owning heading (or the preamble).
  blocks.forEach((block, index) => blockTargets[index]?.push(block));
  return tree;
}

/** Markdown → display text, preserving fenced code content. */
function stripInline(raw: string): string {
  return raw
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}