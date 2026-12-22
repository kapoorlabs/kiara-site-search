/**
 * Built-in English stop list: the Snowball English stop list
 * (snowballstem.org), in its tokenized form — apostrophe contractions are
 * omitted because the pipeline's tokenizer splits them into the fragments
 * kept here ("you're" → "you" + "re"). BSD licensed; see README attribution.
 */
export const DEFAULT_STOPWORDS: readonly string[] = [
  "i", "me", "my", "myself", "we", "our", "ours", "ourselves",
  "you", "your", "yours", "yourself", "yourselves",
  "he", "him", "his", "himself", "she", "her", "hers", "herself",
  "it", "its", "itself", "they", "them", "their", "theirs", "themselves",
  "what", "which", "who", "whom", "this", "that", "these", "those",
  "am", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "having", "do", "does", "did", "doing",
  "a", "an", "the", "and", "but", "if", "or", "because", "as", "until",
  "while", "of", "at", "by", "for", "with", "about", "against", "between",
  "into", "through", "during", "before", "after", "above", "below",
  "to", "from", "up", "down", "in", "out", "on", "off", "over", "under",
  "again", "further", "then", "once", "here", "there", "when", "where",
  "why", "how", "all", "any", "both", "each", "few", "more", "most",
  "other", "some", "such", "no", "nor", "not", "only", "own", "same",
  "so", "than", "too", "very",
  "s", "t", "d", "ll", "m", "o", "re", "ve", "y",
  "can", "will", "just", "don", "should", "now",
  "ain", "aren", "couldn", "didn", "doesn", "hadn", "hasn", "haven",
  "isn", "ma", "mightn", "mustn", "needn", "shan", "shouldn", "wasn",
  "weren", "won", "wouldn",
];

/** Thrown when a user-supplied lexicon file is malformed (with line number). */
export class LexiconError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LexiconError";
  }
}

/**
 * Parse a stop-word file: one word per line, `#` comments, blank lines
 * skipped. An empty file is valid (it disables stop-word removal).
 */
export function parseStopwordFile(text: string): string[] {
  const words: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    if (/\s/.test(line)) {
      throw new LexiconError(
        `stop-word file line ${i + 1}: "${line}" — expected one word per line`,
      );
    }
    words.push(line.toLowerCase());
  }
  return words;
}