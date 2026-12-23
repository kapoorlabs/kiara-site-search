/**
 * The viewer page: one self-contained HTML file (no network, no CDN).
 * `__KIARA_TITLE__` and `__KIARA_DATA__` are filled in by `renderGraphHtml`.
 *
 * The client script is plain ES2017 and deliberately avoids template
 * literals so it can live inside this TypeScript template string.
 */
export const VIEWER_TEMPLATE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="kiara-viz">
<title>__KIARA_TITLE__</title>
<style>
:root {
  color-scheme: light dark;
  --bg: #f8fafc; --fg: #0f172a; --muted: #475569; --panel: #ffffff;
  --border: #cbd5e1; --edge: #94a3b8; --edge-hi: #2563eb; --accent: #2563eb;
  --label-halo: #f8fafc; --chip: #eff6ff; --chip-fg: #1e40af; --shadow: 0 10px 40px rgba(15,23,42,.18);
  --font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f172a; --fg: #f8fafc; --muted: #94a3b8; --panel: #1b2336;
    --border: #334155; --edge: #475569; --edge-hi: #60a5fa; --accent: #60a5fa;
    --label-halo: #0f172a; --chip: #1e293b; --chip-fg: #bfdbfe; --shadow: 0 10px 40px rgba(0,0,0,.5);
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--fg); font-family: var(--font); }
body { display: flex; flex-direction: column; overflow: hidden; }
header.bar {
  display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
  padding: 12px 20px; border-bottom: 1px solid var(--border); background: var(--panel);
}
header.bar h1 { font-size: 16px; font-weight: 600; margin: 0; }
.stats { color: var(--muted); font-size: 14px; }
.spacer { flex: 1; }
.find {
  font: inherit; font-size: 14px; min-width: 220px; padding: 8px 12px;
  border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--fg);
}
.btn {
  font: inherit; font-size: 14px; cursor: pointer; padding: 8px 12px; min-height: 36px;
  border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--fg);
}
.btn:hover { border-color: var(--accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
main { position: relative; flex: 1; min-height: 0; }
svg.graph { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
svg.graph.panning { cursor: grabbing; }
.edge { stroke: var(--edge); stroke-width: 1.5; fill: none; transition: stroke .15s, opacity .15s; }
.edge-label {
  font-size: 11px; fill: var(--muted); paint-order: stroke; stroke: var(--label-halo);
  stroke-width: 6px; stroke-linejoin: round; font-weight: 500; pointer-events: none; transition: opacity .15s;
}
.node { cursor: pointer; transition: opacity .15s; }
.node circle { stroke: var(--panel); stroke-width: 2.5; transition: r .15s; }
.node text {
  font-size: 12px; fill: var(--fg); paint-order: stroke; stroke: var(--label-halo);
  stroke-width: 4px; stroke-linejoin: round; pointer-events: none;
}
.node:hover circle, .node:focus-visible circle { stroke: var(--accent); stroke-width: 3.5; }
.node:focus { outline: none; }
.dim { opacity: .15; }
.edge.hi { stroke: var(--edge-hi); stroke-width: 2.5; }
.edge-label.hidden { opacity: 0; }
.legend {
  position: absolute; left: 16px; bottom: 16px; max-width: 60%; display: flex; flex-wrap: wrap; gap: 6px 14px;
  padding: 10px 14px; background: var(--panel); border: 1px solid var(--border); border-radius: 10px;
  font-size: 12px; color: var(--muted);
}
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.legend i { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
.hint {
  position: absolute; right: 16px; bottom: 16px; font-size: 12px; color: var(--muted);
  background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 8px 12px;
}
.empty { position: absolute; inset: 0; display: grid; place-items: center; color: var(--muted); }

dialog.reader {
  width: min(960px, 100vw - 32px); height: calc(100vh - 48px); max-height: none; padding: 0;
  border: 1px solid var(--border); border-radius: 14px; background: var(--panel); color: var(--fg);
  box-shadow: var(--shadow); overflow: hidden;
}
dialog.reader[open] { display: flex; flex-direction: column; }
dialog.reader::backdrop { background: rgba(15,23,42,.55); }
@media (prefers-reduced-motion: no-preference) {
  dialog.reader[open] { animation: rise .18s ease-out; }
  @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
}
.reader-head { display: flex; align-items: flex-start; gap: 12px; padding: 16px 20px 12px; border-bottom: 1px solid var(--border); }
.reader-title { flex: 1; min-width: 0; }
.reader-title h2 { margin: 0; font-size: 18px; }
.reader-title .path { margin-top: 4px; font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); word-break: break-all; }
.close {
  flex: none; width: 40px; height: 40px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--bg); color: var(--fg); font-size: 22px; line-height: 1; cursor: pointer;
}
.close:hover { border-color: var(--accent); color: var(--accent); }
.links { display: flex; flex-direction: column; gap: 6px; padding: 10px 20px; border-bottom: 1px solid var(--border); font-size: 13px; }
.links:empty { display: none; }
.links .row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.links .row b { color: var(--muted); font-weight: 500; min-width: 92px; }
.chip {
  font: inherit; font-size: 12px; cursor: pointer; border: 1px solid transparent; border-radius: 999px;
  padding: 4px 10px; background: var(--chip); color: var(--chip-fg);
}
.chip:hover { border-color: var(--accent); }
.chip small { opacity: .75; }
iframe.content { flex: 1; width: 100%; border: 0; background: var(--panel); }
</style>
</head>
<body>
<header class="bar">
  <h1 id="title"></h1>
  <span class="stats" id="stats"></span>
  <span class="spacer"></span>
  <input class="find" id="find" type="search" placeholder="Find a file…" aria-label="Find a file">
  <button class="btn" id="fit" type="button">Fit to screen</button>
</header>
<main>
  <svg class="graph" id="graph" role="group" aria-label="Documentation graph: files are nodes, arrows are links">
    <defs>
      <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 z" fill="var(--edge)"></path>
      </marker>
      <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 z" fill="var(--edge-hi)"></path>
      </marker>
    </defs>
    <g id="viewport"><g id="edges"></g><g id="edge-labels" aria-hidden="true"></g><g id="nodes"></g></g>
  </svg>
  <div class="legend" id="legend" aria-label="Folders"></div>
  <div class="hint">Click a file to read it · hover to see its links · drag to move · scroll to zoom</div>
</main>
<dialog class="reader" id="reader" aria-labelledby="reader-title">
  <div class="reader-head">
    <div class="reader-title">
      <h2 id="reader-title"></h2>
      <div class="path" id="reader-path"></div>
    </div>
    <button class="close" id="close" type="button" aria-label="Close and return to the graph (Esc)" title="Close (Esc)">&#x2715;</button>
  </div>
  <div class="links" id="reader-links"></div>
  <iframe class="content" id="content" title="File content" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>
</dialog>
<script id="kiara-data" type="application/json">__KIARA_DATA__</script>
__KIARA_MERMAID__
<script>
(function () {
  "use strict";
  var data = JSON.parse(document.getElementById("kiara-data").textContent);
  var SVG = "http://www.w3.org/2000/svg";
  var PALETTE = ["#2563eb", "#16a34a", "#d97706", "#db2777", "#7c3aed", "#0891b2", "#dc2626", "#65a30d", "#c026d3", "#0d9488"];
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var svg = document.getElementById("graph");
  var viewport = document.getElementById("viewport");
  var edgeLayer = document.getElementById("edges");
  var labelLayer = document.getElementById("edge-labels");
  var nodeLayer = document.getElementById("nodes");
  var dialog = document.getElementById("reader");
  var frame = document.getElementById("content");

  document.title = data.title;
  document.getElementById("title").textContent = data.title;
  document.getElementById("stats").textContent =
    data.nodes.length + (data.nodes.length === 1 ? " file" : " files") + " · " +
    data.edges.length + (data.edges.length === 1 ? " link" : " links");

  // ---- model -------------------------------------------------------------
  var byId = {};
  var groups = [];
  data.nodes.forEach(function (node, i) {
    node.out = []; node.inc = []; node.degree = 0;
    if (groups.indexOf(node.group) === -1) groups.push(node.group);
    var angle = (i / Math.max(1, data.nodes.length)) * Math.PI * 2;
    var radius = 40 + 12 * Math.sqrt(data.nodes.length);
    node.x = Math.cos(angle) * radius; node.y = Math.sin(angle) * radius;
    node.vx = 0; node.vy = 0;
    byId[node.id] = node;
  });
  data.edges.forEach(function (edge) {
    edge.source = byId[edge.from]; edge.target = byId[edge.to];
    edge.source.out.push(edge); edge.target.inc.push(edge);
    edge.source.degree++; edge.target.degree++;
  });
  function colorOf(node) { return PALETTE[groups.indexOf(node.group) % PALETTE.length]; }
  function radiusOf(node) { return 8 + 2.2 * Math.sqrt(node.degree); }
  function shorten(text, max) { return text.length > max ? text.slice(0, max - 1) + "…" : text; }

  var legend = document.getElementById("legend");
  if (groups.length > 1) {
    groups.forEach(function (group) {
      var item = document.createElement("span");
      var dot = document.createElement("i");
      dot.style.background = PALETTE[groups.indexOf(group) % PALETTE.length];
      item.appendChild(dot);
      item.appendChild(document.createTextNode(group ? group + "/" : "(root)"));
      legend.appendChild(item);
    });
  } else {
    legend.remove();
  }

  if (data.nodes.length === 0) {
    var empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No Markdown or HTML files found.";
    svg.parentNode.appendChild(empty);
  }

  // ---- drawing -----------------------------------------------------------
  var justDragged = false;
  var showAllLabels = data.edges.length <= 12;
  data.edges.forEach(function (edge) {
    edge.el = document.createElementNS(SVG, "path");
    edge.el.setAttribute("class", "edge");
    edge.el.setAttribute("marker-end", "url(#arrow)");
    edgeLayer.appendChild(edge.el);
    edge.label = document.createElementNS(SVG, "text");
    edge.label.setAttribute("class", "edge-label" + (showAllLabels ? "" : " hidden"));
    edge.label.setAttribute("text-anchor", "middle");
    edge.label.textContent = shorten(edge.labels.join(" · "), 36);
    var title = document.createElementNS(SVG, "title");
    title.textContent = edge.source.title + " → " + edge.target.title + ": " + edge.labels.join(", ");
    edge.el.appendChild(title);
    labelLayer.appendChild(edge.label);
  });
  data.nodes.forEach(function (node) {
    var g = document.createElementNS(SVG, "g");
    g.setAttribute("class", "node");
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", "Open " + node.title + " (" + node.id + "), " + node.out.length + " links out, " + node.inc.length + " links in");
    var circle = document.createElementNS(SVG, "circle");
    circle.setAttribute("r", radiusOf(node));
    circle.setAttribute("fill", colorOf(node));
    var text = document.createElementNS(SVG, "text");
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("dy", radiusOf(node) + 15);
    text.textContent = shorten(node.title, 30);
    var tip = document.createElementNS(SVG, "title");
    tip.textContent = node.title + "\\n" + node.id;
    g.appendChild(tip); g.appendChild(circle); g.appendChild(text);
    nodeLayer.appendChild(g);
    node.el = g;
    g.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openDoc(node.id, null, g); }
    });
    g.addEventListener("click", function () {
      if (justDragged) { justDragged = false; return; }
      openDoc(node.id, null, g);
    });
    g.addEventListener("mouseenter", function () { focusNeighbourhood(node); });
    g.addEventListener("mouseleave", function () { focusNeighbourhood(null); });
    g.addEventListener("focus", function () { focusNeighbourhood(node); });
    g.addEventListener("blur", function () { focusNeighbourhood(null); });
  });

  function render() {
    data.edges.forEach(function (edge) {
      var s = edge.source, t = edge.target;
      var dx = t.x - s.x, dy = t.y - s.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
      // Bend every edge to its left so A→B and B→A never overlap.
      var nx = -dy / len, ny = dx / len, bend = Math.min(40, len * 0.15);
      var cx = (s.x + t.x) / 2 + nx * bend, cy = (s.y + t.y) / 2 + ny * bend;
      var sdx = cx - s.x, sdy = cy - s.y, sl = Math.sqrt(sdx * sdx + sdy * sdy) || 1;
      var tdx = t.x - cx, tdy = t.y - cy, tl = Math.sqrt(tdx * tdx + tdy * tdy) || 1;
      var rs = radiusOf(s) + 2, rt = radiusOf(t) + 4;
      var x1 = s.x + (sdx / sl) * rs, y1 = s.y + (sdy / sl) * rs;
      var x2 = t.x - (tdx / tl) * rt, y2 = t.y - (tdy / tl) * rt;
      edge.el.setAttribute("d", "M" + x1 + "," + y1 + " Q" + cx + "," + cy + " " + x2 + "," + y2);
      edge.label.setAttribute("x", (x1 + 2 * cx + x2) / 4);
      edge.label.setAttribute("y", (y1 + 2 * cy + y2) / 4 - 4);
    });
    data.nodes.forEach(function (node) {
      node.el.setAttribute("transform", "translate(" + node.x + "," + node.y + ")");
    });
  }

  function focusNeighbourhood(node) {
    var near = {};
    if (node) {
      near[node.id] = true;
      node.out.forEach(function (e) { near[e.to] = true; });
      node.inc.forEach(function (e) { near[e.from] = true; });
    }
    data.nodes.forEach(function (n) {
      n.el.classList.toggle("dim", !!node && !near[n.id] || (!node && searchMiss(n)));
    });
    data.edges.forEach(function (e) {
      var touches = !!node && (e.source === node || e.target === node);
      e.el.classList.toggle("hi", touches);
      e.el.setAttribute("marker-end", touches ? "url(#arrow-hi)" : "url(#arrow)");
      e.el.classList.toggle("dim", !!node && !touches);
      e.label.classList.toggle("hidden", node ? !touches : !showAllLabels);
    });
  }

  // ---- force layout ------------------------------------------------------
  var alpha = 1;
  function tick() {
    var nodes = data.nodes, i, j;
    for (i = 0; i < nodes.length; i++) {
      for (j = i + 1; j < nodes.length; j++) {
        var a = nodes[i], b = nodes[j];
        var dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy || 0.01;
        var force = (9000 / d2) * alpha, d = Math.sqrt(d2);
        var fx = (dx / d) * force, fy = (dy / d) * force;
        a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
      }
    }
    data.edges.forEach(function (edge) {
      var s = edge.source, t = edge.target;
      var dx = t.x - s.x, dy = t.y - s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      var pull = ((d - 200) / d) * 0.04 * alpha;
      s.vx += dx * pull; s.vy += dy * pull; t.vx -= dx * pull; t.vy -= dy * pull;
    });
    nodes.forEach(function (n) {
      n.vx -= n.x * 0.004 * alpha; n.vy -= n.y * 0.004 * alpha;
      if (n.fixed) { n.vx = 0; n.vy = 0; return; }
      n.vx *= 0.6; n.vy *= 0.6;
      n.x += n.vx; n.y += n.vy;
    });
    alpha *= 0.985;
  }
  var running = false;
  function animate() {
    if (alpha < 0.02) { running = false; return; }
    tick(); render();
    requestAnimationFrame(animate);
  }
  function reheat(value) {
    alpha = Math.max(alpha, value);
    if (reduceMotion) { while (alpha > 0.02) tick(); render(); return; }
    if (!running) { running = true; requestAnimationFrame(animate); }
  }

  // ---- pan / zoom / drag -------------------------------------------------
  var view = { x: 0, y: 0, k: 1 };
  function applyView() { viewport.setAttribute("transform", "translate(" + view.x + "," + view.y + ") scale(" + view.k + ")"); }
  function fit() {
    if (!data.nodes.length) return;
    var box = svg.getBoundingClientRect();
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    data.nodes.forEach(function (n) {
      minX = Math.min(minX, n.x - 60); maxX = Math.max(maxX, n.x + 60);
      minY = Math.min(minY, n.y - 40); maxY = Math.max(maxY, n.y + 50);
    });
    var k = Math.min(2, box.width / (maxX - minX), box.height / (maxY - minY));
    view.k = k;
    view.x = box.width / 2 - k * (minX + maxX) / 2;
    view.y = box.height / 2 - k * (minY + maxY) / 2;
    applyView();
  }
  function toGraph(event) {
    var box = svg.getBoundingClientRect();
    return { x: (event.clientX - box.left - view.x) / view.k, y: (event.clientY - box.top - view.y) / view.k };
  }
  svg.addEventListener("wheel", function (event) {
    event.preventDefault();
    var box = svg.getBoundingClientRect();
    var px = event.clientX - box.left, py = event.clientY - box.top;
    var k = Math.min(4, Math.max(0.15, view.k * Math.exp(-event.deltaY * 0.0015)));
    view.x = px - ((px - view.x) / view.k) * k;
    view.y = py - ((py - view.y) / view.k) * k;
    view.k = k;
    applyView();
  }, { passive: false });

  var drag = null;
  svg.addEventListener("pointerdown", function (event) {
    var g = event.target.closest && event.target.closest(".node");
    var node = null;
    if (g) data.nodes.forEach(function (n) { if (n.el === g) node = n; });
    drag = { node: node, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, viewX: view.x, viewY: view.y, moved: false };
  });
  svg.addEventListener("pointermove", function (event) {
    if (!drag) return;
    var dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) {
      drag.moved = true;
      svg.setPointerCapture(drag.pointer);
      if (!drag.node) svg.classList.add("panning");
    }
    if (!drag.moved) return;
    if (drag.node) {
      var p = toGraph(event);
      drag.node.x = p.x; drag.node.y = p.y; drag.node.fixed = true;
      render(); reheat(0.3);
    } else {
      view.x = drag.viewX + dx; view.y = drag.viewY + dy; applyView();
    }
  });
  svg.addEventListener("pointercancel", function () { if (drag && drag.node) drag.node.fixed = false; drag = null; svg.classList.remove("panning"); });
  svg.addEventListener("pointerup", function () {
    if (drag && drag.node) drag.node.fixed = false;
    justDragged = !!(drag && drag.moved && drag.node);
    if (justDragged) setTimeout(function () { justDragged = false; }, 0);
    drag = null;
    svg.classList.remove("panning");
  });
  document.getElementById("fit").addEventListener("click", fit);
  window.addEventListener("resize", fit);

  // ---- find --------------------------------------------------------------
  var query = "";
  function searchMiss(node) {
    return !!query && (node.title + " " + node.id).toLowerCase().indexOf(query) === -1;
  }
  var find = document.getElementById("find");
  find.addEventListener("input", function () { query = find.value.trim().toLowerCase(); focusNeighbourhood(null); });
  find.addEventListener("keydown", function (event) {
    if (event.key !== "Enter") return;
    var hit = data.nodes.filter(function (n) { return !searchMiss(n); })[0];
    if (hit) openDoc(hit.id, null, hit.el);
  });

  // ---- reader overlay ----------------------------------------------------
  var DOC_CSS = [
    ":root{color-scheme:light dark;--fg:#0f172a;--muted:#475569;--border:#e2e8f0;--code:#f1f5f9;--link:#2563eb}",
    "@media (prefers-color-scheme:dark){:root{--fg:#f8fafc;--muted:#94a3b8;--border:#334155;--code:#0f172a;--link:#93c5fd}}",
    "body{margin:0;background:transparent;color:var(--fg);font:16px/1.65 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
    "article{max-width:72ch;margin:0 auto;padding:24px 28px 64px}",
    "h1,h2,h3,h4{line-height:1.25;margin:1.6em 0 .6em}h1{font-size:1.9em;margin-top:.4em}",
    "a{color:var(--link)}a[data-kiara-path]{text-decoration-style:dotted;text-underline-offset:3px}",
    "a[data-kiara-path]::after{content:' ↗';font-size:.8em}",
    "code{font:.9em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);padding:.15em .35em;border-radius:4px}",
    "pre{background:var(--code);padding:14px 16px;border-radius:8px;overflow:auto}pre code{padding:0;background:none}",
    "table{border-collapse:collapse;margin:1em 0}th,td{border:1px solid var(--border);padding:6px 10px;text-align:left}",
    "blockquote{margin:1em 0;padding:.2em 1em;border-left:4px solid var(--border);color:var(--muted)}",
    "img{max-width:100%;height:auto}",
    ".diagram{margin:1.2em 0;text-align:center;overflow:auto}.diagram svg{max-width:100%;height:auto}",
    ".diagram-error{font-size:13px;color:#b91c1c;margin:1em 0 -.6em}",
    "@media (prefers-color-scheme:dark){.diagram-error{color:#fca5a5}}",
    "hr{border:0;border-top:1px solid var(--border)}",
    ".meta{font-size:13px;color:var(--muted);border:1px solid var(--border);border-radius:8px;padding:8px 12px;margin-bottom:8px}",
    ".meta dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:0}.meta dt{font-weight:600}.meta dd{margin:0;word-break:break-word}"
  ].join("");

  function escapeText(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function metaBlock(meta) {
    var keys = Object.keys(meta || {});
    if (!keys.length) return "";
    return "<details class=\\"meta\\"><summary>Properties</summary><dl>" + keys.map(function (k) {
      return "<dt>" + escapeText(k) + "</dt><dd>" + escapeText(meta[k]) + "</dd>";
    }).join("") + "</dl></details>";
  }

  // ---- diagrams: Mermaid runs here (the reader sandbox has no scripts) ------
  var darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  var diagramCache = {};
  var diagramSeq = 0;
  var mermaidTheme = null;
  function diagramsFor(node, done) {
    if (!node.diagrams || !window.mermaid) { done(node.html); return; }
    var theme = darkQuery.matches ? "dark" : "default";
    var key = theme + "\\n" + node.id;
    if (diagramCache[key]) { done(diagramCache[key]); return; }
    if (mermaidTheme !== theme) {
      window.mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: theme });
      mermaidTheme = theme;
    }
    var holder = document.createElement("template");
    holder.innerHTML = node.html;
    var blocks = Array.prototype.slice.call(holder.content.querySelectorAll(".mermaid"));
    var chain = Promise.resolve();
    blocks.forEach(function (block) {
      chain = chain.then(function () {
        var code = block.textContent || "";
        var renderId = "kiara-diagram-" + (++diagramSeq);
        return window.mermaid.render(renderId, code).then(function (result) {
          var figure = document.createElement("div");
          figure.className = "diagram";
          figure.setAttribute("role", "img");
          figure.setAttribute("aria-label", "Diagram");
          figure.innerHTML = result.svg;
          block.replaceWith(figure);
        }, function (error) {
          var stray = document.getElementById("d" + renderId);
          if (stray) stray.remove();
          var note = document.createElement("p");
          note.className = "diagram-error";
          note.textContent = "Diagram could not be rendered: " + String((error && error.message) || error).split("\\n")[0];
          var pre = document.createElement("pre");
          pre.textContent = code;
          block.replaceWith(note, pre);
        });
      });
    });
    chain.then(function () {
      diagramCache[key] = holder.innerHTML;
      done(holder.innerHTML);
    });
  }
  darkQuery.addEventListener("change", function () {
    if (current && current.diagrams && dialog.open) show(current.id, null);
  });

  var opener = null;
  var depth = 0;
  var closing = false;
  var current = null;
  var loadSeq = 0;

  function chip(edge, other) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "chip";
    button.appendChild(document.createTextNode(other.title + " "));
    var via = document.createElement("small");
    via.textContent = "“" + shorten(edge.labels.join(", "), 40) + "”";
    button.appendChild(via);
    button.title = other.id;
    button.addEventListener("click", function () { openDoc(other.id); });
    return button;
  }
  function linkRow(label, edges, pick) {
    if (!edges.length) return null;
    var row = document.createElement("div");
    row.className = "row";
    var b = document.createElement("b");
    b.textContent = label;
    row.appendChild(b);
    edges.forEach(function (edge) { row.appendChild(chip(edge, pick(edge))); });
    return row;
  }

  function show(id, anchor) {
    var node = byId[id];
    if (!node) return;
    current = node;
    document.getElementById("reader-title").textContent = node.title;
    document.getElementById("reader-path").textContent = node.id;
    var links = document.getElementById("reader-links");
    links.textContent = "";
    var out = linkRow("Links to", node.out, function (e) { return e.target; });
    var inc = linkRow("Linked from", node.inc, function (e) { return e.source; });
    if (out) links.appendChild(out);
    if (inc) links.appendChild(inc);
    var head = "<meta charset=\\"utf-8\\">" + (node.base ? "<base href=\\"" + escapeText(node.base) + "\\">" : "") +
      "<style>" + DOC_CSS + "</style>";
    var load = ++loadSeq;
    diagramsFor(node, function (html) {
      if (load !== loadSeq) return;
      frame.onload = function () { wireFrame(anchor); };
      frame.srcdoc = "<!doctype html><html><head>" + head + "</head><body><article>" +
        metaBlock(node.meta) + html + "</article></body></html>";
    });
    if (!dialog.open) dialog.showModal();
    focusNeighbourhood(null);
  }

  function wireFrame(anchor) {
    var doc = frame.contentDocument;
    if (!doc) return;
    if (anchor) scrollToAnchor(doc, anchor);
    doc.addEventListener("click", function (event) {
      var a = event.target.closest && event.target.closest("a");
      if (!a) return;
      var href = a.getAttribute("href") || "";
      var target = a.getAttribute("data-kiara-path");
      event.preventDefault();
      if (target) { openDoc(target, a.getAttribute("data-kiara-anchor")); return; }
      if (href.charAt(0) === "#") { scrollToAnchor(doc, decodeURIComponent(href.slice(1))); return; }
      if (a.href && a.href.indexOf("about:") !== 0) window.open(a.href, "_blank", "noopener");
    });
    doc.addEventListener("keydown", function (event) { if (event.key === "Escape") closeReader(); });
  }
  function scrollToAnchor(doc, anchor) {
    var el = doc.getElementById(anchor) || doc.getElementsByName(anchor)[0];
    if (el) el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }

  function openDoc(id, anchor, from) {
    if (!byId[id]) return;
    if (!dialog.open) opener = from || (byId[id] && byId[id].el) || null;
    depth++;
    history.pushState({ kiaraDoc: id, kiaraAnchor: anchor || null, depth: depth }, "", "#doc=" + encodeURIComponent(id));
    show(id, anchor);
  }
  function hide() {
    if (dialog.open) dialog.close();
    current = null;
  }
  function closeReader() {
    if (depth > 0) { closing = true; history.go(-depth); return; }
    history.replaceState(null, "", location.pathname + location.search);
    hide();
  }
  dialog.addEventListener("close", function () {
    if (opener && opener.focus) opener.focus();
    if (current) closeReader();
  });
  dialog.addEventListener("cancel", function (event) { event.preventDefault(); closeReader(); });
  dialog.addEventListener("click", function (event) { if (event.target === dialog) closeReader(); });
  document.getElementById("close").addEventListener("click", closeReader);
  window.addEventListener("popstate", function (event) {
    var state = event.state;
    if (closing) {
      closing = false; depth = 0;
      if (state && state.kiaraDoc) history.replaceState(null, "", location.pathname + location.search);
      hide();
      return;
    }
    if (state && state.kiaraDoc && byId[state.kiaraDoc]) {
      depth = state.depth || 0;
      show(state.kiaraDoc, state.kiaraAnchor);
    } else {
      depth = 0;
      hide();
    }
  });

  // ---- start -------------------------------------------------------------
  render();
  if (reduceMotion) { reheat(1); fit(); }
  else {
    for (var warm = 0; warm < 120; warm++) tick();
    render(); fit(); reheat(alpha);
    setTimeout(fit, 900);
  }
  var deep = /^#doc=(.+)$/.exec(location.hash);
  if (deep) {
    var id = decodeURIComponent(deep[1]);
    if (byId[id]) { history.replaceState({ kiaraDoc: id, depth: 0 }, "", location.hash); opener = byId[id].el; show(id); }
  }
})();
</script>
</body>
</html>
`;
