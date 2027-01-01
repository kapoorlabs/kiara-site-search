import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Embeds texts into L2-normalised vectors. `kind` lets query-side prefixes be applied. */
export type Embedder = (texts: readonly string[], kind: "query" | "passage") => Promise<Float32Array[]>;

export const DEFAULT_SEMANTIC_MODEL = "Xenova/bge-small-en-v1.5";
const BGE_QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

/** Default directory for cached chunk vectors. */
export function defaultSemanticCacheDir(): string {
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "kiara-mcp");
}

/**
 * Split a document into embedding chunks: paragraphs packed up to `chunkChars`, each prefixed with
 * the document title and its path words (so short chunks keep their topic). At most `maxChunks`.
 */
export function chunkDocument(path: string, content: string, chunkChars = 1200, maxChunks = 40): string[] {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  const body = fm ? content.slice(fm[0].length) : content;
  const fmTitle = fm ? /^title:\s*["']?(.+?)["']?\s*$/m.exec(fm[1])?.[1] : undefined;
  const title = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? fmTitle ?? path;
  const prefix = `${title}\n${path.replace(/\.(md|mdx|html?)$/i, "").replace(/[/_-]+/g, " ")}\n`;
  const out: string[] = [];
  let current = "";
  for (const para of body.split(/\n\s*\n/)) {
    if (para.trim() === "") continue;
    if (current && current.length + para.length > chunkChars) {
      out.push(current);
      current = "";
      if (out.length >= maxChunks) break;
    }
    current += (current ? "\n\n" : "") + para.slice(0, chunkChars * 2);
  }
  if (current.trim() && out.length < maxChunks) out.push(current);
  if (out.length === 0) out.push("");
  return out.map((c) => prefix + c);
}

/** Load the local transformers.js embedder, or null when the optional dependency is missing/broken. */
export async function loadTransformersEmbedder(model = DEFAULT_SEMANTIC_MODEL): Promise<Embedder | null> {
  const specifier = "@huggingface/transformers";
  let mod: { pipeline: (task: string, model: string, options: object) => Promise<unknown> };
  try {
    mod = (await import(specifier)) as typeof mod;
  } catch {
    return null;
  }
  type Extractor = (input: string[], options: object) => Promise<{ dims: number[]; data: Float32Array }>;
  let extractor: Extractor;
  try {
    extractor = (await mod.pipeline("feature-extraction", model, { dtype: "q8" })) as Extractor;
  } catch {
    return null;
  }
  return async (texts, kind) => {
    const input = kind === "query" ? texts.map((t) => BGE_QUERY_PREFIX + t) : [...texts];
    const out = await extractor(input, { pooling: "cls", normalize: true });
    const dim = out.dims[out.dims.length - 1];
    return texts.map((_, i) => Float32Array.from(out.data.subarray(i * dim, (i + 1) * dim)));
  };
}

export interface SemanticIndexOptions {
  readonly embed: Embedder;
  /** Cache file base path (writes `<base>.json` + `<base>.bin`); null disables caching. */
  readonly cacheFile: string | null;
  /** Model id, part of each chunk's cache key. */
  readonly model?: string;
  /** Vectors already in memory, by chunk key; used when the cache has none. */
  readonly seed?: ReadonlyMap<string, Float32Array>;
  readonly log?: (message: string) => void;
  readonly batchSize?: number;
}

export interface SemanticIndex {
  /** True once every chunk has a vector. */
  readonly ready: boolean;
  /** Resolves true when all chunks are embedded, false if embedding failed or was disposed. */
  readonly whenReady: Promise<boolean>;
  /** Max chunk cosine per path (only paths that have vectors), or null when not ready. */
  cosineByFile(query: string, paths: readonly string[]): Promise<Map<string, number> | null>;
  /** Vectors embedded so far, by chunk key. */
  vectors(): ReadonlyMap<string, Float32Array>;
  /** Stop background embedding. */
  dispose(): void;
}

interface Chunk {
  readonly path: string;
  readonly text: string;
  readonly key: string;
  vector: Float32Array | null;
}

async function readCache(base: string): Promise<Map<string, Float32Array>> {
  const out = new Map<string, Float32Array>();
  try {
    const header = JSON.parse(await readFile(`${base}.json`, "utf8")) as { dim: number; keys: string[] };
    const buf = await readFile(`${base}.bin`);
    const all = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    if (all.length !== header.keys.length * header.dim) return out;
    header.keys.forEach((key, i) => out.set(key, all.subarray(i * header.dim, (i + 1) * header.dim)));
  } catch {
    // no cache yet
  }
  return out;
}

async function writeCache(base: string, chunks: readonly Chunk[]): Promise<void> {
  const done = chunks.filter((c) => c.vector);
  if (done.length === 0) return;
  const dim = done[0].vector!.length;
  const all = new Float32Array(done.length * dim);
  done.forEach((c, i) => all.set(c.vector!, i * dim));
  await mkdir(dirname(base), { recursive: true });
  await writeFile(`${base}.bin`, Buffer.from(all.buffer));
  await writeFile(`${base}.json`, JSON.stringify({ dim, keys: done.map((c) => c.key) }));
}

/**
 * Build the semantic index: vectors come from the cache when present; missing chunks are embedded in
 * the background (batches, yielding between them), then the cache is rewritten. Resolves once the cache
 * is loaded, so a warm cache is `ready` immediately.
 */
export async function createSemanticIndex(
  documents: readonly { readonly path: string; readonly content: string }[],
  options: SemanticIndexOptions,
): Promise<SemanticIndex> {
  const model = options.model ?? DEFAULT_SEMANTIC_MODEL;
  const log = options.log ?? (() => {});
  const batchSize = options.batchSize ?? 32;
  const chunks: Chunk[] = [];
  for (const doc of documents) {
    for (const text of chunkDocument(doc.path, doc.content)) {
      const key = createHash("sha1").update(model).update("\0").update(text).digest("hex");
      chunks.push({ path: doc.path, text, key, vector: null });
    }
  }
  const cached = options.cacheFile ? await readCache(options.cacheFile) : new Map<string, Float32Array>();
  for (const c of chunks) c.vector = cached.get(c.key) ?? options.seed?.get(c.key) ?? null;
  const missing = chunks.filter((c) => !c.vector);

  const byPath = new Map<string, Chunk[]>();
  for (const c of chunks) {
    const list = byPath.get(c.path);
    if (list) list.push(c);
    else byPath.set(c.path, [c]);
  }

  let ready = missing.length === 0;
  let disposed = false;
  const whenReady = ready
    ? Promise.resolve(true)
    : (async () => {
        log(`semantic: embedding ${missing.length} of ${chunks.length} chunks in the background`);
        const started = Date.now();
        try {
          for (let i = 0; i < missing.length; i += batchSize) {
            if (disposed) return false;
            const batch = missing.slice(i, i + batchSize);
            const vectors = await options.embed(batch.map((c) => c.text), "passage");
            batch.forEach((c, j) => (c.vector = vectors[j]));
            await new Promise((r) => setImmediate(r));
          }
          if (options.cacheFile) await writeCache(options.cacheFile, chunks);
          ready = true;
          log(`semantic: ready (${chunks.length} chunks, ${Math.round((Date.now() - started) / 1000)} s)`);
          return true;
        } catch (error) {
          log(`semantic: disabled (${error instanceof Error ? error.message : String(error)})`);
          return false;
        }
      })();

  return {
    get ready() {
      return ready;
    },
    whenReady,
    async cosineByFile(query, paths) {
      if (!ready) return null;
      const [q] = await options.embed([query], "query");
      const out = new Map<string, number>();
      for (const path of paths) {
        let best = -Infinity;
        for (const c of byPath.get(path) ?? []) {
          const v = c.vector!;
          let s = 0;
          for (let k = 0; k < v.length; k++) s += v[k] * q[k];
          if (s > best) best = s;
        }
        if (best > -Infinity) out.set(path, best);
      }
      return out;
    },
    vectors() {
      const out = new Map<string, Float32Array>();
      for (const c of chunks) if (c.vector) out.set(c.key, c.vector);
      return out;
    },
    dispose() {
      disposed = true;
    },
  };
}
