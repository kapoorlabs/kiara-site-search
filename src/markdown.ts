export interface MarkdownSection {
  heading: string;
  text: string;
}

export interface ParsedMarkdown {
  frontMatter: Record<string, string>;
  title: string | null;
  sections: MarkdownSection[];
}

export function parseFrontMatter(content: string): {
  frontMatter: Record<string, string>;
  body: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content.trimStart());
  if (!match) {
    return { frontMatter: {}, body: content };
  }
  const frontMatter: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) continue;
    let value = pair[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else if (value.startsWith("[")) {
      value = value
        .replace(/[[\]"]/g, "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .join(", ");
    }
    frontMatter[pair[1].toLowerCase()] = value;
  }
  return { frontMatter, body: content.slice(match[0].length) };
}

export function stripMarkdownToText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1");
}

export function cleanText(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function markdownTitle(body: string): string | null {
  const heading = /^#\s+(.+)$/m.exec(body);
  return heading ? heading[1].trim() : null;
}

export function markdownToSections(body: string): MarkdownSection[] {
  const sections: MarkdownSection[] = [];
  let heading = "";
  let lines: string[] = [];
  const flush = () => {
    const text = cleanText(stripMarkdownToText(lines.join("\n")));
    if (text) sections.push({ heading, text });
  };
  for (const line of body.split(/\r?\n/)) {
    const h2 = /^##\s+(.*)$/.exec(line);
    if (h2) {
      flush();
      heading = h2[1].trim();
      lines = [];
      continue;
    }
    lines.push(line);
  }
  flush();
  return sections;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}

/** Blank top-level MDX import/export blocks, keeping line numbers intact. */
export function blankMdxEsm(content: string): string {
  let fence = "";
  let inEsm = false;
  let blockStart = true;
  return content
    .split("\n")
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = "";
        blockStart = false;
        return line;
      }
      if (inEsm && line.trim() !== "") return "";
      inEsm = false;
      if (marker) {
        fence = marker;
        blockStart = false;
        return line;
      }
      if (blockStart && /^(?:import|export)\s/.test(line)) {
        inEsm = true;
        return "";
      }
      blockStart = line.trim() === "" || line.trim() === "---";
      return line;
    })
    .join("\n");
}