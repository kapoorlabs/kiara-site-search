import { stemEnglishToken } from "@kapoorlabs/kiara-ts";
import { DEFAULT_STOPWORDS } from "../../dist/index.js";

const STOP = new Set(DEFAULT_STOPWORDS);

/** Lowercase split on punctuation/symbols/whitespace (same as src/pipeline/normalize.ts). */
export function tokenize(raw) {
  return raw.toLowerCase().split(/[\p{P}\p{S}\s]+/u).filter(Boolean);
}

/** Query words as a grep user would type them: lowercase, stop words and pure numbers removed, no stemming, deduped. */
export function grepTerms(query) {
  const out = [];
  for (const t of tokenize(query)) {
    if (STOP.has(t) || /^\d+$/.test(t) || t.length < 2) continue;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** BM25 analyzer: tokenize, drop stop words/numbers, Porter-style stem. Keeps duplicates (term frequency). */
export function analyze(raw) {
  const out = [];
  for (const t of tokenize(raw)) {
    if (STOP.has(t) || /^\d+$/.test(t)) continue;
    const s = /\d/.test(t) ? t : stemEnglishToken(t);
    if (!STOP.has(s)) out.push(s);
  }
  return out;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/**
 * One single-edit typo (delete, substitute, transpose or insert, chosen by rng) in the longest word of
 * length >= 5 of `query`. Edits never touch the first letter. Returns the query unchanged if no word qualifies.
 */
export function makeTypo(query, rand) {
  const words = query.split(" ");
  let best = -1;
  words.forEach((w, i) => {
    if (/^[a-z]+$/i.test(w) && w.length >= 5 && (best < 0 || w.length > words[best].length)) best = i;
  });
  if (best < 0) return query;
  const w = words[best];
  const pos = 1 + Math.floor(rand() * (w.length - 2)); // 1..len-2
  const op = Math.floor(rand() * 4);
  const ch = LETTERS[Math.floor(rand() * 26)];
  let t;
  if (op === 0) t = w.slice(0, pos) + w.slice(pos + 1);
  else if (op === 1) t = w.slice(0, pos) + (ch === w[pos] ? LETTERS[(LETTERS.indexOf(ch) + 1) % 26] : ch) + w.slice(pos + 1);
  else if (op === 2) t = w[pos] === w[pos + 1]
    ? w.slice(0, pos) + w.slice(pos + 1)
    : w.slice(0, pos) + w[pos + 1] + w[pos] + w.slice(pos + 2);
  else t = w.slice(0, pos) + ch + w.slice(pos);
  words[best] = t;
  return words.join(" ");
}
