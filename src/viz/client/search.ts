import { createSiteSearch, makeSnippet } from "../../searcher.js";
import type { ScoredSearchRowV2, SiteSearch, SiteSearchBundle } from "../../types.js";
import type { Model } from "./model.js";

export interface Hit {
  readonly id: string;
  readonly title: string;
  /** Best-matching section (heading lineage below the document title). */
  readonly section: string;
  readonly anchor?: string;
  readonly snippet: string;
}

export interface SearchOutcome {
  readonly query: string;
  readonly hits: readonly Hit[];
  /** Query terms to highlight in the reader. */
  readonly terms: readonly string[];
  readonly corrected: Readonly<Record<string, string>>;
}

const CRUMB_SEPARATOR = "\u001f";
const MAX_FILES = 50;
const MIN_RELATIVE_SCORE = 0.5;

export function queryTerms(query: string, corrected: Readonly<Record<string, string>>): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return [...new Set([...words, ...Object.values(corrected).map((word) => word.toLowerCase())])];
}

/** Strip Markdown syntax so snippets read as prose. */
export function plainText(text: string): string {
  // Prefer prose: drop fenced code unless the passage is nothing but code.
  const prose = text.replace(/```[\s\S]*?(?:```|$)/g, " ");
  return (prose.trim() ? prose : text)
    .replace(/^\s*(?:#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "")
    .replace(/```[\w-]*/g, " ")
    .replace(/\|?(?:\s*:?-{3,}:?\s*\|)+/g, " ")
    .replace(/\[!([\w-]+)\][+-]?/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`|~~)/g, "")
    .replace(/(?:\s*\|\s*)+/g, " · ")
    .replace(/\s+/g, " ")
    .replace(/^(?:\s*·\s*)+|(?:\s*·\s*)+$/g, "")
    .trim();
}

function substringHits(model: Model, query: string): Hit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return model.nodes
    .filter((node) => node.title.toLowerCase().includes(needle) || node.id.toLowerCase().includes(needle))
    .map((node) => ({ id: node.id, title: node.title, section: "", snippet: node.id }));
}

/** Kiara-backed full-text search with a title/path fallback. */
export function createSearch(model: Model, bundle: unknown): (query: string) => Promise<SearchOutcome> {
  let engine: SiteSearch | null = null;
  try {
    if (bundle) engine = createSiteSearch(bundle as SiteSearchBundle, { embed: null, limit: 200 });
  } catch (error) {
    console.warn("kiara-viz: search index unavailable, using title search", error);
  }

  return async (query) => {
    const trimmed = query.trim();
    if (!trimmed) return { query: trimmed, hits: [], terms: [], corrected: {} };
    const hits: Hit[] = [];
    const seen = new Set<string>();
    let corrected: Readonly<Record<string, string>> = {};
    if (engine) {
      const result = await engine.search(trimmed, { limit: 200 });
      corrected = result.correctedKeywords;
      const rows = result.results as readonly ScoredSearchRowV2[];
      // Weak partial matches (one common word of several) only add clutter.
      const floor = (rows[0]?.score ?? 0) * MIN_RELATIVE_SCORE;
      for (const row of rows) {
        if (row.score < floor) break;
        if (seen.has(row.path) || !model.byId.has(row.path)) continue;
        seen.add(row.path);
        const crumbs = row.crumbs.split(CRUMB_SEPARATOR);
        const hash = row.url.indexOf("#");
        hits.push({
          id: row.path,
          title: model.byId.get(row.path)!.title,
          section: crumbs.slice(1).join(" › "),
          ...(hash >= 0 ? { anchor: decodeURIComponent(row.url.slice(hash + 1)) } : {}),
          snippet: makeSnippet(plainText(row.text), [trimmed, ...Object.values(corrected)].join(" "), 90),
        });
      }
    }
    // Title/path matches catch file names the body text never mentions.
    for (const hit of substringHits(model, trimmed)) {
      if (!seen.has(hit.id)) {
        seen.add(hit.id);
        hits.push(hit);
      }
    }
    // A file whose title contains the query is almost always what was meant.
    const needle = trimmed.toLowerCase();
    const titleRank = (hit: Hit): number => (hit.title.toLowerCase().includes(needle) ? 0 : 1);
    const ranked = hits
      .map((hit, order) => ({ hit, order }))
      .sort((a, b) => titleRank(a.hit) - titleRank(b.hit) || a.order - b.order)
      .slice(0, MAX_FILES)
      .map(({ hit }) => hit);
    return { query: trimmed, hits: ranked, terms: queryTerms(trimmed, corrected), corrected };
  };
}
