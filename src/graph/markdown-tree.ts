/**
 * Recursive markdown heading parser (plan §6) — replaces `markdownToSections`
 * in the indexer only (the v0.1 helper stays exported for compatibility).
 *
 * Produces a heading tree: H1 is the document title, H2–H6 nest by level,
 * each heading's direct content span is kept as paragraph blocks, and code
 * fences are honored (fence content stays in display text but is excluded
 * from term mining).
 */

/** One blank-line-separated content block. */
export interface MarkdownBlock {
  /** Display text: markdown stripped, fenced code content preserved. */
  readonly text: string;
  /** Fence-free text — the term-mining source. */
  readonly plain: string;
}

export interface HeadingTreeNode {
  /** 2–6. */
  level: number;
  text: string;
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
    if (span.fenced) {
      // Keep fenced code content in the display text; mine terms fence-free.
      const withoutFences = raw.replace(/```[\s\S]*?```/g, " ").replace(/~{3,}[\s\S]*?~{3,}/g, " ");
      const code = raw
        .split(/\r?\n/)
        .filter((line) => !FENCE.test(line))
        .join("\n")
        .trim();
      text = [stripInline(withoutFences), code].filter(Boolean).join("\n").trim();
      plain = withoutFences;
    } else {
      text = stripInline(raw);
      plain = raw;
    }
    if (text || plain) {
      blocks.push({ text, plain });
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
      const text = heading[2].replace(/ +#+\s*$/, "").trim();
      if (level === 1 && tree.title === null) {
        tree.title = text;
        continue;
      }
      const nodeLevel = level === 1 ? 2 : level; // extra H1s degrade to H2
      while (stack.length > 0 && stack[stack.length - 1].level >= nodeLevel) stack.pop();
      const node: HeadingTreeNode = { level: nodeLevel, text, blocks: [], children: [] };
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