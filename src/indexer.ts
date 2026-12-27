import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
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
  options: { readonly exclude?: readonly string[] } = {},
): Promise<IndexDocument[]> {
  const excluded = new Set((options.exclude ?? []).map((path) => resolve(path)));
  const files = await walk(dir, extensions, excluded);
  return Promise.all(
    files.map(async (file) => ({
      path: relative(dir, file).split("\\").join("/"),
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
  options: { dir: string; extensions?: readonly string[] } & IndexOptions,
): Promise<SiteSearchBundle> {
  const extensions = options.extensions ?? DEFAULT_EXTENSIONS;
  const files = await walk(options.dir, extensions);
  const documents = await Promise.all(
    files.map(async (file) => ({
      path: relative(options.dir, file).split("\\").join("/"),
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

async function walk(
  dir: string,
  extensions: readonly string[],
  excluded: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || IGNORED_DIRECTORIES.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (excluded.has(resolve(full))) continue;
    if (entry.isDirectory()) {
      files.push(...(await walk(full, extensions, excluded)));
    } else if (extensions.includes(extname(entry.name).toLowerCase())) {
      files.push(full);
    }
  }
  return files;
}