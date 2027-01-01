/**
 * Link extraction and resolution: markdown (inline + reference-style) and
 * HTML anchors, resolved against the corpus file set with the OKF v0.3 §6
 * rules — relative targets resolve from the linking file's directory,
 * `/`-rooted targets from the corpus (bundle) root, URI schemes are external,
 * and anything that escapes the root is external. Only intra-corpus document
 * links become `links_to` edges; broken links are accepted and ignored.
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

const FENCE = /^(?:```|~~~)/;

/** Split markdown into prose / fenced-code segments so link handling never touches code samples. */
function splitFences(markdown: string): { code: boolean; text: string }[] {
  const segments: { code: boolean; lines: string[] }[] = [];
  let current = { code: false, lines: [] as string[] };
  for (const line of markdown.split("\n")) {
    const isFence = FENCE.test(line.trimStart());
    if (isFence && !current.code) {
      segments.push(current);
      current = { code: true, lines: [line] };
    } else if (isFence && current.code) {
      current.lines.push(line);
      segments.push(current);
      current = { code: false, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  segments.push(current);
  return segments
    .filter((segment) => segment.lines.length > 0)
    .map((segment) => ({ code: segment.code, text: segment.lines.join("\n") }));
}

/** Extract every link href from markdown text (inline + reference-style), skipping code fences. */
export function extractMarkdownLinks(markdown: string): RawLink[] {
  const links: RawLink[] = [];
  for (const { code, text: segment } of splitFences(markdown)) {
    if (code) continue;
    for (const match of segment.matchAll(INLINE_LINK)) {
      links.push({ href: match[1], kind: "markdown-inline" });
    }
    for (const match of segment.matchAll(REFERENCE_DEFINITION)) {
      links.push({ href: match[1], kind: "markdown-reference" });
    }
  }
  return links;
}

/**
 * Rewrite every link target in markdown (inline + reference definitions,
 * outside code fences). `rewrite` returns the new href, or `null` to keep it.
 */
export function rewriteMarkdownLinks(
  markdown: string,
  rewrite: (href: string) => string | null,
): string {
  return splitFences(markdown)
    .map(({ code, text: segment }) => {
      if (code) return segment;
      return segment
        .replace(INLINE_LINK, (match: string, href: string) => {
          const next = rewrite(href);
          return next === null ? match : replaceAfter(match, "](", href, next);
        })
        .replace(REFERENCE_DEFINITION, (match: string, href: string) => {
          const next = rewrite(href);
          return next === null ? match : replaceAfter(match, "]:", href, next);
        });
    })
    .join("\n");
}

function replaceAfter(text: string, marker: string, from: string, to: string): string {
  const at = text.indexOf(from, text.indexOf(marker) + marker.length);
  return text.slice(0, at) + to + text.slice(at + from.length);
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

/**
 * Normalize `./`, `../` and duplicate slashes; returns "" for the root itself
 * and `null` when the path climbs above the root (OKF §6: external).
 */
function normalizePosix(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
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
    return [path.replace(/\.html?$/i, ".md"), path.replace(/\.html?$/i, ".markdown"), path.replace(/\.html?$/i, ".mdx")];
  }
  return [];
}

/**
 * Resolve one href against the corpus. `/`-rooted targets resolve from the
 * corpus root. Returns `null` for external schemes (http, mailto, tel…),
 * protocol-relative URLs, targets outside the root, pure anchors,
 * unresolvable (broken) targets and self-links — the caller edges only what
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

  const { path: rawPath, fragment } = splitFragment(trimmed);
  const decoded = safeDecode(rawPath);
  const dir = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/")) : "";
  const base = decoded.startsWith("/") ? "" : dir; // `/`-rooted: from the corpus root
  const joined = normalizePosix(`${base}/${decoded}`);
  if (!joined) return null;

  // `/`-rooted links are often site URLs (`/docs/concepts/x/`) whose leading
  // segments are not part of the corpus: retry with them dropped, longest first.
  const roots = [joined];
  if (base === "" && decoded.startsWith("/")) {
    const parts = joined.split("/");
    for (let i = 1; i < parts.length; i++) roots.push(parts.slice(i).join("/"));
  }
  const candidates: string[] = [];
  for (const root of roots) {
    candidates.push(root, ...markdownSwapCandidates(root));
    if (!/\.[a-z0-9]+$/i.test(root)) candidates.push(`${root}.md`, `${root}.mdx`);
    for (const extension of ["index.md", "_index.md", "index.mdx", "index.markdown", "index.html"]) {
      candidates.push(`${root}/${extension}`);
    }
  }

  for (const candidate of candidates) {
    if (corpusFiles.has(candidate)) {
      if (candidate === sourcePath) return null; // self-link
      return { path: candidate, ...(fragment ? { anchor: fragment } : {}) };
    }
  }
  return null;
}