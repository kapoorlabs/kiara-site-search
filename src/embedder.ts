import type { EmbeddingFunction } from "./types.js";

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a(text: string, seed: number): number {
  let hash = (FNV_OFFSET_BASIS ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash >>> 0;
}

export function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
}

export function l2Normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

/**
 * Dependency-free feature-hashing embedder. Deterministic, offline, instant —
 * good enough to re-rank a keyword stage that has already found the
 * right neighborhood, which is all Kiara asks of it.
 */
export function hashingEmbedder(dimensions = 256): EmbeddingFunction {
  if (dimensions < 1) {
    throw new RangeError("dimensions must be at least 1");
  }
  return async (texts) =>
    texts.map((text) => {
      const vector = new Array<number>(dimensions).fill(0);
      const tokens = tokenizeWords(text);
      for (let i = 0; i < tokens.length; i++) {
        vector[fnv1a(tokens[i], 1) % dimensions] += 1;
        if (i + 1 < tokens.length) {
          vector[fnv1a(`${tokens[i]} ${tokens[i + 1]}`, 2) % dimensions] += 1;
        }
      }
      return l2Normalize(vector);
    });
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) {
    throw new RangeError("vectors must have the same dimensionality");
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator === 0 ? 0 : dot / denominator;
}