import type { SearchReply, GrepHit, KiaraHit } from "./worker.ts";

interface Query { id: string; question: string; keywords: string; relevant: Record<string, number> }
interface Corpus { commit: string; files: number; bytes: number; docs: { path: string; content: string }[]; queries: Query[] }
interface BenchRow { system: string; "rel-2 in payload": number; "nDCG@10": number; "MRR@10": number; "p50 ms": number; "p95 ms": number; "payload tok (median)": number }
interface BenchTable { dataset: string; variant: string; rows: BenchRow[] }

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const BASE = import.meta.env.BASE_URL;
const fmt = new Intl.NumberFormat("en-US");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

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
const LABEL: Record<string, string> = { grep: "grep", rg: "rg", bm25: "BM25", kiara: "Kiara" };
const msText = (ms: number) => ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
function bars(rows: { name: string; value: number; text: string }[], max: number) {
  return `<div class="hbars">${rows.map((r) => `
    <div class="hbar ${r.name === "kiara" ? "kiara" : ""}">
      <span class="name">${LABEL[r.name] ?? r.name}</span>
      <span class="track"><span class="fill" style="width:${Math.max(1.5, (r.value / max) * 100)}%"></span></span>
      <span class="val">${r.text}</span>
    </div>`).join("")}</div>`;
}
async function loadBench() {
  let tables: BenchTable[];
  try { tables = await (await fetch(`${BASE}data/bench.json`)).json(); } catch { return; }
  const pick = (dataset: string, variant: string) => tables.find((t) => t.dataset === dataset && t.variant === variant);
  const row = (t: BenchTable | undefined, s: string) => t?.rows.find((r) => r.system === s);
  const sets: [string, string, string, string][] = [
    ["k8s", "natural", "Kubernetes: questions", "“How do I make Kubernetes restart my container…?”"],
    ["k8s", "keyword", "Kubernetes: keywords", "“liveness probe restart”"],
    ["k8s", "typo", "Kubernetes: keywords with typos", "“livenes probe restrat”"],
    ["scifact", "natural", "SciFact (BEIR): scientific claims", "5,183 paper abstracts"],
  ];
  $("#charts").innerHTML = sets.map(([d, v, title, sub]) => {
    const t = pick(d, v);
    if (!t) return "";
    const rows = SYSTEMS.map((s) => row(t, s)).filter(Boolean).map((r) => ({ name: r!.system, value: r!["nDCG@10"], text: (Math.round(r!["nDCG@10"] * 100 + 1e-9) / 100).toFixed(2) }));
    return `<div class="card"><h3>${title}</h3><p class="small">nDCG@10 · ${sub}</p>${bars(rows, 1)}</div>`;
  }).join("");

  const nat = pick("k8s", "natural");
  const tok = SYSTEMS.map((s) => row(nat, s)).filter(Boolean).map((r) => ({ name: r!.system, value: r!["payload tok (median)"], text: `${fmt.format(Math.round(r!["payload tok (median)"] / 100) / 10)}k` }));
  $("#tokens-chart").innerHTML = bars(tok, Math.max(...tok.map((r) => r.value)));
  const lat = SYSTEMS.map((s) => row(nat, s)).filter(Boolean).map((r) => ({ name: r!.system, value: r!["p95 ms"], text: msText(r!["p95 ms"]) }));
  $("#latency-chart").innerHTML = bars(lat, Math.max(...lat.map((r) => r.value)));

  // Hero stats from the same numbers.
  const k = row(nat, "kiara"), rg = row(nat, "rg"), bm = row(nat, "bm25");
  const set = (key: string, text: string) => { const el = document.querySelector(`[data-stat="${key}"]`); if (el) el.textContent = text; };
  if (k && rg) set("tokens", `${Math.round(rg["payload tok (median)"] / k["payload tok (median)"])}×`);
  if (k && rg) {
    set("found", `${Math.round(k["rel-2 in payload"] * 100)}%`);
    set("found-sub", `of questions, vs ${Math.round(rg["rel-2 in payload"] * 100)}% with grep`);
  }
  if (k && bm) set("bm25", `+${Math.round((k["nDCG@10"] / bm["nDCG@10"] - 1) * 100)}%`);
  const p95 = Math.max(...tables.filter((t) => t.dataset === "k8s").map((t) => row(t, "kiara")?.["p95 ms"] ?? 0));
  if (p95) set("ms", `${Math.ceil(p95)} ms`);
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
  { label: "Get a shell inside a running container", id: "k43", field: "question" },
  { label: "Set CPU and memory limits", id: "k02", field: "question" },
  { label: "Run a database that needs stable identity", id: "k12", field: "question" },
  { label: "Block traffic between namespaces", id: "k06", field: "question" },
  { label: "Record who did what on the API server", id: "k36", field: "question" },
  { label: "Keywords: liveness probe restart", id: "k01", field: "keywords" },
  { label: "Typos: “netwrok policy deny trafic”", id: "k06", field: "keywords", text: "netwrok policy deny trafic" },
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
  search(input.value);
});
$("#ask").addEventListener("submit", (e) => { e.preventDefault(); search(input.value); });

function search(text: string) {
  if (!ready || !text.trim()) return;
  for (const c of document.querySelectorAll<HTMLButtonElement>(".chip")) c.setAttribute("aria-pressed", String(c.dataset.q === text));
  const url = new URL(location.href);
  url.searchParams.set("q", text);
  history.replaceState(null, "", url.pathname + url.search + "#try");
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
    statusText.textContent = `✓ Indexed ${fmt.format(corpus!.files)} files in ${(msg.ms / 1000).toFixed(1)} s, on your device. Ask away.`;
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
  !rel || !rel[path] ? "" : rel[path]! >= 2 ? `<span class="rel r2">answer</span>` : `<span class="rel r1">related</span>`;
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
  $("#duel").hidden = false;

  $("#grep-cmd").textContent = terms.length ? `$ rg -i -c ${terms.map((t) => `-e ${t}`).join(" ")} docs/` : "$ rg (no searchable words)";
  $("#grep-hits").innerHTML = r.grep.hits.length
    ? r.grep.hits.map((h: GrepHit, i) => `<li class="${i < 5 ? "payload" : ""}">
        <div class="hit-title">${esc(titleOf(h.path))} ${badge(rel, h.path)}</div>
        <div class="hit-path">${esc(h.path)}</div>
        <div class="hit-meta">${fmt.format(h.lines)} matching line${h.lines === 1 ? "" : "s"}</div></li>`).join("")
    : `<li class="empty">No file contains these words.</li>`;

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
    : `<li class="empty">No results.</li>`;

  const gT = Math.round(r.grep.payloadChars / 4), kT = Math.round(r.kiara.payloadChars / 4);
  const max = Math.max(gT, kT, 1);
  $("#grep-tokens").textContent = `${fmt.format(gT)} tokens`;
  $("#kiara-tokens").textContent = `${fmt.format(kT)} tokens`;
  ($("#grep-bar")).style.width = `${(gT / max) * 100}%`;
  ($("#kiara-bar")).style.width = `${Math.max(0.6, (kT / max) * 100)}%`;
  $("#grep-sub").textContent = `${fmt.format(r.grep.matchedFiles)} files matched; whole files read`;
  $("#kiara-sub").textContent = `${r.kiara.ms < 1 ? r.kiara.ms.toFixed(2) : r.kiara.ms.toFixed(1)} ms in your browser · only matching paragraphs`;

  const v = $("#verdict");
  const parts: string[] = [];
  if (gT > 0 && kT > 0) parts.push(`<span><span class="x">${gT >= kT ? Math.round(gT / kT) : (gT / kT).toFixed(1)}×</span> fewer tokens for the agent</span>`);
  if (rel) {
    const nk = ndcg(r.kiara.hits.map((h) => h.path), rel), ng = ndcg(r.grep.hits.map((h) => h.path), rel);
    const firstK = r.kiara.hits.findIndex((h) => rel[h.path]), firstG = r.grep.hits.findIndex((h) => rel[h.path]);
    parts.push(`<span>Relevance (nDCG@10): <strong class="${nk >= ng ? "win" : ""}">Kiara ${nk.toFixed(2)}</strong> vs <strong>grep ${ng.toFixed(2)}</strong></span>`);
    parts.push(`<span>First relevant file: <strong class="${firstK >= 0 && (firstG < 0 || firstK <= firstG) ? "win" : ""}">Kiara #${firstK >= 0 ? firstK + 1 : "—"}</strong> vs <strong>grep #${firstG >= 0 ? firstG + 1 : "—"}</strong></span>`);
  } else {
    parts.push(`<span>Your own question: there are no relevance labels, so judge the answers yourself.</span>`);
  }
  v.innerHTML = parts.join("");
  v.hidden = false;
}

$("#kiara-hits").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".more-passages");
  if (!btn) return;
  const rest = btn.previousElementSibling as HTMLElement;
  rest.hidden = !rest.hidden;
  btn.setAttribute("aria-expanded", String(!rest.hidden));
  btn.textContent = rest.hidden ? btn.textContent!.replace("−", "+") : btn.textContent!.replace("+", "−");
});

// Start right away: the corpus is ~3 MB compressed and indexing takes a moment.
void loadCorpus();
