import { normalizeText } from "../../src/pipeline/normalize.js";
import { DEFAULT_SYNONYM_GROUPS } from "../../src/pipeline/synonyms.js";
import type { IndexDocument } from "../../src/indexer.js";

export interface EvalQuery {
  readonly query: string;
  /** Title of the document that must appear in the top 5 results. */
  readonly expectedTitle: string;
}

export interface SyntheticEvalSet {
  readonly docs: readonly IndexDocument[];
  readonly plain: readonly EvalQuery[];
  readonly typo: readonly EvalQuery[];
  readonly synonym: readonly EvalQuery[];
}

/** Deterministic PRNG (mulberry32) so the corpus is stable across runs. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ONSETS = ["b", "c", "d", "f", "g", "h", "k", "l", "m", "n", "p", "r", "s", "t", "v", "z"];
const VOWELS = ["a", "e", "i", "o", "u"];

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

/** Fixed template words — must never collide with a thesaurus member. */
const TEMPLATE_WORDS = [
  "notes",
  "page",
  "explains",
  "step",
  "keeps",
  "example",
  "short",
  "using",
  "entry",
  "below",
  "stays",
  "small",
  "so",
  "reads",
  "fast",
  "each",
  "point",
  "back",
  "above",
  "reference",
  "section",
  "collects",
  "extra",
  "pointers",
  "appendix",
  "recap",
  "ends",
];

const FILLER_POOL = ["draft", "outline", "chapter", "summary", "usage", "appendix"];

const DOC_COUNT = 200;

function capitalize(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

function makeDoc(topic: string, canonical: string, fillers: readonly string[]): string {
  return [
    `# ${capitalize(topic)} Notes`,
    "",
    `This page explains ${topic} step by step and keeps the ${canonical} example short.`,
    "",
    `## Using ${topic}`,
    "",
    `The ${topic} entry below stays small so the example reads fast.`,
    "",
    `Each ${topic} note points back to the ${canonical} example above.`,
    "",
    "## Reference",
    "",
    `The ${fillers[0]} section collects extra ${topic} pointers, and the ${fillers[1]} appendix keeps the page balanced.`,
    "",
    `A short ${topic} recap ends this ${fillers[2]} note.`,
  ].join("\n");
}

function corrupt(token: string, rand: () => number): string {
  const ops = [
    () => token[0] + token, // double first letter
    () => token.slice(0, 2) + token[2] + token[2] + token.slice(3), // double an inner letter
    () => token.slice(0, -1), // drop last letter
    () => token.slice(0, 1) + token[2] + token[1] + token.slice(3), // swap letters 2 and 3
  ];
  return ops[Math.floor(rand() * ops.length)]();
}

/**
 * Builds a 200-doc corpus from known doc<->query pairs:
 * - plain queries reuse the doc's unique topic word,
 * - typo queries corrupt it by one edit,
 * - synonym queries use a thesaurus member that is NOT in the doc but
 *   canonicalizes (via the default pipeline) to a word that is.
 * Each doc carries 5 paragraphs, so the full corpus doubles as the
 * 1000-paragraph corpus for the latency measurement.
 */
export function generateSyntheticEvalSet(): SyntheticEvalSet {
  const rand = mulberry32(0x5eed);

  // Synonym groups usable for the corpus: single-word members, at least two
  // members, and no normalized member colliding with another group's member
  // or with the fixed template vocabulary (a collision would make a synonym
  // query match every doc and break the top-5 ground truth).
  const norm = (word: string): string => normalizeText(word).terms[0] ?? "";
  const seenNorms = new Set<string>(TEMPLATE_WORDS.map(norm));
  seenNorms.add(norm("doc")); // every synthetic filename contributes "doc"
  const groups = DEFAULT_SYNONYM_GROUPS.filter(
    (group) => group.length >= 2 && group.every((word) => /^[a-z]+$/.test(word)),
  ).filter((group) => {
    const norms = group.map(norm);
    return norms.every((n) => n.length > 0 && !seenNorms.has(n));
  }).map((group) => ({ canonical: group[0], alt: group[1], norms: group.map(norm) }));
  for (const group of groups) for (const n of group.norms) seenNorms.add(n);
  if (groups.length * 5 < DOC_COUNT) {
    throw new Error(`not enough clean synonym groups: ${groups.length}`);
  }

  // Distinct topic pseudo-words: unique normalized forms, pairwise normalized
  // edit distance >= 3 so a one-edit typo can only correct back to its own
  // topic, and normalized forms must not collide with template vocabulary.
  const topics: string[] = [];
  const topicNorms: string[] = [];
  let attempts = 0;
  while (topics.length < DOC_COUNT && attempts++ < 40000) {
    let word = "";
    const syllables = 3 + (rand() < 0.4 ? 1 : 0);
    for (let s = 0; s < syllables; s++) {
      word += ONSETS[Math.floor(rand() * ONSETS.length)] + VOWELS[Math.floor(rand() * VOWELS.length)];
    }
    const topicNorm = normalizeText(word).terms[0];
    if (!topicNorm || topicNorms.includes(topicNorm) || seenNorms.has(topicNorm)) continue;
    if (topicNorms.some((n) => levenshtein(n, topicNorm) < 3)) continue;
    topics.push(word);
    topicNorms.push(topicNorm);
    seenNorms.add(topicNorm);
  }
  if (topics.length < DOC_COUNT) throw new Error("could not generate enough distinct topics");

  const docs: IndexDocument[] = [];
  const plain: EvalQuery[] = [];
  const typo: EvalQuery[] = [];
  const synonym: EvalQuery[] = [];

  for (let i = 0; i < DOC_COUNT; i++) {
    const topic = topics[i];
    const group = groups[i % groups.length];
    const fillers = [0, 1, 2].map((k) => FILLER_POOL[(i + k) % FILLER_POOL.length]);
    const path = `doc-${i}-${topic}.md`;
    const title = `${capitalize(topic)} Notes`;
    docs.push({ path, content: makeDoc(topic, group.canonical, fillers) });

    plain.push({ query: topic, expectedTitle: title });

    // One-edit corruption whose normalized form stays one edit from the
    // topic's normalized term, so kiara's dictionary correction finds it.
    let typoQuery: string | undefined;
    for (let attempt = 0; attempt < 8 && !typoQuery; attempt++) {
      const candidate = corrupt(topic, rand);
      const candidateNorm = normalizeText(candidate).terms[0];
      if (
        candidateNorm &&
        candidateNorm !== topicNorms[i] &&
        levenshtein(candidateNorm, topicNorms[i]) === 1
      ) {
        typoQuery = candidate;
      }
    }
    if (typoQuery) typo.push({ query: typoQuery, expectedTitle: title });

    synonym.push({ query: group.alt, expectedTitle: title });
  }

  return { docs, plain, typo, synonym };
}