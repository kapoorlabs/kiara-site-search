/** ranked: string[] of file paths (best first). relevant: { path: grade>0 }. */
export function ndcgAt(ranked, relevant, k = 10) {
  let dcg = 0;
  ranked.slice(0, k).forEach((p, i) => { const g = relevant[p] ?? 0; if (g > 0) dcg += (2 ** g - 1) / Math.log2(i + 2); });
  const ideal = Object.values(relevant).sort((a, b) => b - a).slice(0, k);
  let idcg = 0;
  ideal.forEach((g, i) => { idcg += (2 ** g - 1) / Math.log2(i + 2); });
  return idcg === 0 ? 0 : dcg / idcg;
}
export function recallAt(ranked, relevant, k = 5) {
  const rel = Object.keys(relevant);
  if (rel.length === 0) return 0;
  const top = new Set(ranked.slice(0, k));
  return rel.filter((p) => top.has(p)).length / rel.length;
}
export function mrrAt(ranked, relevant, k = 10) {
  const i = ranked.slice(0, k).findIndex((p) => (relevant[p] ?? 0) > 0);
  return i < 0 ? 0 : 1 / (i + 1);
}
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
export const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
export const median = (v) => percentile(v, 50);
