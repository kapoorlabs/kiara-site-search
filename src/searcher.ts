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
import { buildSchemaFields } from "./fields.js";
import type {
  EmbeddingFunction,
  SearchFilters,
  SearchOptions,
  SearchRow,
  SiteSearchBundle,
  SiteSearchOptions,
  SiteSearchResult,
  SiteSearch,
} from "./types.js";

/**
 * Build an in-process search over a bundle. The Kiara keyword stage runs
 * first (typo-tolerant, structured-filter aware); the optional semantic
 * channel then re-ranks its candidates by cosine similarity. Nothing ever
 * leaves the process.
 */
export function createSiteSearch(
  bundle: SiteSearchBundle,
  options: SiteSearchOptions = {},
): SiteSearch {
  const schema = defineSchema<SearchRow>(buildSchemaFields(bundle.fields));
  const store = new Store(schema);
  store.loadRows(bundle.rows as SearchRow[]);
  store.prepare();
  const keyword = new KeywordSearch(store);

  const embed: EmbeddingFunction | null =
    options.embed === undefined ? hashingEmbedder() : options.embed;
  const defaultLimit = options.limit ?? 8;
  const vectorCache = new Map<string, number[]>();

  const embedCached = async (texts: readonly string[]): Promise<number[][]> => {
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

  return {
    async search(query, searchOptions = {}): Promise<SiteSearchResult> {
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
        ...(searchOptions.conditions ?? []),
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
        const [queryVector] = await embedCached([trimmed]);
        const candidateVectors = await embedCached(candidates.map((row) => row.text));
        const scored = candidates.map((row, index) => ({
          row,
          score: cosineSimilarity(queryVector, candidateVectors[index]),
        }));
        scored.sort((a, b) => b.score - a.score);
        candidates = scored.slice(0, limit).map((entry) => ({ ...entry.row, score: entry.score }));
      } else {
        candidates = candidates.slice(0, limit);
      }

      return {
        results: candidates,
        correctedKeywords: keywordResult.correctedKeywords,
        latencyMs: elapsed(),
        error: null,
      };
    },
  };
}

/** Map plain filter values to Kiara EQUAL conditions (AND-ed by the engine). */
function filterConditions(filters: SearchFilters | undefined): Condition<SearchRow>[] {
  if (!filters) return [];
  const conditions: Condition<SearchRow>[] = [];
  for (const [field, value] of Object.entries(filters)) {
    conditions.push({ field, operator: Operator.EQUAL, values: [value] });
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