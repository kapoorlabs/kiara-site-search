import { KeywordSearch, Store, defineSchema } from "@kapoorlabs/kiara-ts";
import { buildSchemaFieldsV2 } from "./fields.js";
import {
  normalizeQuery,
  normalizeText,
  normalizeTextRaw,
  readPipelineMeta,
} from "./pipeline/normalize.js";
import { createQueryCorrector } from "./pipeline/correct.js";
import type { SearchRowV2, SiteSearchBundleV2 } from "./types.js";

/** One ranked file with its best matching passages (paragraph text, best first). */
/** A matched passage: paragraph text (capped) and its 1-based start line in the source file, when known. */
export interface RankedPassage {
  readonly text: string;
  readonly line: number | null;
}

export interface RankedFile {
  readonly path: string;
  readonly score: number;
  readonly passages: readonly RankedPassage[];
}

export interface FileRankResult {
  readonly files: readonly RankedFile[];
  /** Normalized query terms actually scored (after correction). */
  readonly terms: readonly string[];
  readonly correctedKeywords: Record<string, string>;
  readonly latencyMs: number;
}

/** A lexical candidate before passages are built. */
export interface PoolEntry {
  readonly path: string;
  readonly score: number;
}

/** Re-scores the lexical pool. Return null to keep the lexical order. */
export type PoolRescorer = (
  pool: readonly PoolEntry[],
  context: { readonly correctedQuery: string },
) => Promise<ReadonlyMap<string, number> | null>;

export interface FileRanker {
  rank(query: string, limit?: number): FileRankResult;
  /**
   * Like `rank`, but the top `poolSize` lexical candidates (default 100) are re-scored by `rescore`
   * (files missing from its map score 0) before the top `limit` get passages.
   */
  rankWith(query: string, limit: number, rescore: PoolRescorer, poolSize?: number): Promise<FileRankResult>;
}

export interface FileRankerOptions {
  /** Full source documents. When given, body term frequency is counted over the whole file. */
  readonly documents?: readonly { readonly path: string; readonly content: string }[];
  /** Max passages returned per file (default 3). */
  readonly passagesPerFile?: number;
  /** Max characters per passage text (default 700). Longer passages are cut at a word boundary + "…". */
  readonly passageChars?: number;
}

type Field = "T" | "H" | "B";
const FIELDS: readonly Field[] = ["T", "H", "B"];
/** Field weights: title/path, headings, body. */
const WEIGHT: Record<Field, number> = { T: 3, H: 2, B: 1 };
/** Per-field length normalization (BM25F b). */
const LENGTH_NORM: Record<Field, number> = { T: 0.3, H: 0.5, B: 0.5 };
const K1 = 1.2;
/** Question filler words that carry no topical signal in natural-language queries. */
const QUERY_FILLER = ["make", "sure", "need", "want", "use", "using", "way", "able", "possible", "happen", "happens"];
const CANDIDATE_LAYERS = ["fileTerms", "headingTerms", "paragraphTerms"] as const;

interface FileStats {
  readonly path: string;
  readonly T: Map<string, number>;
  readonly H: Map<string, number>;
  B: Map<string, number>;
  lenT: number;
  lenH: number;
  lenB: number;
  readonly headings: Set<string>;
  readonly rows: SearchRowV2[];
}

function terms(value: unknown): string[] {
  return typeof value === "string" && value !== "" ? value.split(" ").filter((t) => t !== "") : [];
}

function bump(map: Map<string, number>, term: string): void {
  map.set(term, (map.get(term) ?? 0) + 1);
}

/** Apply word-level typo corrections ({from: to}) to the raw query text (whole words, case-insensitive). */
export function applyCorrections(query: string, corrections: Readonly<Record<string, string>>): string {
  let out = query;
  for (const [from, to] of Object.entries(corrections)) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\b${escaped}\\b`, "gi"), to);
  }
  return out;
}

/**
 * File-level ranker. Kiara's keyword index generates the candidate files (one
 * `bestMatch` per query term and layer, with Kiara's one-edit typo matching);
 * candidates are then scored with BM25F over title, heading and body fields.
 */
export function createFileRanker(bundle: SiteSearchBundleV2, options: FileRankerOptions = {}): FileRanker {
  const pipeline = readPipelineMeta(bundle.meta);
  const normalize = (raw: string): string[] =>
    pipeline.mode === "pipeline"
      ? normalizeText(raw, { stopwords: pipeline.stopwords, synonyms: pipeline.synonyms }).terms
      : normalizeTextRaw(raw).terms;

  const store = new Store(defineSchema<SearchRowV2>(buildSchemaFieldsV2(bundle.fields)));
  store.loadRows(bundle.rows as SearchRowV2[]);
  store.prepare();
  const keyword = new KeywordSearch(store);

  const files = new Map<string, FileStats>();
  for (const row of bundle.rows as SearchRowV2[]) {
    let f = files.get(row.path);
    if (!f) {
      f = { path: row.path, T: new Map(), H: new Map(), B: new Map(), lenT: 0, lenH: 0, lenB: 0, headings: new Set(), rows: [] };
      files.set(row.path, f);
      for (const t of terms(row.fileTerms)) {
        f.T.set(t, 1);
        f.lenT++;
      }
    }
    const heading = typeof row.headingTerms === "string" ? row.headingTerms : "";
    if (!f.headings.has(heading)) {
      f.headings.add(heading);
      for (const t of terms(heading)) {
        bump(f.H, t);
        f.lenH++;
      }
    }
    for (const t of terms(row.paragraphTerms)) {
      bump(f.B, t);
      f.lenB++;
    }
    f.rows.push(row);
  }

  if (options.documents) {
    const cache = new Map<string, string | null>();
    const normToken = (token: string): string | null => {
      let value = cache.get(token);
      if (value === undefined) {
        value = normalize(token)[0] ?? null;
        cache.set(token, value);
      }
      return value;
    };
    for (const doc of options.documents) {
      const f = files.get(doc.path);
      if (!f) continue;
      f.B = new Map();
      f.lenB = 0;
      for (const token of doc.content.toLowerCase().split(/[\p{P}\p{S}\s]+/u)) {
        if (token === "") continue;
        const t = normToken(token);
        if (t === null) continue;
        bump(f.B, t);
        f.lenB++;
      }
    }
  }

  const all = [...files.values()];
  const N = all.length;
  const avg: Record<Field, number> = {
    T: all.reduce((a, f) => a + f.lenT, 0) / Math.max(N, 1) || 1,
    H: all.reduce((a, f) => a + f.lenH, 0) / Math.max(N, 1) || 1,
    B: all.reduce((a, f) => a + f.lenB, 0) / Math.max(N, 1) || 1,
  };
  const df = new Map<string, number>();
  for (const f of all) {
    for (const t of new Set([...f.T.keys(), ...f.H.keys(), ...f.B.keys()])) bump(df, t);
  }
  const idf = (t: string): number => {
    const n = df.get(t) ?? 0;
    return n === 0 ? 0 : Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };
  const corrector = createQueryCorrector(new Set(df.keys()), normalize, (t) => df.get(t) ?? 0);
  const filler = new Set(
    QUERY_FILLER.flatMap((w) =>
      pipeline.mode === "pipeline"
        ? normalizeText(w, { stopwords: new Set<string>(), synonyms: pipeline.synonyms }).terms
        : normalizeTextRaw(w).terms,
    ),
  );
  const passagesPerFile = options.passagesPerFile ?? 3;
  const passageChars = options.passageChars ?? 700;
  const contentByPath = new Map<string, string>();
  for (const doc of options.documents ?? []) contentByPath.set(doc.path, doc.content);

  function lineOf(path: string, text: string): number | null {
    const content = contentByPath.get(path);
    if (!content) return null;
    // Probe with the first line of the paragraph, shortened; inline markdown may differ, so try shorter probes.
    const first = text.split("\n")[0].trim();
    for (const size of [60, 30, 15]) {
      const probe = first.slice(0, size);
      if (probe.length < 8) break;
      const at = content.indexOf(probe);
      if (at >= 0) return content.slice(0, at).split("\n").length;
    }
    return null;
  }

  function cap(text: string): string {
    if (text.length <= passageChars) return text;
    const cut = text.lastIndexOf(" ", passageChars);
    return text.slice(0, cut > passageChars / 2 ? cut : passageChars) + "…";
  }

  const len = (f: FileStats, k: Field): number => (k === "T" ? f.lenT : k === "H" ? f.lenH : f.lenB);
  function score(f: FileStats, queryTerms: readonly string[]): number {
    let s = 0;
    for (const t of queryTerms) {
      let tf = 0;
      for (const k of FIELDS) {
        const c = f[k].get(t);
        if (c) tf += (WEIGHT[k] * c) / (1 - LENGTH_NORM[k] + (LENGTH_NORM[k] * len(f, k)) / avg[k]);
      }
      if (tf > 0) s += (idf(t) * tf) / (K1 + tf);
    }
    return s;
  }

  function passages(f: FileStats, queryTerms: readonly string[]): RankedPassage[] {
    const scored: [string, number][] = [];
    const seen = new Set<string>();
    for (const row of f.rows) {
      if (typeof row.text !== "string" || row.text === "" || seen.has(row.text)) continue;
      seen.add(row.text);
      const rowTerms = new Set([...terms(row.headingTerms), ...terms(row.paragraphTerms)]);
      let s = 0;
      for (const t of queryTerms) if (rowTerms.has(t)) s += idf(t);
      if (s > 0) scored.push([row.text, s]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    return scored.slice(0, passagesPerFile).map(([text]) => ({ text: cap(text), line: lineOf(f.path, text) }));
  }

  interface Lexical {
    readonly scored: { f: FileStats; s: number }[];
    readonly queryTerms: string[];
    readonly corrected: Record<string, string>;
  }

  function lexical(query: string): Lexical {
    const trimmed = query.trim();
    const corrected: Record<string, string> = {};
    if (trimmed === "") return { scored: [], queryTerms: [], corrected };
    const normalized =
      pipeline.mode === "pipeline"
        ? normalizeQuery(trimmed, { stopwords: pipeline.stopwords, synonyms: pipeline.synonyms }).terms
        : normalizeTextRaw(trimmed).terms;
    const correction = corrector.correct(trimmed, normalized);
    Object.assign(corrected, correction.corrections);
    let queryTerms = [...new Set(correction.terms)];
    const topical = queryTerms.filter((t) => !filler.has(t));
    if (topical.length > 0) queryTerms = topical;

    const candidates = new Set<FileStats>();
    for (const t of [...queryTerms]) {
      for (const field of CANDIDATE_LAYERS) {
        let result;
        try {
          result = keyword.bestMatch([t], { fields: [field], limit: Number.MAX_SAFE_INTEGER });
        } catch {
          continue;
        }
        for (const row of result.results) {
          const f = files.get(row.path);
          if (f) candidates.add(f);
        }
        for (const [from, to] of Object.entries(result.correctedKeywords)) {
          if (!queryTerms.includes(to)) queryTerms.push(to);
          corrected[from] ??= to;
        }
      }
    }
    const scored = [...candidates]
      .map((f) => ({ f, s: score(f, queryTerms) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || (a.f.path < b.f.path ? -1 : 1));
    return { scored, queryTerms, corrected };
  }

  const round = (s: number): number => Math.round(s * 1000) / 1000;

  return {
    rank(query, limit = 10) {
      const startedAt = performance.now();
      const { scored, queryTerms, corrected } = lexical(query);
      return {
        files: scored
          .slice(0, limit)
          .map(({ f, s }) => ({ path: f.path, score: round(s), passages: passages(f, queryTerms) })),
        terms: queryTerms,
        correctedKeywords: corrected,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
    },
    async rankWith(query, limit, rescore, poolSize = 100) {
      const startedAt = performance.now();
      const { scored, queryTerms, corrected } = lexical(query);
      const pool = scored.slice(0, poolSize);
      let ordered = pool;
      if (pool.length > 0) {
        const fused = await rescore(
          pool.map(({ f, s }) => ({ path: f.path, score: s })),
          { correctedQuery: applyCorrections(query.trim(), corrected) },
        );
        if (fused) {
          ordered = pool
            .map(({ f }) => ({ f, s: fused.get(f.path) ?? 0 }))
            .sort((a, b) => b.s - a.s || (a.f.path < b.f.path ? -1 : 1));
        }
      }
      return {
        files: ordered
          .slice(0, limit)
          .map(({ f, s }) => ({ path: f.path, score: round(s), passages: passages(f, queryTerms) })),
        terms: queryTerms,
        correctedKeywords: corrected,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
    },
  };
}
