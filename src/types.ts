import type { Condition } from "@kapoorlabs/kiara-ts";

/** Serializable description of a structured filter field carried in a bundle. */
export interface FieldSpec {
  readonly name: string;
  readonly type: "text" | "number" | "boolean";
  /** Store the value lower-cased so EQUAL filters are case-insensitive. */
  readonly caseInsensitive?: boolean;
}

/**
 * One searchable row: a page section plus its structured metadata.
 * The six standard fields are always present; extra front-matter fields
 * declared in the bundle's `fields` are merged on top.
 */
export type SearchRow = {
  url: string;
  title: string;
  section: string;
  category: string;
  tags: string;
  text: string;
} & Record<string, string | number | boolean>;

/** The JSON artifact the indexer emits and the browser (or Node) loads. */
export interface SiteSearchBundle {
  readonly version: 1;
  readonly fields: readonly FieldSpec[];
  readonly rows: readonly SearchRow[];
}

/** A function that turns texts into dense vectors for semantic re-ranking. */
export type EmbeddingFunction = (texts: readonly string[]) => Promise<number[][]>;

/** Structured filters keyed by field name. Arrays are not supported in v1. */
export interface SearchFilters {
  readonly [field: string]: string | number | boolean;
}

export interface SearchOptions {
  readonly filters?: SearchFilters;
  /** Escape hatch: raw Kiara conditions AND-ed with `filters`. */
  readonly conditions?: readonly Condition<SearchRow>[];
  readonly limit?: number;
}

export interface SiteSearchOptions {
  /**
   * Semantic re-ranker applied to the keyword stage's candidates.
   * Defaults to the built-in hashing embedder; pass `null` to skip
   * re-ranking entirely (pure keyword ordering, zero semantic cost).
   */
  readonly embed?: EmbeddingFunction | null;
  readonly limit?: number;
}

export interface SiteSearchResult {
  readonly results: readonly (SearchRow & { readonly score: number })[];
  /** Typos the keyword stage silently corrected, e.g. `{ paymnt: "payment" }`. */
  readonly correctedKeywords: Readonly<Record<string, string>>;
  readonly latencyMs: number;
  /** Set when the structured filters failed schema validation. */
  readonly error: Error | null;
}

export interface SiteSearch {
  search(query: string, options?: SearchOptions): Promise<SiteSearchResult>;
}