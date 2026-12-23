import {
  KiaraError,
  KeywordSearch,
  Operator,
  Store,
  defineSchema,
  type Condition,
  type KeywordSearchResult,
} from "@kapoorlabs/kiara-ts";
import { cosineSimilarity, hashingEmbedder } from "./embedder.js";
import { buildSchemaFields, buildSchemaFieldsV2 } from "./fields.js";
import {
  normalizeQuery,
  normalizeText,
  normalizeTextRaw,
  readPipelineMeta,
} from "./pipeline/normalize.js";
import { createQueryCorrector } from "./pipeline/correct.js";
import { CRUMB_SEPARATOR } from "./graph/project.js";
import type {
  EmbeddingFunction,
  SearchFilters,
  SearchOptions,
  SearchRow,
  SearchRowV2,
  ScoredSearchRowV2,
  SiteSearchBundle,
  SiteSearchBundleV1,
  SiteSearchBundleV2,
  SiteSearchOptions,
  SiteSearchResult,
  SiteSearch,
} from "./types.js";

/** Hierarchy layers with their ranking weight and tree depth (plan §8). */
interface LayerSpec {
  readonly field: "fileTerms" | "headingTerms" | "sectionTerms" | "paragraphTerms";
  readonly weight: number;
  readonly depth: number;
}

const LAYERS: readonly LayerSpec[] = [
  { field: "fileTerms", weight: 1.15, depth: 1 },
  { field: "headingTerms", weight: 1.6, depth: 2 },
  { field: "sectionTerms", weight: 1.3, depth: 3 },
  { field: "paragraphTerms", weight: 1.0, depth: 4 },
];

/**
 * Build an in-process search over a bundle. The Kiara keyword stage runs
 * first (typo-tolerant, structured-filter aware); the optional semantic
 * channel then re-ranks its candidates by cosine similarity. Nothing ever
 * leaves the process.
 *
 * v1 bundles keep the flat v0.1 behavior; v2 bundles run the normalized
 * pipeline: the query goes through the same stop-word/synonym/stem pipeline
 * used at indexing time, then every hierarchy layer is queried with kiara's
 * one-edit-away keyword match and the layer hits are merged with weights.
 */
export function createSiteSearch(
  bundle: SiteSearchBundle,
  options: SiteSearchOptions = {},
): SiteSearch {
  return bundle.version === 2
    ? createV2Search(bundle, options)
    : createV1Search(bundle as SiteSearchBundleV1, options);
}

/** v0.1 flat search over a v1 bundle (unchanged behavior). */
function createV1Search(bundle: SiteSearchBundleV1, options: SiteSearchOptions): SiteSearch {
  const schema = defineSchema<SearchRow>(buildSchemaFields(bundle.fields));
  const store = new Store(schema);
  store.loadRows(bundle.rows as SearchRow[]);
  store.prepare();
  const keyword = new KeywordSearch(store);

  const embed = resolveEmbedder(options);
  const defaultLimit = options.limit ?? 8;
  const vectorCache = new Map<string, number[]>();
  const embedCached = cachedEmbedder(embed, vectorCache);

  return {
    async search(query, searchOptions: SearchOptions = {}): Promise<SiteSearchResult> {
      const startedAt = performance.now();
      const elapsed = () => Math.round((performance.now() - startedAt) * 100) / 100;
      const empty = (): SiteSearchResult => ({
        results: [],
        correctedKeywords: {},
        latencyMs: elapsed(),
        error: null,
      });

      const trimmed = query.trim();
      if (trimmed === "") return empty();

      const limit = searchOptions.limit ?? defaultLimit;
      const conditions = [
        ...filterConditions(searchOptions.filters),
        ...((searchOptions.conditions ?? []) as readonly Condition<SearchRow>[]),
      ];
      const keywordOptions = {
        limit: Math.max(limit * 4, 16),
        ...(conditions.length > 0 ? { conditions } : {}),
      };

      let keywordResult: KeywordSearchResult<SearchRow>;
      try {
        keywordResult = keyword.bestMatch(trimmed, keywordOptions);
      } catch (error) {
        if (error instanceof KiaraError) {
          return { ...empty(), error };
        }
        throw error;
      }

      let candidates: (SearchRow & { score: number })[] = keywordResult.results.map(
        (row) => ({ ...row, score: 0 }),
      );
      if (embed && candidates.length > 0) {
        candidates = await rerankByEmbedding(
          trimmed,
          candidates,
          (row) => row.text,
          embedCached,
          (row, score) => ({ ...row, score }),
        );
      }
      candidates = candidates.slice(0, limit);

      return {
        results: candidates,
        correctedKeywords: keywordResult.correctedKeywords,
        latencyMs: elapsed(),
        error: null,
      };
    },
  };
}

/**
 * v2 layered search over a normalized bundle (plan §8): normalize the query
 * with the bundle's own pipeline lists, run one one-edit-away `bestMatch`
 * per hierarchy layer, merge and score the hits
 * (`layerWeight × matchedTermDepth`), then let the optional embedder
 * re-order the merged candidates (it never gates them).
 */
function createV2Search(bundle: SiteSearchBundleV2, options: SiteSearchOptions): SiteSearch {
  const schema = defineSchema<SearchRowV2>(buildSchemaFieldsV2(bundle.fields));
  const store = new Store(schema);
  store.loadRows(bundle.rows as SearchRowV2[]);
  store.prepare();
  const keyword = new KeywordSearch(store);

  // Fails fast with a clear message when meta is missing or from a newer
  // version — a mismatched reader must not silently mis-normalize queries.
  const pipeline = readPipelineMeta(bundle.meta);

  // Canonical term vocabulary across all layers — the correction target for
  // query terms the pipeline could not normalize into the index (see below).
  const vocabulary = new Set<string>();
  for (const row of bundle.rows as SearchRowV2[]) {
    for (const layer of LAYERS) {
      const value = row[layer.field];
      if (typeof value === "string" && value.length > 0) {
        for (const term of value.split(" ")) {
          if (term !== "") vocabulary.add(term);
        }
      }
    }
  }
  const corrector = createQueryCorrector(vocabulary, (raw) =>
    pipeline.mode === "pipeline"
      ? normalizeText(raw, {
          stopwords: pipeline.stopwords,
          synonyms: pipeline.synonyms,
        }).terms
      : normalizeTextRaw(raw).terms,
  );

  const embed = resolveEmbedder(options);
  const defaultLimit = options.limit ?? 8;
  const vectorCache = new Map<string, number[]>();
  const embedCached = cachedEmbedder(embed, vectorCache);

  return {
    async search(query, searchOptions: SearchOptions = {}): Promise<SiteSearchResult> {
      const startedAt = performance.now();
      const elapsed = () => Math.round((performance.now() - startedAt) * 100) / 100;
      const empty = (): SiteSearchResult => ({
        results: [],
        correctedKeywords: {},
        latencyMs: elapsed(),
        error: null,
      });

      const trimmed = query.trim();
      if (trimmed === "") return empty();

      const limit = searchOptions.limit ?? defaultLimit;
      const conditions = [
        ...filterConditions(searchOptions.filters),
        ...((searchOptions.conditions ?? []) as unknown as readonly Condition<SearchRowV2>[]),
      ];
      const keywordOptions = {
        limit: Math.max(limit * 4, 16),
        ...(conditions.length > 0 ? { conditions } : {}),
      };

      // Query side of the pipeline — the same lists the index was built with.
      const normalizedTerms =
        pipeline.mode === "pipeline"
          ? normalizeQuery(trimmed, {
              stopwords: pipeline.stopwords,
              synonyms: pipeline.synonyms,
            }).terms
          : normalizeTextRaw(trimmed).terms;

      // Terms the pipeline could not land inside the index vocabulary get a
      // one-edit, pipeline-mapped correction (e.g. a typo of a word the
      // synonym layer canonicalized, or one that broke the stemmer's
      // pattern). In-vocabulary terms — the normal case — pass through
      // untouched, so plain queries never pay for this.
      const correction = corrector.correct(trimmed, normalizedTerms);
      const queryTerms = correction.terms;
      const corrected: Record<string, string> = { ...correction.corrections };

      interface MergedCandidate {
        row: SearchRowV2;
        score: number;
        depth: number;
        order: number;
      }
      const merged = new Map<string, MergedCandidate>();
      let order = 0;
      try {
        for (const layer of LAYERS) {
          const result: KeywordSearchResult<SearchRowV2> = keyword.bestMatch(queryTerms, {
            ...keywordOptions,
            fields: [layer.field],
          });
          Object.assign(corrected, result.correctedKeywords);
          // kiara corrects typos to dictionary words before matching, so the
          // effective matched terms are exactly the row's own vocabulary.
          const effective =
            result.matchedKeywords.length > 0
              ? result.matchedKeywords
              : result.usedKeywords.length > 0
                ? result.usedKeywords
                : queryTerms;
          for (const row of result.results) {
            const key = `${row.url}\u0000${row.text}`;
            const layerTokens = new Set(row[layer.field].split(" "));
            const depth = effective.filter((term) => layerTokens.has(term)).length;
            const score = layer.weight * depth;
            const existing = merged.get(key);
            if (existing) {
              if (score > existing.score) {
                existing.score = score;
                existing.depth = layer.depth;
              }
            } else {
              merged.set(key, { row, score, depth: layer.depth, order: order++ });
            }
          }
        }
      } catch (error) {
        if (error instanceof KiaraError) {
          return { ...empty(), error };
        }
        throw error;
      }

      let candidates = [...merged.values()].sort(
        (left, right) =>
          right.score - left.score || left.depth - right.depth || left.order - right.order,
      );

      if (embed && candidates.length > 0) {
        candidates = await rerankByEmbedding(
          trimmed,
          candidates,
          (entry) => entry.row.text,
          embedCached,
          (entry) => entry,
        );
      }
      const results: ScoredSearchRowV2[] = candidates.slice(0, limit).map((entry) => ({
        ...entry.row,
        score: entry.score,
        breadcrumb: entry.row.crumbs.split(CRUMB_SEPARATOR),
      }));

      return {
        results,
        correctedKeywords: corrected,
        latencyMs: elapsed(),
        error: null,
      };
    },
  };
}

/** Default to the built-in hashing embedder; `null` opts out entirely. */
function resolveEmbedder(options: SiteSearchOptions): EmbeddingFunction | null {
  return options.embed === undefined ? hashingEmbedder() : options.embed;
}

/** Memoizing wrapper so repeated texts are embedded only once per searcher. */
function cachedEmbedder(
  embed: EmbeddingFunction | null,
  vectorCache: Map<string, number[]>,
): (texts: readonly string[]) => Promise<number[][]> {
  return async (texts: readonly string[]): Promise<number[][]> => {
    const vectors = new Array<number[]>(texts.length);
    const uncached: number[] = [];
    for (let i = 0; i < texts.length; i++) {
      const hit = vectorCache.get(texts[i]);
      if (hit) vectors[i] = hit;
      else uncached.push(i);
    }
    if (uncached.length > 0 && embed) {
      const fresh = await embed(uncached.map((index) => texts[index]));
      for (let j = 0; j < uncached.length; j++) {
        vectors[uncached[j]] = fresh[j];
        vectorCache.set(texts[uncached[j]], fresh[j]);
      }
    }
    return vectors;
  };
}

/**
 * Re-order candidates by cosine similarity between the query and their text.
 * The `rescore` callback decides how the cosine lands on the candidate:
 * rescaling the row score for v1, ordering-only for the v2 layered stage.
 */
async function rerankByEmbedding<T>(
  query: string,
  candidates: readonly T[],
  textOf: (candidate: T) => string,
  embedCached: (texts: readonly string[]) => Promise<number[][]>,
  rescore: (candidate: T, score: number) => T,
): Promise<T[]> {
  const [queryVector] = await embedCached([query]);
  const candidateVectors = await embedCached(candidates.map(textOf));
  const scored = candidates.map((candidate, index) => ({
    candidate,
    score: cosineSimilarity(queryVector, candidateVectors[index]),
  }));
  scored.sort((left, right) => right.score - left.score);
  return scored.map((entry) => rescore(entry.candidate, entry.score));
}

/** Map plain filter values to Kiara EQUAL conditions (AND-ed by the engine). */
function filterConditions<Row extends object>(
  filters: SearchFilters | undefined,
): Condition<Row>[] {
  if (!filters) return [];
  const conditions: Condition<Row>[] = [];
  for (const [field, value] of Object.entries(filters)) {
    conditions.push({ field, operator: Operator.EQUAL, values: [value] } as unknown as Condition<Row>);
  }
  return conditions;
}

/** Extract a query-centered plain-text snippet (the caller highlights it). */
export function makeSnippet(text: string, query: string, radius = 80): string {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 1);
  let index = -1;
  for (const token of tokens) {
    const found = text.toLowerCase().indexOf(token);
    if (found >= 0) {
      index = found;
      break;
    }
  }
  if (index < 0) {
    const head = text.slice(0, radius * 2).trim();
    return head + (text.length > radius * 2 ? "…" : "");
  }
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + radius);
  return (
    (start > 0 ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "")
  );
}
