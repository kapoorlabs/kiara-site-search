import { stemEnglishToken } from "@kapoorlabs/kiara-ts";
import { DEFAULT_STOPWORDS } from "./stopwords.js";
import { DEFAULT_SYNONYM_GROUPS, buildSynonymMap, type SynonymMap } from "./synonyms.js";

/** Lexicon overrides; omitted entries fall back to the built-in defaults. */
export interface NormalizeOptions {
  readonly stopwords?: ReadonlySet<string>;
  readonly synonyms?: ReadonlyMap<string, string>;
}

/** Marker embedded in v2 bundle meta; the browser mirrors the exact lists. */
export const PIPELINE_MARKER = "kiara-normalize/1";
/** Marker for `--no-normalize` bundles (raw tokenization, no lexicons). */
export const RAW_MARKER = "kiara-raw/1";

const PURE_NUMBER = /^\d+$/;
const HAS_DIGIT = /\d/;
const META_SIZE_CAP = 64 * 1024;

const DEFAULT_STOPWORD_SET: ReadonlySet<string> = new Set(DEFAULT_STOPWORDS);
const DEFAULT_SYNONYM_MAP: ReadonlyMap<string, string> =
  buildSynonymMap(DEFAULT_SYNONYM_GROUPS);

/** Stemming is pure and the vocabulary is small relative to token count — memoize it. */
const STEM_CACHE = new Map<string, string>();
const STEM_CACHE_LIMIT = 500_000;
function stem(token: string): string {
  let stemmed = STEM_CACHE.get(token);
  if (stemmed === undefined) {
    stemmed = stemEnglishToken(token);
    if (STEM_CACHE.size >= STEM_CACHE_LIMIT) STEM_CACHE.clear();
    STEM_CACHE.set(token, stemmed);
  }
  return stemmed;
}

/** Split text on whitespace, punctuation and symbol runs (keeps non-Latin letters intact). */
function tokenize(raw: string): string[] {
  return raw.toLowerCase().split(/[\p{P}\p{S}\s]+/u).filter(Boolean);
}

function normalizeToken(
  token: string,
  stopwords: ReadonlySet<string>,
  synonyms: ReadonlyMap<string, string>,
): string | null {
  if (stopwords.has(token)) return null;
  if (PURE_NUMBER.test(token)) return null;
  if (HAS_DIGIT.test(token)) return token; // mixed alphanumerics: no stemming
  const stemmed = stem(token);
  if (stopwords.has(stemmed)) return null; // inflected stop words
  return synonyms.get(stemmed) ?? stemmed;
}

function normalizeTokens(
  tokens: readonly string[],
  stopwords: ReadonlySet<string>,
  synonyms: ReadonlyMap<string, string>,
): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const term = normalizeToken(token, stopwords, synonyms);
    if (term !== null && !seen.has(term)) {
      seen.add(term);
      terms.push(term);
    }
  }
  return terms;
}

/**
 * Normalize document text: lowercase → strip punctuation → drop stop words
 * (pre- and post-stem) → stem → synonym canonicalization → dedupe.
 * With no options the built-in Snowball stop list and WordNet-derived
 * seed thesaurus are used. The SAME function must be used for indexing and
 * querying so both vocabularies meet (symmetry contract).
 */
export function normalizeText(
  raw: string,
  options: NormalizeOptions = {},
): { terms: string[]; original: string } {
  const stopwords = options.stopwords ?? DEFAULT_STOPWORD_SET;
  const synonyms = options.synonyms ?? DEFAULT_SYNONYM_MAP;
  return { terms: normalizeTokens(tokenize(raw), stopwords, synonyms), original: raw };
}

/**
 * Query-side twin of `normalizeText`. If normalization collapses the query
 * to zero terms (e.g. an all-stop-word query), falls back to stemmed raw
 * tokens so the keyword stage always receives usable input.
 */
export function normalizeQuery(
  raw: string,
  options: NormalizeOptions = {},
): { terms: string[]; original: string } {
  const result = normalizeText(raw, options);
  if (result.terms.length > 0) return result;
  const fallback: string[] = [];
  const seen = new Set<string>();
  for (const token of tokenize(raw)) {
    if (PURE_NUMBER.test(token)) continue;
    const stemmed = HAS_DIGIT.test(token) ? token : stem(token);
    if (!seen.has(stemmed)) {
      seen.add(stemmed);
      fallback.push(stemmed);
    }
  }
  return { terms: fallback, original: raw };
}

/**
 * `--no-normalize` mode: lowercase tokens only — no stop-word removal, no
 * stemming, no synonyms (numbers still excluded from terms).
 */
export function normalizeTextRaw(raw: string): { terms: string[]; original: string } {
  return { terms: dedupe(tokenize(raw).filter((token) => !PURE_NUMBER.test(token))), original: raw };
}

const CAMEL_BOUNDARY = /(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;

/** Split a file path into candidate words: `/ - _ .` plus camelCase bounds. */
function splitPathTokens(path: string): string[] {
  const withoutExtension = path.replace(/\.[a-z0-9]+$/i, "");
  return withoutExtension
    .split(/[/\-_.]+/)
    .flatMap((part) => part.split(CAMEL_BOUNDARY))
    .filter(Boolean);
}

/**
 * File-layer terms: the document's path (extension dropped, split on path
 * separators, dashes, dots and camelCase bounds) plus its title, all run
 * through the standard token pipeline.
 */
export function buildFileTerms(
  path: string,
  title: string,
  options: NormalizeOptions = {},
): string[] {
  const stopwords = options.stopwords ?? DEFAULT_STOPWORD_SET;
  const synonyms = options.synonyms ?? DEFAULT_SYNONYM_MAP;
  return normalizeTokens([...splitPathTokens(path), ...tokenize(title)], stopwords, synonyms);
}

/**
 * Raw variant of `buildFileTerms` for pipeline-free OKF graphs: path and
 * title tokens, lowercased and deduped — no stop-word removal, no stemming,
 * no synonyms (numbers still excluded, matching `normalizeTextRaw`). The
 * normalization pipeline applies later, when the OKF is projected onto a
 * search index.
 */
export function buildFileTermsRaw(path: string, title: string): string[] {
  return dedupe(
    [...splitPathTokens(path), ...tokenize(title)]
      .map((token) => token.toLowerCase())
      .filter((token) => !PURE_NUMBER.test(token)),
  );
}

/** Serializable pipeline description embedded in the bundle's `meta`. */
export interface PipelineMeta {
  readonly pipeline: string;
  readonly stopwords: readonly string[];
  readonly synonyms: readonly (readonly string[])[];
}

/**
 * Build the bundle meta: the EFFECTIVE stop-word list and synonym groups so
 * the browser can normalize queries exactly as the index was built. Warns
 * when the serialized lists exceed the 64 KB budget (they are still embedded
 * — dropping them would silently break query symmetry).
 */
export function buildPipelineMeta(
  stopwords: Iterable<string>,
  synonymGroups: Iterable<readonly string[]>,
): PipelineMeta {
  const meta: PipelineMeta = {
    pipeline: PIPELINE_MARKER,
    stopwords: [...stopwords],
    synonyms: Array.from(synonymGroups, (group) => [...group]),
  };
  const size = JSON.stringify(meta).length;
  if (size > META_SIZE_CAP) {
    console.warn(
      `kiara-index: pipeline metadata is ${size} bytes (budget ${META_SIZE_CAP} bytes). ` +
        "The lists are still embedded to keep query normalization symmetric — shrink them to reduce the bundle.",
    );
  }
  return meta;
}

/** The lexicons a reader needs to normalize queries like the indexer did. */
export interface PipelineConfig {
  readonly mode: "pipeline" | "raw";
  readonly stopwords: ReadonlySet<string>;
  readonly synonyms: ReadonlyMap<string, string>;
}

/**
 * Reconstruct the effective lexicons from bundle meta. Unknown or missing
 * markers fail loudly instead of silently degrading (stale-reader guard).
 */
export function readPipelineMeta(meta: PipelineMeta | undefined): PipelineConfig {
  if (meta?.pipeline === RAW_MARKER) {
    return { mode: "raw", stopwords: new Set(), synonyms: new Map() };
  }
  if (meta?.pipeline === PIPELINE_MARKER) {
    return {
      mode: "pipeline",
      stopwords: new Set(meta.stopwords),
      synonyms: buildSynonymMap(meta.synonyms),
    };
  }
  throw new Error(
    "Unsupported search bundle: pipeline metadata is missing or from a newer version. " +
      "Re-index with kiara-index, or update <kiara-search> and hard-refresh.",
  );
}

function dedupe(tokens: readonly string[]): string[] {
  return [...new Set(tokens)];
}