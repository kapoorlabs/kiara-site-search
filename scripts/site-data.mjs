// Builds the GitHub Pages demo data: the Kubernetes docs corpus, the benchmark
// questions (with relevance labels) and the latest benchmark tables.
// Run `node bench/fetch.mjs k8s && npm run build` first.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { loadKnowledgeSource } from "../dist/index.js";

const root = new URL("../", import.meta.url).pathname;
const docsDir = root + "bench/.cache/k8s/content/en/docs";
if (!existsSync(docsDir)) throw new Error("Run `node bench/fetch.mjs k8s` first");
const out = root + "site/public/data/";
mkdirSync(out, { recursive: true });

const source = await loadKnowledgeSource(docsDir);
const docs = source.documents.map((d) => ({ path: d.path, content: d.content }));
const commit = execSync("git rev-parse HEAD", { cwd: root + "bench/.cache/k8s" }).toString().trim();
const queries = readFileSync(root + "bench/datasets/k8s-docs/queries.jsonl", "utf8")
  .trim().split("\n").map((l) => JSON.parse(l))
  .map((q) => ({ id: q.id, question: q.question, keywords: q.keywords, relevant: q.relevant }));
const bytes = docs.reduce((n, d) => n + Buffer.byteLength(d.content), 0);
writeFileSync(out + "k8s.json", JSON.stringify({ commit, files: docs.length, bytes, docs, queries }));

// The concepts section as a map (the whole docs tree is too big for a page).
const vizDir = root + "site/public/viz/";
mkdirSync(vizDir, { recursive: true });
execSync(
  `node dist/viz/cli.js "${docsDir}/concepts" -o "${vizDir}k8s-concepts.html" --title "Kubernetes concepts"`,
  { cwd: root, stdio: "inherit" },
);

// Benchmark tables (committed: bench/results is local-only, so CI keeps the last refreshed copy).
const latest = root + "bench/results/latest.md";
if (!existsSync(latest) || process.argv.includes("--keep-bench")) {
  console.log(`site data: ${docs.length} docs (${(bytes / 1e6).toFixed(1)} MB), ${queries.length} queries; bench.json kept`);
  process.exit(0);
}
// "## dataset / variant" headings, each followed by a markdown table.
const md = readFileSync(latest, "utf8");
const bench = [];
let section = null, cols = null;
for (const line of md.split("\n")) {
  const h = /^## (\S+) \/ (\S+)/.exec(line);
  if (h) { section = { dataset: h[1], variant: h[2], rows: [] }; bench.push(section); cols = null; continue; }
  if (!section || !line.startsWith("|") || /^\|[-| ]+\|$/.test(line)) continue;
  const cells = line.split("|").slice(1, -1).map((c) => c.trim());
  if (!cols) { cols = cells; continue; }
  section.rows.push(Object.fromEntries(cols.map((c, i) => [c, i === 0 ? cells[i] : Number(cells[i].replace(/[^\d.]/g, "")) || null])));
}
writeFileSync(out + "bench.json", JSON.stringify(bench, null, 1));
console.log(`site data: ${docs.length} docs (${(bytes / 1e6).toFixed(1)} MB), ${queries.length} queries, ${bench.length} bench tables`);
