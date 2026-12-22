/**
 * Link extraction and resolution (plan §6): markdown (inline +
 * reference-style) and HTML anchors, resolved against the corpus file set.
 * Only intra-corpus document links become `links_to` edges — external,
 * anchor-only and self links are counted by the caller, never edged.
 */

/** A link exactly as written in a source document. */
export interface RawLink {
  /** The href as written (before decoding or fragment splitting). */
  readonly href: string;
  /** Where in the source the link appears (for diagnostics/tests). */
  readonly kind: "markdown-inline" | "markdown-reference" | "html";
}

/** A successfully resolved intra-corpus link target. */
export interface ResolvedLink {
  /** Corpus-relative POSIX path of the target document. */
  readonly path: string;
  /** Fragment (`#section`) when the href carried one. */
  readonly anchor?: string;
}

const INLINE_LINK = /(?<!!)\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const REFERENCE_DEFINITION = /^[ \t]*\[[^\]]+\]:[ \t]+(\S+)[ \t]*$/gm;
const HTML_ANCHOR = /<a\b[^>]*>/gi;
const HTML_HREF = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/** Extract every link href from markdown text (inline + reference-style). */
export function extractMarkdownLinks(markdown: string): RawLink[] {
  const links: RawLink[] = [];
  for (const match of markdown.matchAll(INLINE_LINK)) {
    links.push({ href: match[1], kind: "markdown-inline" });
  }
  for (const match of markdown.matchAll(REFERENCE_DEFINITION)) {
    links.push({ href: match[1], kind: "markdown-reference" });
  }
  return links;
}

/** Extract every `<a href>` value from HTML text. */
export function extractHtmlLinks(html: string): RawLink[] {
  const links: RawLink[] = [];
  for (const match of html.matchAll(HTML_ANCHOR)) {
    const href = match[0].match(HTML_HREF);
    const value = href?.[1] ?? href?.[2] ?? href?.[3];
    if (value) links.push({ href: value, kind: "html" });
  }
  return links;
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Normalize `./`, `../` and duplicate slashes; returns "" for the root itself. */
function normalizePosix(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

function splitFragment(href: string): { path: string; fragment?: string } {
  const hash = href.indexOf("#");
  if (hash === -1) return { path: href };
  return { path: href.slice(0, hash), fragment: href.slice(hash + 1) };
}

function markdownSwapCandidates(path: string): string[] {
  if (/\.html?$/i.test(path)) {
    return [path.replace(/\.html?$/i, ".md"), path.replace(/\.html?$/i, ".markdown")];
  }
  return [];
}

/**
 * Resolve one href against the corpus. Returns `null` for external schemes
 * (http, mailto, tel…), protocol-relative and site-absolute URLs, pure
 * anchors, unresolvable targets and self-links — the caller edges only what
 * resolves.
 */
export function resolveLink(
  href: string,
  sourcePath: string,
  corpusFiles: ReadonlySet<string>,
): ResolvedLink | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) return null; // pure anchor: self-link
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null; // http:, mailto:, tel:, …
  if (trimmed.startsWith("//")) return null; // protocol-relative
  if (trimmed.startsWith("/")) return null; // site-absolute: not corpus-relative

  const { path: rawPath, fragment } = splitFragment(trimmed);
  const decoded = safeDecode(rawPath);
  const dir = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/")) : "";
  const joined = normalizePosix(`${dir}/${decoded}`);
  if (!joined) return null;

  const candidates = [joined, ...markdownSwapCandidates(joined)];
  for (const extension of ["index.md", "index.markdown", "index.html"]) {
    candidates.push(`${joined}/${extension}`);
  }

  for (const candidate of candidates) {
    if (corpusFiles.has(candidate)) {
      if (candidate === sourcePath) return null; // self-link
      return { path: candidate, ...(fragment ? { anchor: fragment } : {}) };
    }
  }
  return null;
}