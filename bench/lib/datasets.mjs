import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { rng, makeTypo } from "./text.mjs";

const CACHE = new URL("../.cache/", import.meta.url).pathname;

function listMarkdown(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".md")) out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

/** Query object: { id, text, relevant: { "rel/path.md": grade } } */
export function loadK8s() {
  const docsDir = join(CACHE, "k8s/content/en/docs");
  if (!existsSync(docsDir)) throw new Error("Run `node bench/fetch.mjs` first");
  const raw = readFileSync(new URL("../datasets/k8s-docs/queries.jsonl", import.meta.url), "utf8")
    .trim().split("\n").map((l) => JSON.parse(l));
  const rand = rng(42);
  const variants = {
    natural: raw.map((q) => ({ id: q.id, text: q.question, relevant: q.relevant })),
    keyword: raw.map((q) => ({ id: q.id, text: q.keywords, relevant: q.relevant })),
    typo: raw.map((q) => ({ id: q.id, text: makeTypo(q.keywords, rand), relevant: q.relevant })),
  };
  return { name: "k8s", docsDir, files: listMarkdown(docsDir), variants };
}

/** SciFact: materialise corpus.jsonl into one markdown file per doc (once), test qrels only. */
export function loadSciFact() {
  const base = join(CACHE, "scifact");
  const docsDir = join(base, "docs");
  if (!existsSync(docsDir)) {
    mkdirSync(docsDir, { recursive: true });
    for (const line of readFileSync(join(base, "corpus.jsonl"), "utf8").trim().split("\n")) {
      const d = JSON.parse(line);
      writeFileSync(join(docsDir, `${d._id}.md`), `# ${d.title}\n\n${d.text}\n`);
    }
  }
  const qrels = new Map();
  for (const line of readFileSync(join(base, "qrels/test.tsv"), "utf8").trim().split("\n").slice(1)) {
    const [qid, did, score] = line.split("\t");
    if (Number(score) <= 0) continue;
    if (!qrels.has(qid)) qrels.set(qid, {});
    qrels.get(qid)[`${did}.md`] = Number(score);
  }
  const queries = [];
  for (const line of readFileSync(join(base, "queries.jsonl"), "utf8").trim().split("\n")) {
    const q = JSON.parse(line);
    if (qrels.has(q._id)) queries.push({ id: q._id, text: q.text, relevant: qrels.get(q._id) });
  }
  return { name: "scifact", docsDir, files: listMarkdown(docsDir), variants: { natural: queries } };
}
