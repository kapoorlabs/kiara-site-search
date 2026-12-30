import type { SearchReply, GrepHit, KiaraHit, ResultMap } from "./worker.ts";
import { createGraph, type GraphView } from "../src/viz/client/graph.js";
import { buildModel } from "../src/viz/client/model.js";
import { DEMO_MAP_PREFIX, type DemoMapSnapshot } from "../src/viz/client/demo-map.js";
import { marked } from "marked";
import { startAnalytics } from "./analytics.js";

interface Query { id: string; question: string; keywords: string; relevant: Record<string, number> }
interface Corpus { commit: string; files: number; bytes: number; docs: { path: string; content: string }[]; queries: Query[] }
interface BenchRow { system: string; "rel-2 in payload": number; "nDCG@10": number; "MRR@10": number; "p50 ms": number; "p95 ms": number; "payload tok (median)": number }
interface BenchTable { dataset: string; variant: string; rows: BenchRow[] }

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const BASE = import.meta.env.BASE_URL;
const fmt = new Intl.NumberFormat("en-US");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const track = startAnalytics(import.meta.env.VITE_GOATCOUNTER_CODE);
$("#analytics-note").hidden = !track;
document.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-track]");
  if (el) track?.(el.dataset.track!);
});

/* ---------- copy buttons + tabs ---------- */
document.addEventListener("click", async (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button.copy");
  if (!btn) return;
  const text = document.getElementById(btn.dataset.copy!)?.textContent ?? "";
  try { await navigator.clipboard.writeText(text); } catch { return; }
  const label = btn.textContent;
  btn.textContent = "Copied";
  btn.classList.add("done");
  setTimeout(() => { btn.textContent = label; btn.classList.remove("done"); }, 1400);
});

const tabs = [...document.querySelectorAll<HTMLButtonElement>('.tabs [role="tab"]')];
function selectTab(tab: HTMLButtonElement) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute("aria-controls")!)!.hidden = !on;
  }
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => selectTab(t));
  t.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    const next = tabs[(i + d + tabs.length) % tabs.length]!;
    selectTab(next);
    next.focus();
  });
});

/* ---------- benchmarks ---------- */
const SYSTEMS = ["grep", "rg", "bm25", "kiara"] as const;
const LABEL: Record<string, string> = { grep: "grep", rg: "ripgrep", bm25: "BM25", kiara: "Kiara" };
const msText = (ms: number) => ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
const tokText = (t: number) => t >= 1000 ? `${(t / 1000).toFixed(t >= 10000 ? 0 : 1)}k` : String(Math.round(t));
async function loadBench() {
  let tables: BenchTable[];
  try { tables = await (await fetch(`${BASE}data/bench.json`)).json(); } catch { return; }
  const pick = (dataset: string, variant: string) => tables.find((t) => t.dataset === dataset && t.variant === variant);
  const row = (t: BenchTable | undefined, s: string) => t?.rows.find((r) => r.system === s);
  const nat = pick("k8s", "natural");
  if (!nat) return;
  $("#bench-table tbody").innerHTML = SYSTEMS.map((s) => row(nat, s)).filter(Boolean).map((r) => {
    const k = r!.system === "kiara";
    const best = (key: keyof BenchRow, low: boolean) => {
      const vals = nat.rows.map((x) => x[key] as number);
      return (r![key] as number) === (low ? Math.min(...vals) : Math.max(...vals));
    };
    const cell = (t: string, b: boolean) => `<td>${k && b ? `<span class="best">${t}</span>` : t}</td>`;
    return `<tr class="${k ? "kiara" : ""}"><th scope="row">${LABEL[r!.system] ?? r!.system}</th>
      ${cell(`${Math.round(r!["rel-2 in payload"] * 100)}%`, best("rel-2 in payload", false))}
      ${cell(tokText(r!["payload tok (median)"]), best("payload tok (median)", true))}
      ${cell(r!["nDCG@10"].toFixed(2), best("nDCG@10", false))}
      ${cell(msText(r!["p95 ms"]), best("p95 ms", true))}</tr>`;
  }).join("");
  const nd = (d: string, v: string, s: string) => row(pick(d, v), s)?.["nDCG@10"];
  const pair = (d: string, v: string) => { const k = nd(d, v, "kiara"), g = nd(d, v, "rg"); return k != null && g != null ? `${k.toFixed(2)} vs ${g.toFixed(2)}` : ""; };
  const extra = [
    pair("k8s", "keyword") && `bare keywords ${pair("k8s", "keyword")}`,
    pair("k8s", "typo") && `keywords with typos ${pair("k8s", "typo")}`,
  ].filter(Boolean);
  const sf = nd("scifact", "natural", "kiara");
  if (sf != null) $("#board-kiara").textContent = sf.toFixed(2);
  const sfLex = nd("scifact", "natural", "kiara-lexical");
  if (sfLex != null) $("#board-lex").textContent = sfLex.toFixed(2);
  if (extra.length) $("#bench-note").insertAdjacentHTML("afterbegin", `Relevance for Kiara vs ripgrep elsewhere: ${extra.join(" · ")}. `);
}
void loadBench();

/* ---------- live demo ---------- */
const status = $("#status"), statusText = $("#status-text");
const input = $<HTMLInputElement>("#q");
const submit = $<HTMLButtonElement>("#ask button");
let corpus: Corpus | null = null;
let queries: Query[] = [];
let seq = 0;
let ready = false;
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

// Chips use benchmark questions, so the verdict can show labelled relevance. Picked to be typical:
// lexical Kiara averages 0.68 nDCG@10 on all 50 questions vs 0.19 for grep.
const CHIPS: { label: string; id: string; field: "question" | "keywords"; text?: string }[] = [
  { label: "Shell into a running container", id: "k43", field: "question" },
  { label: "CPU and memory limits", id: "k02", field: "question" },
  { label: "Block traffic between namespaces", id: "k06", field: "question" },
  { label: "liveness probe restart", id: "k01", field: "keywords" },
  { label: "With typos: netwrok policy deny trafic", id: "k06", field: "keywords", text: "netwrok policy deny trafic" },
];

function labelsFor(text: string): Record<string, number> | null {
  const t = text.trim().toLowerCase();
  for (const q of queries) if (q.question.toLowerCase() === t || q.keywords.toLowerCase() === t) return q.relevant;
  for (const c of CHIPS) if (c.text === t) return queries.find((q) => q.id === c.id)?.relevant ?? null;
  return null;
}

function renderChips() {
  for (const c of CHIPS) c.text ??= queries.find((q) => q.id === c.id)?.[c.field];
  $("#chips").innerHTML = CHIPS.filter((c) => c.text).map((c) =>
    `<button type="button" class="chip" data-q="${esc(c.text!)}" ${ready ? "" : "disabled"}>${esc(c.label)}</button>`).join("");
}
$("#chips").addEventListener("click", (e) => {
  const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
  if (!chip) return;
  input.value = chip.dataset.q!;
  track?.("search-example");
  search(input.value);
});
$("#ask").addEventListener("submit", (e) => {
  e.preventDefault();
  if (ready && input.value.trim()) track?.("search-own");
  search(input.value);
});

function search(text: string) {
  if (!ready || !text.trim()) return;
  $<HTMLButtonElement>("#map-fullscreen").disabled = true;
  for (const c of document.querySelectorAll<HTMLButtonElement>(".chip")) c.setAttribute("aria-pressed", String(c.dataset.q === text));
  const url = new URL(location.href);
  url.searchParams.set("q", text);
  history.replaceState(null, "", url.pathname + url.search);
  worker.postMessage({ type: "search", id: ++seq, query: text });
}

async function loadCorpus() {
  try {
    const res = await fetch(`${BASE}data/k8s.json`);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get("content-length")) || 0;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      statusText.textContent = `Downloading the Kubernetes docs… ${(got / 1e6).toFixed(1)} MB${total && total > got ? ` of ${(total / 1e6).toFixed(1)} MB` : ""}`;
    }
    const buf = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    corpus = JSON.parse(new TextDecoder().decode(buf)) as Corpus;
  } catch (err) {
    statusText.textContent = `Could not load the demo corpus (${(err as Error).message}).`;
    return;
  }
  queries = corpus.queries.map((q, i) => ({ ...q, id: q.id ?? `k${String(i + 1).padStart(2, "0")}` }));
  document.querySelectorAll('[data-corpus="files"]').forEach((el) => (el.textContent = fmt.format(corpus!.files)));
  document.querySelectorAll('[data-corpus="mb"]').forEach((el) => (el.textContent = String(Math.round(corpus!.bytes / 1e6))));
  renderChips();
  statusText.textContent = `Indexing ${fmt.format(corpus.files)} files in your browser…`;
  worker.postMessage({ type: "load", docs: corpus.docs });
}

worker.onmessage = (e: MessageEvent) => {
  const msg = e.data as { type: "ready"; ms: number } | SearchReply;
  if (msg.type === "ready") {
    ready = true;
    status.classList.add("ready");
    statusText.textContent = `Indexed ${fmt.format(corpus!.files)} files in ${(msg.ms / 1000).toFixed(1)} s, on your device. Ask away.`;
    input.disabled = false;
    submit.disabled = false;
    document.querySelectorAll<HTMLButtonElement>(".chip").forEach((c) => (c.disabled = false));
    const q = new URLSearchParams(location.search).get("q");
    const first = q ?? CHIPS[0]!.text!;
    if (first) { input.value = first; search(first); }
    return;
  }
  if (msg.id === seq) render(msg);
};

/* ---------- rendering ---------- */
function ndcg(ranked: string[], rel: Record<string, number>) {
  let dcg = 0, idcg = 0;
  ranked.slice(0, 10).forEach((p, i) => { const g = rel[p] ?? 0; if (g > 0) dcg += (2 ** g - 1) / Math.log2(i + 2); });
  Object.values(rel).sort((a, b) => b - a).slice(0, 10).forEach((g, i) => (idcg += (2 ** g - 1) / Math.log2(i + 2)));
  return idcg ? dcg / idcg : 0;
}
const badge = (rel: Record<string, number> | null, path: string) =>
  !rel || !rel[path] ? "" : rel[path]! >= 2 ? `<span class="stamp">answer</span>` : `<span class="stamp related">related</span>`;
const titleOf = (path: string) => {
  const doc = corpus?.docs.find((d) => d.path === path);
  const m = doc && /^title:\s*["']?(.+?)["']?\s*$/m.exec(doc.content.slice(0, 600));
  return m?.[1] ?? path.split("/").pop()!.replace(/\.md$/, "").replace(/[-_]/g, " ");
};

const sameStem = (a: string, b: string) => {
  const x = a.toLowerCase(), y = b.toLowerCase();
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  return i >= Math.min(x.length, y.length) - 1 && i >= 4;
};

// Docs carry Hugo shortcodes and inline HTML; show the readable text.
const readable = (t: string) => t
  .replace(/\{\{<\s*glossary_?tooltip[^>]*?text="([^"]*)"[^>]*>\}\}/g, "$1")
  .replace(/\{\{[<%][^}]*[>%]\}\}/g, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/\s{2,}/g, " ")
  .trim();

function highlight(text: string, terms: string[]) {
  let html = esc(text);
  const stems = terms.filter((t) => t.length >= 3).map((t) => (t.length > 5 ? t.slice(0, t.length - 2) : t));
  if (!stems.length) return html;
  const re = new RegExp(`\\b(${stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\w*`, "gi");
  return html.replace(re, (m) => `<mark>${m}</mark>`);
}

function render(r: SearchReply) {
  const rel = labelsFor(r.query);
  const terms = r.grep.terms;
  $("#stage").hidden = false;
  renderMap(r);

  $("#grep-cmd").textContent = terms.length ? `$ rg -i -c ${terms.map((t) => `-e ${t}`).join(" ")} docs/` : "$ rg (no searchable words)";
  $("#grep-hits").innerHTML = r.grep.hits.length
    ? r.grep.hits.map((h: GrepHit, i) => `<li class="${i < 5 ? "payload" : ""}">
        <div class="hit-title">${esc(titleOf(h.path))} ${badge(rel, h.path)}</div>
        <div class="hit-path">${esc(h.path)}</div>
        <div class="hit-meta">${fmt.format(h.lines)} matching line${h.lines === 1 ? "" : "s"}</div></li>`).join("")
    : `<li class="empty-hit">No file contains these words.</li>`;

  const corrected = Object.entries(r.kiara.corrected).filter(([a, b]) => !sameStem(a, b) && b.length >= a.length - 1);
  $("#kiara-cmd").textContent = `search({ query: "${r.query}" })${corrected.length ? `\n→ typos fixed: ${corrected.map(([a, b]) => `${a} → ${b}`).join(", ")}` : ""}`;
  const kTerms = [...terms, ...corrected.map(([, b]) => b.toLowerCase())];
  $("#kiara-hits").innerHTML = r.kiara.hits.length
    ? r.kiara.hits.map((h: KiaraHit, i) => {
        const [first, ...rest] = h.passages.map((x) => ({ ...x, text: readable(x.text) })).filter((x) => x.text).slice(0, 3);
        const p = (x: { text: string; line: number | null }) => `<p class="passage"><span class="clamp">${x.line ? `<span class="ln">L${x.line}</span>` : ""}${highlight(x.text, kTerms)}</span></p>`;
        return `<li class="${i < 5 ? "payload" : ""}">
          <div class="hit-title">${esc(h.title ?? titleOf(h.path))} ${badge(rel, h.path)}</div>
          <div class="hit-path">${esc(h.path)}</div>
          ${i < 5 && first ? p(first) : ""}
          ${i < 5 && rest.length ? `<div class="rest" hidden>${rest.map(p).join("")}</div><button type="button" class="more-passages" aria-expanded="false">+ ${rest.length} more matching paragraph${rest.length > 1 ? "s" : ""}</button>` : ""}
        </li>`;
      }).join("")
    : `<li class="empty-hit">No results.</li>`;

  const gT = Math.round(r.grep.payloadChars / 4), kT = Math.round(r.kiara.payloadChars / 4);
  pile("grep", gT);
  pile("kiara", kT);
  const gHits = r.grep.hits.length;
  $("#grep-found").innerHTML = rel ? place(r.grep.hits.map((h) => h.path), rel) : `${fmt.format(r.grep.matchedFiles)} files matched`;
  $("#kiara-found").innerHTML = rel ? place(r.kiara.hits.map((h) => h.path), rel) : `found in ${r.kiara.ms < 1 ? r.kiara.ms.toFixed(2) : r.kiara.ms.toFixed(1)} ms`;

  const ratio = gT > 0 && kT > 0 ? gT / kT : 0;
  const less = ratio >= 2 ? `<span class="big">${Math.round(ratio)}×</span> less to read` : ratio > 0 ? `about the same amount to read` : "";
  let tail = "";
  if (rel) {
    const k = r.kiara.hits.findIndex((h) => (rel[h.path] ?? 0) >= 2), g = r.grep.hits.findIndex((h) => (rel[h.path] ?? 0) >= 2);
    tail = k === 0 ? `and the answer is Kiara’s <strong>first result</strong>` : k > 0 && k < 5 ? `and the answer is in what Kiara hands over (<strong>#${k + 1}</strong>)` : k > 0 ? `but Kiara ranks the answer <strong>#${k + 1}</strong>` : `but neither finds the labelled answer page`;
    if (k >= 0) tail += g < 0 || g >= 10 ? `. grep doesn’t have it in its top 10.` : g >= 5 ? `. grep ranks it #${g + 1}, past what an agent reads.` : `. grep has it at #${g + 1}.`;
    else tail += ".";
  } else tail = gHits ? `. Your own question has no answer key, so judge the results yourself.` : "";
  $("#verdict").innerHTML = less ? `${less}${tail.startsWith(".") ? "" : ", "}${tail}` : tail.replace(/^\. /, "");
}

function place(paths: string[], rel: Record<string, number>) {
  const i = paths.findIndex((p) => (rel[p] ?? 0) >= 2);
  return i < 0 ? `answer page: <b>not in its top 10</b>` : `answer page: <b>#${i + 1}</b>`;
}

function pile(side: "grep" | "kiara", tokens: number) {
  const pages = tokens / 500;
  const el = $(`#${side}-pile`);
  el.style.setProperty("--h", `${tokens ? Math.min(el.parentElement!.clientHeight - 14, Math.max(12, pages * 0.6)) : 0}px`);
  el.classList.toggle("empty", pages < 30);
  el.style.animation = "none";
  void el.offsetHeight;
  el.style.animation = "";
  const pg = pages < 1 ? "under a page" : `≈ ${fmt.format(Math.round(pages))} page${Math.round(pages) === 1 ? "" : "s"}`;
  $(`#${side}-read`).innerHTML = `<strong>${fmt.format(tokens)}</strong> tokens · ${pg}`;
}

$("#kiara-hits").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".more-passages");
  if (!btn) return;
  const rest = btn.previousElementSibling as HTMLElement;
  rest.hidden = !rest.hidden;
  btn.setAttribute("aria-expanded", String(!rest.hidden));
  btn.textContent = rest.hidden ? btn.textContent!.replace("−", "+") : btn.textContent!.replace("+", "−");
});

/* ---------- results map ---------- */
const SVG_MAP = `<svg class="rmap" role="group" aria-label="Kiara's results and the pages they link to">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1.5 9 5 0 8.5z"/></marker>
    <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1.5 9 5 0 8.5z"/></marker>
  </defs>
  <g id="viewport"><g id="edges"></g><g id="edge-labels"></g><g id="nodes"></g></g>
</svg>`;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const groupColour = new Map<string, number>();
let mapView: GraphView | null = null;
let currentMap: SearchReply | null = null;

$<HTMLButtonElement>("#map-fullscreen").addEventListener("click", () => {
  if (!currentMap || !corpus) return;
  const message = $("#map-fullscreen-status");
  message.textContent = "";
  const contents = new Map(corpus.docs.map((doc) => [doc.path, doc.content]));
  const nodes: DemoMapSnapshot["nodes"] = [];
  for (const node of currentMap.map.nodes) {
    const content = contents.get(node.id);
    if (content === undefined) {
      message.textContent = "Could not open the viewer: a mapped document is missing.";
      return;
    }
    nodes.push({
      ...node,
      html: marked.parse(content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ""), { async: false }),
    });
  }
  const snapshot: DemoMapSnapshot = {
    version: 1,
    createdAt: Date.now(),
    query: currentMap.query,
    matches: currentMap.kiara.hits.map((hit) => hit.path),
    search: currentMap.map.search,
    nodes,
    edges: currentMap.map.edges,
  };
  let key = "";
  let stored = false;
  try {
    const id = crypto.randomUUID();
    key = DEMO_MAP_PREFIX + id;
    sessionStorage.setItem(key, JSON.stringify(snapshot));
    stored = true;
    const url = new URL(`${BASE}viz/k8s-concepts.html`, location.href);
    url.searchParams.set("theme", "light");
    url.searchParams.set("results", id);
    // The new tab receives a copy of sessionStorage at creation; then sever its opener.
    const viewer = window.open(url.href, "_blank");
    if (!viewer) throw new Error("The browser blocked the viewer window.");
    viewer.opener = null;
  } catch (error) {
    console.error("Could not open the search map:", error);
    message.textContent = "Could not open the viewer. Check browser storage and pop-up permissions, then try again.";
  } finally {
    if (stored) {
      try { sessionStorage.removeItem(key); } catch (error) { console.warn("Could not clear the temporary search map:", error); }
    }
  }
});

const k8sUrl = (path: string) =>
  `https://kubernetes.io/docs/${path.replace(/\.md$/, "").replace(/(^|\/)_index$/, "")}/`.replace(/\/+$/, "/");

function renderMap(r: SearchReply) {
  mapView?.pause();
  currentMap = r;
  $<HTMLButtonElement>("#map-fullscreen").disabled = r.kiara.hits.length === 0;
  $("#map-fullscreen-status").textContent = "";
  const frame = $("#map-frame");
  frame.querySelector("svg")?.remove();
  const ranked = new Map(r.kiara.hits.map((h, i) => [h.path, i + 1]));
  $("#map-empty").hidden = ranked.size > 0;
  $("#map-key").hidden = ranked.size === 0;
  if (!ranked.size) {
    mapView = null;
    $("#map-empty").textContent = "No results to map.";
    $("#map-caption").textContent = "";
    return;
  }
  const map: ResultMap = r.map;
  const model = buildModel({
    title: "",
    nodes: map.nodes.map((n) => ({
      ...n,
      title: ranked.has(n.id) ? `${ranked.get(n.id)}. ${n.title}` : n.title,
      format: "markdown" as const,
      meta: {},
      html: "",
    })),
    edges: map.edges.map((e) => ({ ...e, labels: ["links to"] })),
  });
  frame.insertAdjacentHTML("afterbegin", SVG_MAP);
  const svg = frame.querySelector<SVGSVGElement>("svg")!;
  mapView = createGraph(svg, model, {
    reduceMotion,
    onOpen: (id) => window.open(k8sUrl(id), "_blank", "noopener"),
  });
  mapView.setFilter(null, new Set(ranked.keys()));
  // Stable folder colours across searches.
  const first = r.kiara.hits[0]!.path;
  for (const g of svg.querySelectorAll<SVGGElement>("g.node")) {
    g.classList.toggle("top", g.dataset.id === first);
    const group = model.byId.get(g.dataset.id!)!.group;
    if (!groupColour.has(group)) groupColour.set(group, groupColour.size % 8);
    g.style.setProperty("--node", `var(--g${groupColour.get(group)})`);
  }
  const groups = [...new Set(map.nodes.map((n) => n.group))];
  $("#map-key").innerHTML = groups
    .map((g) => `<span><i style="background:var(--g${groupColour.get(g)})"></i>${esc(g || "top level")}</span>`)
    .join("");
  const linked = map.nodes.length - ranked.size;
  $("#map-caption").textContent =
    `“${r.query}”: ${ranked.size} result${ranked.size === 1 ? "" : "s"}, ${linked} linked page${linked === 1 ? "" : "s"}, ${map.edges.length} link${map.edges.length === 1 ? "" : "s"}.`;
}

// Start right away: the corpus is ~3 MB compressed and indexing takes a moment.
void loadCorpus();
