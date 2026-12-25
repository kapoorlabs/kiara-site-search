// Runs in a Web Worker: indexes the corpus with the same pipeline as kiara-mcp
// (section graph → bundle → file ranker with paragraph passages), and answers
// each query twice — once with Kiara, once the way an agent greps.
import { buildGraph, documentParagraphs } from "../src/graph/builder.js";
import { bundleFromGraph } from "../src/graph/project.js";
import { buildPipelineMeta } from "../src/pipeline/normalize.js";
import { DEFAULT_STOPWORDS } from "../src/pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS } from "../src/pipeline/synonyms.js";
import { createFileRanker, type FileRanker } from "../src/ranker.js";
import type { SiteSearchBundleV2 } from "../src/types.js";

interface Doc { path: string; content: string }
export interface GrepHit { path: string; lines: number }
export interface KiaraHit { path: string; title?: string; passages: { text: string; line: number | null }[] }
export interface SearchReply {
  type: "result";
  id: number;
  query: string;
  kiara: { hits: KiaraHit[]; ms: number; payloadChars: number; corrected: Record<string, string> };
  grep: { terms: string[]; hits: GrepHit[]; matchedFiles: number; payloadChars: number };
}

const SHOWN = 10;      // files ranked (nDCG@10)
const PAYLOAD = 5;     // what the agent receives / reads: 5 results, as in the benchmark

let docs: Doc[] = [];
let lower: string[][] = [];
let ranker: FileRanker;
const titles = new Map<string, string>();
const stop = new Set(DEFAULT_STOPWORDS);

function grepTerms(query: string): string[] {
  const out: string[] = [];
  for (const t of query.toLowerCase().split(/[\p{P}\p{S}\s]+/u)) {
    if (!t || stop.has(t) || /^\d+$/.test(t) || t.length < 2 || out.includes(t)) continue;
    out.push(t);
  }
  return out;
}

/** `rg -i -c -e term1 -e term2 …`: rank files by the number of lines that contain any query word. */
function grep(query: string): SearchReply["grep"] {
  const terms = grepTerms(query);
  const rows: GrepHit[] = [];
  if (terms.length) {
    lower.forEach((lines, i) => {
      let n = 0;
      for (const line of lines) if (terms.some((t) => line.includes(t))) n++;
      if (n > 0) rows.push({ path: docs[i]!.path, lines: n });
    });
  }
  rows.sort((a, b) => b.lines - a.lines || (a.path < b.path ? -1 : 1));
  const byPath = new Map(docs.map((d) => [d.path, d.content.length]));
  const payloadChars = rows.slice(0, PAYLOAD).reduce((n, r) => n + (byPath.get(r.path) ?? 0), 0);
  return { terms, hits: rows.slice(0, SHOWN), matchedFiles: rows.length, payloadChars };
}

function kiara(query: string): SearchReply["kiara"] {
  const t0 = performance.now();
  const outcome = ranker.rank(query, SHOWN);
  const ms = performance.now() - t0;
  const hits: KiaraHit[] = outcome.files.map((f) => ({
    path: f.path,
    ...(titles.has(f.path) ? { title: titles.get(f.path)! } : {}),
    passages: f.passages.map((p) => ({ text: p.text, line: p.line })),
  }));
  // Byte-for-byte the JSON the MCP `search` tool returns for the top 5.
  const payload = {
    query,
    results: hits.slice(0, PAYLOAD).map((h) => ({
      filename: h.path,
      ...(h.title ? { title: h.title } : {}),
      paragraphMatch: h.passages.slice(0, 3).map((p) => p.text),
      matchLines: h.passages.slice(0, 3).map((p) => p.line),
    })),
    ...(Object.keys(outcome.correctedKeywords).length ? { correctedKeywords: outcome.correctedKeywords } : {}),
  };
  return { hits, ms, payloadChars: JSON.stringify(payload, null, 2).length, corrected: { ...outcome.correctedKeywords } };
}

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as { type: "load"; docs: Doc[] } | { type: "search"; id: number; query: string };
  if (msg.type === "load") {
    const t0 = performance.now();
    docs = msg.docs;
    lower = docs.map((d) => d.content.toLowerCase().split("\n"));
    const graph = buildGraph(docs, { graphDepth: "section", rootLabel: "Kubernetes docs" });
    for (const node of graph.nodes) if (node.type === "document" && node.title) titles.set(node.path, node.title);
    const bundle = bundleFromGraph(graph, { meta: buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS) }) as SiteSearchBundleV2;
    const byPath = new Map(docs.map((d) => [d.path, d]));
    ranker = createFileRanker(bundle, {
      documents: docs,
      // Hugo shortcode lines (code_sample file="…") can outrank prose; fetch extra so the UI can skip them.
      passagesPerFile: 6,
      paragraphs: (p) => { const d = byPath.get(p); return d ? documentParagraphs(d) : null; },
    });
    ranker.rank("warm up", 1);
    self.postMessage({ type: "ready", ms: performance.now() - t0 });
    return;
  }
  if (msg.type === "search") {
    const reply: SearchReply = { type: "result", id: msg.id, query: msg.query, kiara: kiara(msg.query), grep: grep(msg.query) };
    self.postMessage(reply);
  }
};
