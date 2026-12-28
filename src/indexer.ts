import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { htmlTitle, htmlToText } from "./html.js";
import { markdownToSections, markdownTitle, parseFrontMatter, slugify } from "./markdown.js";
import type { FieldSpec, SearchRow, SiteSearchBundle } from "./types.js";

export interface IndexOptions {
  /** Extra structured fields collected from front matter. */
  readonly fields?: readonly FieldSpec[];
  /** Prefix prepended to page URLs, e.g. "/docs/". */
  readonly baseUrl?: string;
}

export interface IndexDocument {
  readonly path: string;
  readonly content: string;
}

const DEFAULT_EXTENSIONS = [".md", ".mdx", ".markdown", ".html", ".htm"];
const HTML_EXTENSIONS = new Set([".html", ".htm"]);
const IGNORED_DIRECTORIES = new Set(["node_modules", "dist", "demo-dist"]);

/** Read a docs directory into in-memory documents (no indexing). */
export async function loadSiteDocuments(
  dir: string,
  extensions: readonly string[] = DEFAULT_EXTENSIONS,
  options: { readonly exclude?: readonly string[]; readonly gitignore?: boolean } = {},
): Promise<IndexDocument[]> {
  const excluded = new Set((options.exclude ?? []).map((path) => resolve(path)));
  const files = await walk(dir, extensions, excluded, options.gitignore !== false, [], gitCaseSetting(dir));
  return Promise.all(
    files.map(async (file) => ({
      path: relative(dir, file.toString("utf8")).replace(/\\/g, "/"),
      content: await readFile(file, "utf8"),
    })),
  );
}

export function indexDocuments(
  documents: readonly IndexDocument[],
  options: IndexOptions = {},
): SiteSearchBundle {
  const fieldSpecs = [...(options.fields ?? [])];
  const declared = new Set(fieldSpecs.map((spec) => spec.name.toLowerCase()));
  const baseUrl = options.baseUrl ?? "";
  const rows: SearchRow[] = [];

  for (const document of documents) {
    const url = toUrl(document.path, baseUrl);
    if (HTML_EXTENSIONS.has(extname(document.path).toLowerCase())) {
      const text = htmlToText(document.content);
      if (!text) continue;
      const title = htmlTitle(document.content) ?? humanizeBasename(document.path);
      rows.push({ url, title, section: "", category: "", tags: "", text });
      continue;
    }

    const { frontMatter, body } = parseFrontMatter(document.content);
    const title = frontMatter.title ?? markdownTitle(body) ?? humanizeBasename(document.path);
    const category = frontMatter.category ?? "";
    const tags = frontMatter.tags ?? "";
    const extra: Record<string, string | number | boolean> = {};
    for (const spec of fieldSpecs) {
      const value = frontMatter[spec.name.toLowerCase()];
      if (value === undefined) continue;
      if (spec.type === "number") extra[spec.name] = Number(value);
      else if (spec.type === "boolean") extra[spec.name] = value === "true";
      else extra[spec.name] = value;
    }

    const sections = markdownToSections(body);
    for (const section of sections) {
      const anchor = section.heading ? `#${slugify(section.heading)}` : "";
      rows.push({
        url: `${url}${anchor}`,
        title,
        section: section.heading,
        category,
        tags,
        text: section.text,
        ...extra,
      });
    }
  }

  return { version: 1, fields: fieldSpecs, rows };
}

export async function indexSite(
  options: { dir: string; extensions?: readonly string[]; gitignore?: boolean } & IndexOptions,
): Promise<SiteSearchBundle> {
  const extensions = options.extensions ?? DEFAULT_EXTENSIONS;
  const files = await walk(options.dir, extensions, new Set(), options.gitignore !== false, [], gitCaseSetting(options.dir));
  const documents = await Promise.all(
    files.map(async (file) => ({
      path: relative(options.dir, file.toString("utf8")).replace(/\\/g, "/"),
      content: await readFile(file, "utf8"),
    })),
  );
  return indexDocuments(documents, options);
}

export function toUrl(path: string, baseUrl: string): string {
  const withoutExtension = path.replace(/\.(mdx?|markdown|html?)$/i, "");
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return cleanBase ? `${cleanBase}/${withoutExtension}`.replace(/\/{2,}/g, "/") : withoutExtension;
}

export function humanizeBasename(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
}

interface IgnoreRule {
  readonly base: string;
  readonly pattern: RegExp;
  readonly directoryOnly: boolean;
  readonly negate: boolean;
  readonly ignoreCase: boolean;
}

/** Git's case folding applies to ASCII bytes, not UTF-16/Unicode case pairs. */
function foldAscii(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** Compile one Git byte class, including literal brackets and POSIX classes. */
function ignoreClass(glob: string, start: number, ignoreCase: boolean): { end: number; source: string } | null {
  let cursor = start + 1;
  const negate = glob[cursor] === "!" || glob[cursor] === "^";
  if (negate) cursor++;
  const members = new Set<number>();
  // Git folds ranges/POSIX classes; literal class bytes remain exact.
  const addFolded = (byte: number) => {
    members.add(byte);
    if (ignoreCase && byte >= 65 && byte <= 90) members.add(byte + 32);
    if (ignoreCase && byte >= 97 && byte <= 122) members.add(byte - 32);
  };
  const classes: Record<string, (byte: number) => boolean> = {
    alnum: (c) => c >= 48 && c <= 57 || c >= 65 && c <= 90 || c >= 97 && c <= 122,
    alpha: (c) => c >= 65 && c <= 90 || c >= 97 && c <= 122,
    blank: (c) => c === 9 || c === 32,
    cntrl: (c) => c < 32 || c === 127,
    digit: (c) => c >= 48 && c <= 57,
    graph: (c) => c >= 33 && c <= 126,
    lower: (c) => c >= 97 && c <= 122,
    print: (c) => c >= 32 && c <= 126,
    punct: (c) => c >= 33 && c <= 47 || c >= 58 && c <= 64 || c >= 91 && c <= 96 || c >= 123 && c <= 126,
    space: (c) => c >= 9 && c <= 13 || c === 32,
    upper: (c) => c >= 65 && c <= 90,
    xdigit: (c) => c >= 48 && c <= 57 || c >= 65 && c <= 70 || c >= 97 && c <= 102,
  };
  let previous: number | undefined;
  if (glob[cursor] === "]") {
    members.add(93);
    previous = 93;
    cursor++;
  }
  for (; cursor < glob.length; cursor++) {
    const ch = glob[cursor];
    if (ch === "]") {
      // Encode the resulting byte set, so JS class syntax/case folding cannot
      // reinterpret Git escapes or make a wildcard consume UTF-16 characters.
      const bytes = Array.from({ length: 256 }, (_, byte) => byte)
        .filter((byte) => byte !== 47 && (negate ? !members.has(byte) : members.has(byte)));
      const hex = (byte: number) => "\\x" + byte.toString(16).padStart(2, "0");
      let body = "";
      for (let i = 0; i < bytes.length; i++) {
        const first = bytes[i];
        while (i + 1 < bytes.length && bytes[i + 1] === bytes[i] + 1) i++;
        body += hex(first) + (bytes[i] === first ? "" : "-" + hex(bytes[i]));
      }
      return { end: cursor, source: body ? "[" + body + "]" : "(?!)" };
    }
    if (ch === "\\") {
      if (++cursor >= glob.length) return null;
      previous = glob.charCodeAt(cursor);
      // Git keeps an explicitly quoted byte case-sensitive, even in a class.
      members.add(previous);
    } else if (ch === "-" && previous !== undefined && cursor + 1 < glob.length && glob[cursor + 1] !== "]") {
      if (glob[++cursor] === "\\" && ++cursor >= glob.length) return null;
      const end = glob.charCodeAt(cursor);
      for (let byte = previous; byte <= end; byte++) addFolded(byte);
      previous = undefined;
    } else if (ch === "[" && glob[cursor + 1] === ":") {
      const end = glob.indexOf("]", cursor + 2);
      if (end < 0 || glob[end - 1] !== ":") {
        // Without the POSIX terminator, Git treats the opening bracket literally.
        previous = 91;
        members.add(previous);
        continue;
      }
      const name = glob.slice(cursor + 2, end - 1);
      if (!Object.hasOwn(classes, name)) return null;
      for (let byte = 0; byte < 128; byte++) if (classes[name](byte)) addFolded(byte);
      cursor = end;
      previous = undefined;
    } else {
      previous = glob.charCodeAt(cursor);
      members.add(previous);
    }
  }
  return null;
}

/** Compile a gitignore glob without allowing wildcards to cross path segments. */
function ignoreGlob(glob: string, ignoreCase: boolean): string {
  let result = "";
  const literal = (value: string) => escapeRegex(ignoreCase ? foldAscii(value) : value);
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "\\") {
      if (i + 1 >= glob.length) return "(?!)";
      result += escapeRegex(glob[++i]);
    } else if (ch === "*") {
      let end = i;
      while (glob[end + 1] === "*") end++;
      const separatorWidth = glob[end + 1] === "/" ? 1 :
        glob[end + 1] === "\\" && glob[end + 2] === "/" ? 2 : 0;
      const globstar = end > i && (i === 0 || glob[i - 1] === "/") &&
        (end + 1 === glob.length || separatorWidth > 0);
      if (globstar && separatorWidth > 0) {
        // A quoted slash is a boundary too, but Git requires a directory there.
        result += separatorWidth === 1 ? "(?:[^/]+/)*" : "(?:[^/]+/)+";
        i = end + separatorWidth;
      } else {
        result += globstar ? "[\\s\\S]*" : "[^/]*";
        i = end;
      }
    } else if (ch === "?") {
      result += "[^/]";
    } else if (ch === "[") {
      const parsed = ignoreClass(glob, i, ignoreCase);
      if (!parsed) return "(?!)";
      result += parsed.source;
      i = parsed.end;
    } else result += literal(ch);
  }
  return result;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseIgnore(contents: Buffer, base: string, ignoreCase: boolean): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  const bytes = contents[0] === 0xef && contents[1] === 0xbb && contents[2] === 0xbf ? contents.subarray(3) : contents;
  for (let line of bytes.toString("latin1").split("\n")) {
    // Strip the physical CR before interpreting Git's NUL-terminated pattern.
    line = line.replace(/\r$/, "");
    const nul = line.indexOf("\0");
    if (nul >= 0) line = line.slice(0, nul);
    // Unescaped trailing spaces are insignificant; escaped spaces are literal.
    while (line.endsWith(" ")) {
      let slashes = 0;
      for (let i = line.length - 2; i >= 0 && line[i] === "\\"; i--) slashes++;
      if (slashes % 2) break;
      line = line.slice(0, -1);
    }
    if (!line || line.startsWith("#")) continue;
    const negate = line.startsWith("!");
    if (negate) line = line.slice(1);
    const directoryOnly = line.endsWith("/");
    if (directoryOnly) line = line.slice(0, -1);
    const anchored = line.startsWith("/");
    if (anchored) line = line.slice(1);
    if (!line) continue;
    const prefix = anchored || line.includes("/") ? "^" : "(?:^|/)";
    // Patterns preserve original file bytes; candidate UTF-8 paths are encoded below.
    rules.push({ base, negate, directoryOnly, ignoreCase, pattern: new RegExp(prefix + ignoreGlob(line, ignoreCase) + "$") });
  }
  return rules;
}

// Query only when an actual ignore file is read, and once per public scan.
// Git remains optional for standalone docs and installations without Git.
const execGit = promisify(execFile);
function gitCaseSetting(dir: string): () => Promise<boolean> {
  let setting: Promise<boolean> | undefined;
  return () => setting ??= (async () => {
    try {
      // A global setting must not turn a standalone docs folder into a Git worktree.
      const inside = await execGit("git", ["--no-pager", "-C", dir, "rev-parse", "--is-inside-work-tree"], {
        encoding: "utf8", timeout: 2000, windowsHide: true,
      });
      if (inside.stdout.trim() !== "true") return false;
      const { stdout } = await execGit("git", ["--no-pager", "-C", dir, "config", "--type=bool", "--get", "core.ignoreCase"], {
        encoding: "utf8", timeout: 2000, windowsHide: true,
      });
      return stdout.trim() === "true";
    } catch {
      return false;
    }
  })();
}

async function walk(
  dir: string | Buffer,
  extensions: readonly string[],
  excluded: ReadonlySet<string> = new Set(),
  gitignore = true,
  inherited: readonly IgnoreRule[] = [],
  readIgnoreCase: () => Promise<boolean> = async () => false,
): Promise<Buffer[]> {
  const nativeDir = typeof dir === "string" ? Buffer.from(resolve(dir)) : dir;
  // Use native bytes for I/O; decode only when constructing public document paths.
  const childPath = (name: string | Buffer) => Buffer.concat([
    nativeDir, Buffer.from(sep), typeof name === "string" ? Buffer.from(name) : name,
  ]);
  let rules = inherited;
  if (gitignore) {
    const ignoreFile = childPath(".gitignore");
    try {
      if ((await lstat(ignoreFile)).isFile()) {
        rules = [...inherited, ...parseIgnore(await readFile(ignoreFile), nativeDir.toString("latin1"), await readIgnoreCase())];
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code) throw error;
      if (code !== "ENOENT") console.warn(`Unable to read ${JSON.stringify(ignoreFile.toString("utf8"))} (${code}); using inherited ignore rules`);
    }
  }
  const files: Buffer[] = [];
  for (const entry of await readdir(nativeDir, { withFileTypes: true, encoding: "buffer" })) {
    const name = entry.name.toString("utf8");
    if (entry.name[0] === 46 || IGNORED_DIRECTORIES.has(name)) continue;
    const full = childPath(entry.name);
    const decoded = full.toString("utf8");
    if (full.equals(Buffer.from(decoded)) && excluded.has(resolve(decoded))) continue;
    let ignored = false;
    for (const rule of rules) {
      if (rule.directoryOnly && !entry.isDirectory()) continue;
      const prefix = relative(rule.base, nativeDir.toString("latin1")).split(sep).join("/");
      // Keep original entry bytes until ignored directories have been pruned.
      const path = Buffer.concat([Buffer.from(prefix ? prefix + "/" : "", "latin1"), entry.name]).toString("latin1");
      if (rule.pattern.test(rule.ignoreCase ? foldAscii(path) : path)) ignored = !rule.negate;
    }
    if (ignored) continue;
    if (entry.isDirectory()) {
      files.push(...(await walk(full, extensions, excluded, gitignore, rules, readIgnoreCase)));
    } else if (extensions.includes(extname(name).toLowerCase())) {
      files.push(full);
    }
  }
  return files;
}