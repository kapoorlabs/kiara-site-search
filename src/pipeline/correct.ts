/**
 * Query-side typo correction for normalized indexes (plan §8 step 1).
 *
 * The index stores pipeline-canonical terms (stemmed + synonym-canonicalized),
 * so kiara's built-in one-edit correction — which fuzzy-matches against the
 * row vocabulary — cannot bridge a typo whose *canonical form* moved:
 * a typo of "setup" ("seutp") is one edit from "setup" but far from the
 * canonical "instal" it was indexed under, and a typo that breaks the
 * stemmer's pattern ("configuraton") never stems to "configur" at all.
 *
 * The fix stays query-side: for each query term that is not in the index
 * vocabulary, generate one-edit variants of the originating raw token, push
 * each variant through the same pipeline as the index, and accept the first
 * variant whose normalized form lands in the vocabulary. The index and the
 * OKF graph stay untouched.
 */

/** Long tokens are almost certainly not typos; correcting them is slow and pointless. */
const MAX_CORRECTABLE_LENGTH = 20;

const ALPHABET = "abcdefghijklmnopqrstuvwxyz".split("");

/**
 * @param vocabulary canonical terms present in the index (any layer)
 * @param normalize maps a raw token to its normalized term(s) — the same
 *   pipeline the index was built with
 */
export interface QueryCorrector {
  correct(
    rawQuery: string,
    terms: readonly string[],
  ): { terms: string[]; corrections: Record<string, string> };
}

export function createQueryCorrector(
  vocabulary: ReadonlySet<string>,
  normalize: (raw: string) => readonly string[],
  /** Optional term weight (e.g. document frequency). When given, the in-vocabulary
   * variant with the highest weight wins instead of the first one generated. */
  weight?: (term: string) => number,
): QueryCorrector {
  return {
    correct(rawQuery, terms) {
      if (terms.length === 0 || vocabulary.size === 0) {
        return { terms: [...terms], corrections: {} };
      }

      // Map each normalized term back to a raw query token that produced it,
      // so variants are generated from the user's actual word.
      const termToRaw = new Map<string, string>();
      for (const rawToken of rawQuery.split(/[^a-zA-Z0-9]+/)) {
        if (!rawToken) continue;
        for (const term of normalize(rawToken)) {
          if (!termToRaw.has(term)) termToRaw.set(term, rawToken);
        }
      }

      const corrected: string[] = [];
      const corrections: Record<string, string> = {};
      let replaced = false;
      for (const term of terms) {
        if (vocabulary.has(term)) {
          corrected.push(term);
          continue;
        }
        const replacement = correctTerm(term, termToRaw.get(term) ?? term);
        if (replacement === null) {
          corrected.push(term);
          continue;
        }
        corrected.push(...replacement.terms);
        corrections[replacement.rawToken] = replacement.terms.join(" ");
        replaced = true;
      }
      if (!replaced) return { terms: [...terms], corrections: {} };
      return { terms: corrected, corrections };
    },
  };

  function correctTerm(
    term: string,
    rawToken: string,
  ): { terms: string[]; rawToken: string } | null {
    if (!/^[a-zA-Z]+$/.test(rawToken)) return null;
    const word = rawToken.toLowerCase();
    if (word.length < 3 || word.length > MAX_CORRECTABLE_LENGTH) return null;

    // Cheapest and most common mutations first; the first variant whose
    // normalized form is fully in the vocabulary wins.
    const variants: string[] = [];
    for (let i = 0; i < word.length; i++) variants.push(word.slice(0, i) + word.slice(i + 1));
    for (let i = 0; i < word.length - 1; i++) {
      variants.push(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
    }
    for (let i = 0; i < word.length; i++) {
      for (const letter of ALPHABET) {
        if (letter !== word[i]) variants.push(word.slice(0, i) + letter + word.slice(i + 1));
      }
    }
    for (let i = 0; i <= word.length; i++) {
      for (const letter of ALPHABET) {
        variants.push(word.slice(0, i) + letter + word.slice(i));
      }
    }

    let best: string[] | null = null;
    let bestWeight = -Infinity;
    const seen = new Set<string>();
    for (const variant of variants) {
      if (seen.has(variant)) continue;
      seen.add(variant);
      const outs = normalize(variant);
      if (outs.length === 0 || !outs.every((candidate) => vocabulary.has(candidate))) continue;
      if (!weight) return { terms: [...outs], rawToken };
      const w = Math.min(...outs.map(weight));
      if (w > bestWeight) {
        best = [...outs];
        bestWeight = w;
      }
    }
    return best ? { terms: best, rawToken } : null;
  }
}