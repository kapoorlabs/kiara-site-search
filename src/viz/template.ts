/**
 * The viewer page shell. Placeholders are filled by `renderVizPage`:
 * title, inlined fonts/CSS, the graph data (JSON) and the bundled client
 * (built from `src/viz/client/` by `scripts/build-viewer.mjs`).
 */
export const VIEWER_TEMPLATE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="kiara-viz">
<title>__KIARA_TITLE__</title>
<script>(function(){try{var t=localStorage.getItem("kiara-viz-theme")}catch(e){}var q=/[?&]theme=(light|dark)\\b/.exec(location.search);if(q)t=q[1];if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t})()</script>
<style id="kiara-fonts">__KIARA_FONTS__</style>
<style>__KIARA_CSS__</style>
<script type="text/plain" id="kiara-reader-css">__KIARA_READER_CSS__</script>
</head>
<body>
<div id="app">
  <header class="topbar">
    <button class="icon-btn" id="toggle-sidebar" type="button" aria-controls="sidebar" aria-expanded="true" aria-label="Toggle sidebar" title="Toggle sidebar (Ctrl+\\)">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/></svg>
    </button>
    <div class="brand">__KIARA_TITLE__</div>
    <div class="searchbox" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <label class="sr-only" for="q">Search the docs</label>
      <input id="q" type="search" placeholder="Search docs…" autocomplete="off" spellcheck="false" aria-controls="panel-search">
      <kbd aria-hidden="true">/</kbd>
      <button class="icon-btn" id="clear-search" type="button" aria-label="Clear search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <span id="stats" aria-live="polite"></span>
    <button class="text-btn" id="fit" type="button" title="Show the whole graph">Graph</button>
    <button class="icon-btn" id="theme-toggle" type="button" aria-pressed="false" aria-label="Toggle theme">
      <svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
      <svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
    </button>
  </header>

  <aside id="sidebar" aria-label="Navigation">
    <div class="tabs" role="tablist" aria-label="Sidebar">
      <button role="tab" type="button" id="tab-search" data-tab="search" aria-controls="panel-search" aria-selected="false">Search</button>
      <button role="tab" type="button" id="tab-files" data-tab="files" aria-controls="panel-files" aria-selected="true">Files</button>
      <button role="tab" type="button" id="tab-links" data-tab="links" aria-controls="panel-links" aria-selected="false">Links</button>
    </div>
    <div class="panel" id="panel-search" role="tabpanel" aria-labelledby="tab-search" hidden></div>
    <nav class="panel" id="panel-files" role="tabpanel" aria-labelledby="tab-files"></nav>
    <div class="panel" id="panel-links" role="tabpanel" aria-labelledby="tab-links" hidden></div>
    <div id="resizer" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" tabindex="0"></div>
  </aside>

  <main>
    <section id="graph-view" aria-label="Docs graph">
      <svg id="graph" role="group" aria-label="Files and the links between them">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1.5 9 5 0 8.5z"/></marker>
          <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1.5 9 5 0 8.5z"/></marker>
        </defs>
        <g id="viewport"><g id="edges"></g><g id="edge-labels"></g><g id="nodes"></g></g>
      </svg>
      <div id="graph-empty" hidden><div><strong>No matching files</strong>Try fewer or different words.</div></div>
      <div class="focus-chip" id="focus-chip" hidden>
        <span aria-live="polite">Around <strong id="focus-title"></strong></span>
        <span class="hops" role="group" aria-label="How far to look">
          <button type="button" data-hops="1" aria-pressed="true">1 link</button>
          <button type="button" data-hops="2" aria-pressed="false">2 links</button>
        </span>
        <button type="button" class="focus-exit" id="focus-exit" aria-label="Show the whole map" title="Show the whole map">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <button type="button" class="legend-toggle" id="legend-toggle" aria-expanded="false" aria-controls="legend" hidden>Filters</button>
      <ul class="legend" id="legend" aria-label="Folders"></ul>
      <div class="spacing" id="spacing-control">
        <span class="spacing-end" aria-hidden="true">Spread</span>
        <input id="spacing" type="range" min="0.5" max="3" step="0.1" value="1" aria-label="Space between files" aria-orientation="vertical" title="Space between files">
        <span class="spacing-end" aria-hidden="true">Dense</span>
      </div>
      <p class="hint">Scroll to zoom · drag a file to move it · click to read · shift-click to focus</p>
    </section>
    <section id="reader" aria-label="Reader" hidden>
      <div class="reader-bar">
        <nav id="reader-path" aria-label="File path"></nav>
        <button class="text-btn" id="focus-here" type="button" title="Show this file and its links on the map">Map around this file</button>
        <button class="icon-btn" id="close" type="button" aria-label="Close and return to the graph (Esc)" title="Back to graph (Esc)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <iframe id="frame" sandbox="allow-same-origin" title="Document"></iframe>
    </section>
  </main>
</div>
<script id="kiara-data" type="application/json">__KIARA_DATA__</script>
__KIARA_MERMAID__
__KIARA_APP__
</body>
</html>
`;
