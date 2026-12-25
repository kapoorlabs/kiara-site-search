import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../lib/text.mjs";

export function bm25System({ k1 = 1.2, b = 0.75 } = {}) {
  let paths = [], tfs = [], lens = [], df = new Map(), avg = 0;
  return {
    name: "bm25",
    async setup(ds) {
      const t0 = performance.now();
      paths = ds.files; tfs = []; lens = []; df = new Map();
      for (const p of paths) {
        const toks = analyze(readFileSync(join(ds.docsDir, p), "utf8"));
        const tf = new Map();
        for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
        for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
        tfs.push(tf); lens.push(toks.length);
      }
      avg = lens.reduce((a, c) => a + c, 0) / Math.max(1, lens.length);
      return { startupMs: performance.now() - t0 };
    },
    async search(text, limit) {
      const q = [...new Set(analyze(text))];
      const N = paths.length;
      const scores = [];
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (const t of q) {
          const f = tfs[i].get(t);
          if (!f) continue;
          const n = df.get(t);
          const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
          s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + (b * lens[i]) / avg));
        }
        if (s > 0) scores.push([i, s]);
      }
      scores.sort((x, y) => y[1] - x[1]);
      return { ranked: scores.slice(0, Math.max(limit, 10)).map(([i]) => paths[i]), payloadChars: 0 };
    },
    async close() {},
  };
}
