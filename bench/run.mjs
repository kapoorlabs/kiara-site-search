import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cpus, totalmem, platform, release } from "node:os";
import { loadK8s, loadSciFact } from "./lib/datasets.mjs";
import { ndcgAt, recallAt, mrrAt, percentile, mean, median } from "./lib/metrics.mjs";
import { grepSystem } from "./systems/grep.mjs";
import { bm25System } from "./systems/bm25.mjs";
import { kiaraSystem } from "./systems/kiara.mjs";

const RESULTS = new URL("./results/", import.meta.url).pathname;
const LIMIT = 5;
const RANK_LIMIT = 10;

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null;
if (only && only !== "k8s" && only !== "scifact") {
  console.error("--only must be k8s or scifact");
  process.exit(1);
}
const sysIdx = process.argv.indexOf("--systems");
const onlySystems = sysIdx >= 0 ? process.argv[sysIdx + 1].split(",") : null;

const loaders = [["k8s", loadK8s], ["scifact", loadSciFact]].filter(([n]) => !only || n === only);
const isKiara = (name) => name.startsWith("kiara");
const rows = [];

for (const [, load] of loaders) {
  const ds = load();
  const systems = [grepSystem("grep"), grepSystem("rg"), bm25System(), kiaraSystem("memory"), kiaraSystem("lexical"), kiaraSystem("stdio")]
    .filter((s) => !(ds.name === "scifact" && s.name === "kiara-stdio"))
    .filter((s) => !onlySystems || onlySystems.includes(s.name));
  for (const sys of systems) {
    console.error(`[bench] ${ds.name} / ${sys.name}: setup…`);
    const { startupMs } = await sys.setup(ds);
    for (const [variant, queries] of Object.entries(ds.variants)) {
      const per = [];
      for (const q of queries) {
        await sys.search(q.text, RANK_LIMIT); // warm-up (untimed)
        const t0 = performance.now();
        const r = await sys.search(q.text, RANK_LIMIT);
        const ms = performance.now() - t0;
        // Payload = what an agent receives for a top-5 answer. Kiara: its own limit-5 response.
        // Baselines: the top-5 files the agent would then have to open.
        let payloadChars = 0;
        if (isKiara(sys.name)) payloadChars = (await sys.search(q.text, LIMIT)).payloadChars;
        else for (const p of r.ranked.slice(0, LIMIT)) { try { payloadChars += statSync(join(ds.docsDir, p)).size; } catch {} }
        const rel2InPayload = r.ranked.slice(0, LIMIT).some((p) => q.relevant[p] === 2);
        per.push({ q, ms, ranked: r.ranked, payloadChars, rel2InPayload });
      }
      const row = {
        dataset: ds.name,
        variant,
        system: sys.name,
        queries: per.length,
        ndcg10: mean(per.map((x) => ndcgAt(x.ranked, x.q.relevant, 10))),
        recall5: mean(per.map((x) => recallAt(x.ranked, x.q.relevant, 5))),
        mrr10: mean(per.map((x) => mrrAt(x.ranked, x.q.relevant, 10))),
        p50ms: percentile(per.map((x) => x.ms), 50),
        p95ms: percentile(per.map((x) => x.ms), 95),
        payloadTokensMedian: Math.round(median(per.map((x) => x.payloadChars)) / 4),
        rel2Rate: mean(per.map((x) => (x.rel2InPayload ? 1 : 0))),
        startupMs,
      };
      if (sys.name === "kiara" || sys.name === "bm25") {
        row.perQuery = per.map((x) => ({
          id: x.q.id,
          text: x.q.text,
          ranked: x.ranked.slice(0, 5),
          ndcg: ndcgAt(x.ranked, x.q.relevant, 10),
        }));
      }
      rows.push(row);
      console.error(`[bench]   ${variant}: nDCG@10=${row.ndcg10.toFixed(3)} p50=${row.p50ms.toFixed(1)}ms`);
    }
    await sys.close();
  }
}

const f3 = (n) => n.toFixed(3);
const f1 = (n) => n.toFixed(1);
const groups = [];
for (const r of rows) {
  const key = `${r.dataset} / ${r.variant}`;
  let g = groups.find((x) => x.key === key);
  if (!g) groups.push((g = { key, rows: [], n: r.queries }));
  g.rows.push(r);
}
const env = `${cpus()[0]?.model ?? "unknown CPU"}, ${Math.round(totalmem() / 2 ** 30)} GB RAM, ${platform()} ${release()}, Node ${process.version}`;
let md = `# Benchmark results\n\nRun ${new Date().toISOString().slice(0, 10)} on ${env}. Method and how to rerun: [bench/README.md](../README.md).\n\n`;
for (const g of groups) {
  md += `## ${g.key} (${g.n} queries)\n\n`;
  md += "| system | nDCG@10 | R@5 | MRR@10 | p50 ms | p95 ms | payload tok (median) | rel-2 in payload | startup ms |\n";
  md += "|---|---|---|---|---|---|---|---|---|\n";
  for (const r of g.rows) {
    md += `| ${r.system} | ${f3(r.ndcg10)} | ${f3(r.recall5)} | ${f3(r.mrr10)} | ${f1(r.p50ms)} | ${f1(r.p95ms)} | ${r.payloadTokensMedian} | ${r.rel2Rate === null ? "—" : f3(r.rel2Rate)} | ${f1(r.startupMs)} |\n`;
  }
  md += "\n";
}

mkdirSync(RESULTS, { recursive: true });
writeFileSync(RESULTS + "latest.json", JSON.stringify(rows, null, 2) + "\n");
writeFileSync(RESULTS + "latest.md", md);
console.log(md);
// Let the event loop drain: process.exit() aborts inside onnxruntime's native destructors.
process.exitCode = 0;
