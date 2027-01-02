import { KeywordSearch, Store, defineSchema } from "@kapoorlabs/kiara-ts";
import { buildSchemaFieldsV2 } from "./fields.js";
import { htmlToText } from "./html.js";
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
  /**
   * Paragraphs of a file, parsed on demand for the returned files only. Give it when rows are coarser than
   * paragraphs (section-depth graphs) so passages stay paragraph-sized; without it, passages are row texts.
   */
  readonly paragraphs?: (path: string) => readonly { readonly text: string; readonly plain: string; readonly headings: readonly string[] }[] | null;
}

/** Field order: title/path, headings, body. */
const FIELD_COUNT = 3;
const [T, H, B] = [0, 1, 2] as const;
/** Field weights: title/path, headings, body. */
const WEIGHT = [3, 2, 1] as const;
/** Per-field length normalization (BM25F b). */
const LENGTH_NORM = [0.3, 0.5, 0.5] as const;
const K1 = 1.2;
/** Blend weight of the exact-surface channel (stems, no synonym folding) over the top lexical pool. */
const EXACT_WEIGHT = 0.3;
const EXACT_POOL = 100;
/** Question filler words that carry no topical signal in natural-language queries. */
const QUERY_FILLER = ["make", "sure", "need", "want", "use", "using", "way", "able", "possible", "happen", "happens"];
const CANDIDATE_LAYERS = ["fileTerms", "headingTerms", "paragraphTerms"] as const;

/**
 * One scoring channel as compressed postings (CSR): per field, the postings of
 * term id `t` are `docs/tf[start[t] .. start[t + 1])`, docs ascending. Typed
 * arrays keep a corpus of thousands of files in a few MB instead of one Map per
 * file and field.
 */
interface Channel {
  readonly vocab: Map<string, number>;
  readonly start: readonly Uint32Array[];
  readonly docs: readonly Uint32Array[];
  readonly tf: readonly Uint32Array[];
  readonly len: readonly Uint32Array[];
  readonly df: Uint32Array;
  readonly avg: readonly number[];
}

class ChannelBuilder {
  readonly vocab = new Map<string, number>();
  private readonly ids: number[][] = [[], [], []];
  private readonly docIds: number[][] = [[], [], []];
  private readonly counts: number[][] = [[], [], []];
  private readonly df: number[] = [];
  private readonly lastDoc: number[] = [];
  readonly len: Uint32Array[];
  private docsWithStats = 0;

  constructor(private readonly n: number) {
    this.len = [new Uint32Array(n), new Uint32Array(n), new Uint32Array(n)];
  }

  /** Add one document's per-field term counts and lengths. Call in ascending doc order. */
  add(doc: number, fields: readonly Map<string, number>[], lens: readonly number[]): void {
    this.docsWithStats++;
    for (let k = 0; k < FIELD_COUNT; k++) {
      this.len[k]![doc] = lens[k]!;
      for (const [term, count] of fields[k]!) {
        let id = this.vocab.get(term);
        if (id === undefined) {
          id = this.vocab.size;
          this.vocab.set(term, id);
          this.df.push(0);
          this.lastDoc.push(-1);
        }
        if (this.lastDoc[id] !== doc) {
          this.lastDoc[id] = doc;
          this.df[id]!++;
        }
        this.ids[k]!.push(id);
        this.docIds[k]!.push(doc);
        this.counts[k]!.push(count);
      }
    }
  }

  build(): Channel {
    const size = this.vocab.size;
    const start: Uint32Array[] = [];
    const docs: Uint32Array[] = [];
    const tf: Uint32Array[] = [];
    const avg: number[] = [];
    for (let k = 0; k < FIELD_COUNT; k++) {
      const ids = this.ids[k]!;
      const offsets = new Uint32Array(size + 1);
      for (const id of ids) offsets[id + 1]!++;
      for (let t = 0; t < size; t++) offsets[t + 1]! += offsets[t]!;
      const cursor = offsets.slice(0, size);
      const d = new Uint32Array(ids.length);
      const c = new Uint32Array(ids.length);
      for (let p = 0; p < ids.length; p++) {
        const at = cursor[ids[p]!]!++;
        d[at] = this.docIds[k]![p]!;
        c[at] = this.counts[k]![p]!;
      }
      start.push(offsets);
      docs.push(d);
      tf.push(c);
      let total = 0;
      for (const value of this.len[k]!) total += value;
      avg.push(total / Math.max(this.docsWithStats, 1) || 1);
    }
    return { vocab: this.vocab, start, docs, tf, len: this.len, df: Uint32Array.from(this.df), avg };
  }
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

  // Files in first-row order; doc index = position.
  const docIndex = new Map<string, number>();
  const paths: string[] = [];
  const rowsOf: SearchRowV2[][] = [];
  for (const row of bundle.rows as SearchRowV2[]) {
    let d = docIndex.get(row.path);
    if (d === undefined) {
      d = paths.length;
      docIndex.set(row.path, d);
      paths.push(row.path);
      rowsOf.push([]);
    }
    rowsOf[d]!.push(row);
  }
  const N = paths.length;
  const contentByPath = new Map<string, string>();
  for (const doc of options.documents ?? []) if (!contentByPath.has(doc.path)) contentByPath.set(doc.path, doc.content);

  // Exact-surface channel: stems without synonym folding, blended over the top lexical pool.
  const noSynonyms = new Map<string, string>();
  const exactCache = new Map<string, string | null>();
  const exactToken = (token: string): string | null => {
    let value = exactCache.get(token);
    if (value === undefined) {
      value = normalizeText(token, { stopwords: pipeline.stopwords, synonyms: noSynonyms }).terms[0] ?? null;
      exactCache.set(token, value);
    }
    return value;
  };
  const split = (text: string): string[] => text.toLowerCase().split(/[\p{P}\p{S}\s]+/u).filter(Boolean);
  const normCache = new Map<string, string | null>();
  const normToken = (token: string): string | null => {
    let value = normCache.get(token);
    if (value === undefined) {
      value = normalize(token)[0] ?? null;
      normCache.set(token, value);
    }
    return value;
  };

  const exactEnabled = pipeline.mode === "pipeline";
  const main = new ChannelBuilder(N);
  const exactBuilder = new ChannelBuilder(N);
  const hasExact = new Uint8Array(N);
  for (let d = 0; d < N; d++) {
    const rows = rowsOf[d]!;
    const fT = new Map<string, number>();
    const fH = new Map<string, number>();
    let fB = new Map<string, number>();
    let lenT = 0;
    let lenH = 0;
    let lenB = 0;
    for (const t of terms(rows[0]!.fileTerms)) {
      fT.set(t, 1);
      lenT++;
    }
    const headings = new Set<string>();
    for (const row of rows) {
      const heading = typeof row.headingTerms === "string" ? row.headingTerms : "";
      if (!headings.has(heading)) {
        headings.add(heading);
        for (const t of terms(heading)) {
          bump(fH, t);
          lenH++;
        }
      }
    }
    const content = contentByPath.get(paths[d]!);
    if (content === undefined) {
      for (const row of rows) {
        for (const t of terms(row.paragraphTerms)) {
          bump(fB, t);
          lenB++;
        }
      }
      main.add(d, [fT, fH, fB], [lenT, lenH, lenB]);
      continue;
    }
    fB = new Map();
    const xT = new Map<string, number>();
    const xH = new Map<string, number>();
    const xB = new Map<string, number>();
    let xLenT = 0;
    let xLenH = 0;
    let xLenB = 0;
    if (exactEnabled) {
      for (const token of split(paths[d]!.replace(/\.[a-z]+$/, "") + " " + (rows[0]?.title ?? ""))) {
        const t = exactToken(token);
        if (t === null) continue;
        xT.set(t, 1);
        xLenT++;
      }
      for (const line of content.split("\n")) {
        if (!/^#{1,6}\s/.test(line)) continue;
        for (const token of split(line)) {
          const t = exactToken(token);
          if (t === null) continue;
          bump(xH, t);
          xLenH++;
        }
      }
    }
    // Tag and attribute names are not page text.
    const countable = /\.html?$/i.test(paths[d]!) ? htmlToText(content) : content;
    for (const token of countable.toLowerCase().split(/[\p{P}\p{S}\s]+/u)) {
      if (token === "") continue;
      if (exactEnabled) {
        const x = exactToken(token);
        if (x !== null) {
          bump(xB, x);
          xLenB++;
        }
      }
      const t = normToken(token);
      if (t === null) continue;
      bump(fB, t);
      lenB++;
    }
    main.add(d, [fT, fH, fB], [lenT, lenH, lenB]);
    if (exactEnabled) {
      exactBuilder.add(d, [xT, xH, xB], [xLenT, xLenH, xLenB]);
      hasExact[d] = 1;
    }
  }
  normCache.clear();
  const lex = main.build();
  const exact = exactBuilder.build();

  const idfOf = (ch: Channel, id: number): number => {
    const n = ch.df[id] ?? 0;
    return n === 0 ? 0 : Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };
  const idf = (t: string): number => {
    const id = lex.vocab.get(t);
    return id === undefined ? 0 : idfOf(lex, id);
  };

  // Scratch buffers reused across queries (scoring is synchronous).
  const allowed = new Uint8Array(N);
  const weighted = new Float64Array(N);
  const totals = new Float64Array(N);

  /** BM25F over `docs` (written into `totals`, which the caller must reset). */
  function scoreInto(ch: Channel, docs: readonly number[], queryTerms: readonly string[]): void {
    for (const d of docs) allowed[d] = 1;
    const touched: number[] = [];
    for (const t of queryTerms) {
      const id = ch.vocab.get(t);
      if (id === undefined) continue;
      for (let k = 0; k < FIELD_COUNT; k++) {
        const docs_ = ch.docs[k]!;
        const tf = ch.tf[k]!;
        const len = ch.len[k]!;
        const b = LENGTH_NORM[k];
        const avg = ch.avg[k]!;
        for (let p = ch.start[k]![id]!, end = ch.start[k]![id + 1]!; p < end; p++) {
          const d = docs_[p]!;
          if (allowed[d] === 0) continue;
          if (weighted[d] === 0) touched.push(d);
          weighted[d] += (WEIGHT[k] * tf[p]!) / (1 - b + (b * len[d]!) / avg);
        }
      }
      const w = idfOf(ch, id);
      for (const d of touched) {
        const x = weighted[d]!;
        totals[d] += (w * x) / (K1 + x);
        weighted[d] = 0;
      }
      touched.length = 0;
    }
    for (const d of docs) allowed[d] = 0;
  }

  const corrector = createQueryCorrector(new Set(lex.vocab.keys()), normalize, (t) => {
    const id = lex.vocab.get(t);
    return id === undefined ? 0 : lex.df[id]!;
  });
  const exactFiller = new Set(QUERY_FILLER.map(exactToken).filter((t): t is string => t !== null));
  const filler = new Set(
    QUERY_FILLER.flatMap((w) =>
      pipeline.mode === "pipeline"
        ? normalizeText(w, { stopwords: new Set<string>(), synonyms: pipeline.synonyms }).terms
        : normalizeTextRaw(w).terms,
    ),
  );
  const passagesPerFile = options.passagesPerFile ?? 3;
  const passageChars = options.passageChars ?? 700;

  function lineOf(path: string, text: string): number | null {
    const content = contentByPath.get(path);
    if (!content) return null;
    // Probe with the first line of the paragraph, shortened; inline markdown may differ, so try shorter probes.
    const first = text.split("\n")[0]!.trim();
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

  /** Normalized paragraphs of recently returned files (small LRU: only top results are parsed). */
  const paragraphCache = new Map<string, { text: string; terms: Set<string> }[]>();
  function paragraphsOf(path: string): { text: string; terms: Set<string> }[] | null {
    const cached = paragraphCache.get(path);
    if (cached) {
      paragraphCache.delete(path);
      paragraphCache.set(path, cached);
      return cached;
    }
    const parsed = options.paragraphs?.(path);
    if (!parsed) return null;
    // Same term derivation as the bundle projection: raw tokens per heading / paragraph, then the pipeline.
    const termsOf = (raw: string): string[] => normalize(normalizeTextRaw(raw).terms.join(" "));
    const value = parsed
      .filter((p) => p.text.trim() !== "")
      .map((p) => ({ text: p.text, terms: new Set([...p.headings.flatMap(termsOf), ...termsOf(p.plain)]) }));
    paragraphCache.set(path, value);
    if (paragraphCache.size > 64) paragraphCache.delete(paragraphCache.keys().next().value!);
    return value;
  }

  /** Best paragraphs of a file, best first. */
  function passages(d: number, queryTerms: readonly string[]): RankedPassage[] {
    const weights = queryTerms.map((t) => [t, idf(t)] as const);
    const units =
      paragraphsOf(paths[d]!) ??
      rowsOf[d]!
        .filter((row) => typeof row.text === "string" && row.text !== "")
        .map((row) => ({ text: row.text, terms: new Set([...terms(row.headingTerms), ...terms(row.paragraphTerms)]) }));
    const scored: [string, number][] = [];
    const seen = new Set<string>();
    for (const unit of units) {
      if (seen.has(unit.text)) continue;
      seen.add(unit.text);
      let s = 0;
      for (const [t, w] of weights) if (unit.terms.has(t)) s += w;
      if (s > 0) scored.push([unit.text, s]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    return scored.slice(0, passagesPerFile).map(([text]) => ({ text: cap(text), line: lineOf(paths[d]!, text) }));
  }

  interface Scored {
    d: number;
    s: number;
  }
  interface Lexical {
    readonly scored: Scored[];
    readonly queryTerms: string[];
    readonly corrected: Record<string, string>;
  }
  const byScore = (a: Scored, b: Scored): number => b.s - a.s || (paths[a.d]! < paths[b.d]! ? -1 : 1);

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

    const candidates = new Set<number>();
    for (const t of [...queryTerms]) {
      for (const field of CANDIDATE_LAYERS) {
        let result;
        try {
          result = keyword.bestMatch([t], { fields: [field], limit: Number.MAX_SAFE_INTEGER });
        } catch {
          continue;
        }
        for (const row of result.results) {
          const d = docIndex.get(row.path);
          if (d !== undefined) candidates.add(d);
        }
        for (const [from, to] of Object.entries(result.correctedKeywords)) {
          if (!queryTerms.includes(to)) queryTerms.push(to);
          corrected[from] ??= to;
        }
      }
    }
    // Section-depth graphs omit text under deeper headings; the word counts cover the whole file.
    for (const t of queryTerms) {
      const id = lex.vocab.get(t);
      if (id === undefined) continue;
      for (let p = lex.start[B]![id]!; p < lex.start[B]![id + 1]!; p++) candidates.add(lex.docs[B]![p]!);
    }
    const docs = [...candidates];
    scoreInto(lex, docs, queryTerms);
    const scored: Scored[] = [];
    for (const d of docs) {
      if (totals[d]! > 0) scored.push({ d, s: totals[d]! });
      totals[d] = 0;
    }
    scored.sort(byScore);
    if (exactEnabled && exact.vocab.size > 0 && scored.length > 1) {
      let qx = [...new Set(split(trimmed).map(exactToken).filter((t): t is string => t !== null))];
      const topicalX = qx.filter((t) => !exactFiller.has(t));
      if (topicalX.length > 0) qx = topicalX;
      qx = qx.filter((t) => exact.vocab.has(t));
      if (qx.length > 0) {
        const pool = scored.slice(0, EXACT_POOL);
        const maxS = pool[0]!.s;
        const poolDocs = pool.map((x) => x.d).filter((d) => hasExact[d] === 1);
        scoreInto(exact, poolDocs, qx);
        const ex = pool.map((x) => totals[x.d]!);
        for (const d of poolDocs) totals[d] = 0;
        const maxE = Math.max(...ex);
        if (maxE > 0 && maxS > 0) {
          pool.forEach((x, i) => {
            x.s = maxS * ((1 - EXACT_WEIGHT) * (x.s / maxS) + EXACT_WEIGHT * (ex[i]! / maxE));
          });
          pool.sort(byScore);
          scored.splice(0, pool.length, ...pool);
        }
      }
    }
    return { scored, queryTerms, corrected };
  }

  const round = (s: number): number => Math.round(s * 1000) / 1000;
  const toFiles = (list: readonly Scored[], limit: number, queryTerms: readonly string[]): RankedFile[] =>
    list.slice(0, limit).map(({ d, s }) => ({ path: paths[d]!, score: round(s), passages: passages(d, queryTerms) }));

  return {
    rank(query, limit = 10) {
      const startedAt = performance.now();
      const { scored, queryTerms, corrected } = lexical(query);
      return {
        files: toFiles(scored, limit, queryTerms),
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
          pool.map(({ d, s }) => ({ path: paths[d]!, score: s })),
          { correctedQuery: applyCorrections(query.trim(), corrected) },
        );
        if (fused) {
          ordered = pool.map(({ d }) => ({ d, s: fused.get(paths[d]!) ?? 0 })).sort(byScore);
        }
      }
      return {
        files: toFiles(ordered, limit, queryTerms),
        terms: queryTerms,
        correctedKeywords: corrected,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
    },
  };
}
