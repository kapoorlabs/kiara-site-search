/** Question words / auxiliaries that mark a natural-language question. */
const QUESTION_START = /^(how|what|why|when|where|which|who|whom|whose|can|could|should|would|will|do|does|did|is|are|was|were|i|my|explain|show|tell|list|describe)\b/i;

/**
 * True when the query reads like a sentence or question (not a keyword query).
 * Semantic re-scoring helps these and hurts short keyword queries.
 */
export function isQuestionLike(query: string): boolean {
  const q = query.trim();
  if (q === "") return false;
  if (q.endsWith("?")) return true;
  if (QUESTION_START.test(q)) return true;
  return q.split(/\s+/).length >= 5;
}

export interface FuseOptions {
  /** Weight of the semantic score (0..1, default 0.5). */
  readonly weight?: number;
  /** Cosine similarity treated as "unrelated" (default 0.5). */
  readonly floor?: number;
}

/**
 * Fuse lexical scores with semantic cosine similarities over the same pool:
 * (1-w) * lex / maxLex + w * max(0, (cos - floor) / (maxCos - floor)).
 * Files without a cosine get the semantic part 0.
 */
export function fuseScores(
  pool: readonly { readonly path: string; readonly score: number }[],
  cosine: ReadonlyMap<string, number>,
  options: FuseOptions = {},
): Map<string, number> {
  const w = options.weight ?? 0.5;
  const floor = options.floor ?? 0.5;
  const maxLex = Math.max(0, ...pool.map((p) => p.score)) || 1;
  let maxCos = floor;
  for (const p of pool) maxCos = Math.max(maxCos, cosine.get(p.path) ?? floor);
  const span = maxCos - floor || 1;
  const out = new Map<string, number>();
  for (const p of pool) {
    const c = cosine.get(p.path);
    const dense = c === undefined ? 0 : Math.max(0, (c - floor) / span);
    out.set(p.path, (1 - w) * (p.score / maxLex) + w * dense);
  }
  return out;
}
