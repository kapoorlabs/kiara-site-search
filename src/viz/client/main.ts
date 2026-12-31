import { createGraph } from "./graph.js";
import { DEMO_MAP_PREFIX, parseDemoMap, type DemoMapSnapshot } from "./demo-map.js";
import { buildModel, daysBefore, filterFacets, visibleIds } from "./model.js";
import { createReader } from "./reader.js";
import { createSearch, queryTerms, type SearchOutcome } from "./search.js";
import { createSidebar } from "./sidebar.js";
import { currentTheme, setTheme } from "./theme.js";
import type { ClientData } from "./types.js";

interface HistoryState {
  readonly kiaraDoc: string;
  readonly kiaraAnchor: string | null;
  readonly depth: number;
}

const SIDEBAR_KEY = "kiara-viz-sidebar";
const SPACING_KEY = "kiara-viz-spacing";

function start(): void {
  const snapshotId = new URLSearchParams(location.search).get("results");
  let snapshot: DemoMapSnapshot | null = null;
  if (snapshotId !== null) {
    try {
      if (!/^[\da-f-]{36}$/i.test(snapshotId)) throw new Error("Invalid search map identifier.");
      const saved = sessionStorage.getItem(DEMO_MAP_PREFIX + snapshotId);
      if (!saved) throw new Error("Search map not found.");
      snapshot = parseDemoMap(saved);
    } catch (error) {
      console.error("Could not load the search map:", error);
      const message = document.createElement("p");
      message.textContent = "This search map is unavailable or expired. Return to the demo and open the viewer again.";
      const link = document.createElement("a");
      link.href = "../";
      link.textContent = "Return to the demo";
      document.body.replaceChildren(message, link);
      return;
    }
  }
  const data: ClientData = snapshot ? {
    title: "Kubernetes search results",
    nodes: snapshot.nodes.map((node) => ({
      id: node.id, title: node.title, group: node.group, format: "markdown", meta: {},
      html: node.html,
      base: `https://kubernetes.io/docs/${node.id.replace(/\.md$/, "").replace(/(^|\/)_index$/, "")}/`,
    })),
    edges: snapshot.edges.map((edge) => ({ ...edge, labels: ["links to"] })),
    search: snapshot.search,
  } : JSON.parse(document.getElementById("kiara-data")!.textContent!) as ClientData;
  const model = buildModel(data);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const app = document.getElementById("app")!;
  const input = document.querySelector<HTMLInputElement>("#q")!;
  if (snapshot) {
    document.title = data.title;
    document.querySelector(".brand")!.textContent = data.title;
  }
  const stats = document.getElementById("stats")!;
  const graphView = document.getElementById("graph-view")!;
  const readerView = document.getElementById("reader")!;
  const emptyState = document.getElementById("graph-empty")!;

  // ---- sidebar open/closed + width ------------------------------------------
  const sidebarToggle = document.getElementById("toggle-sidebar")!;
  function setSidebar(open: boolean): void {
    app.classList.toggle("sidebar-closed", !open);
    sidebarToggle.setAttribute("aria-expanded", String(open));
    try {
      localStorage.setItem(SIDEBAR_KEY, open ? "open" : "closed");
    } catch {
      // ignore
    }
  }
  let storedSidebar: string | null = null;
  try {
    storedSidebar = localStorage.getItem(SIDEBAR_KEY);
  } catch {
    // ignore
  }
  setSidebar(storedSidebar ? storedSidebar === "open" : window.innerWidth > 760);
  sidebarToggle.addEventListener("click", () => setSidebar(app.classList.contains("sidebar-closed")));

  const resizer = document.getElementById("resizer")!;
  resizer.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    app.classList.add("resizing");
    const move = (e: PointerEvent) => {
      const width = Math.max(220, Math.min(560, e.clientX));
      app.style.setProperty("--sidebar-w", `${width}px`);
    };
    const up = () => {
      app.classList.remove("resizing");
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
  });
  resizer.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const now = parseInt(getComputedStyle(app).getPropertyValue("--sidebar-w"), 10) || 300;
    app.style.setProperty("--sidebar-w", `${Math.max(220, Math.min(560, now + (event.key === "ArrowLeft" ? -20 : 20)))}px`);
  });

  // ---- state ----------------------------------------------------------------
  let outcome: SearchOutcome | null = null;
  let opener: Element | null = null;
  let depth = 0;
  let closing = false;

  const spacingInput = document.querySelector<HTMLInputElement>("#spacing")!;
  let storedSpacing = NaN;
  try {
    storedSpacing = Number.parseFloat(localStorage.getItem(SPACING_KEY) ?? "");
  } catch {
    // ignore
  }
  if (storedSpacing >= 0.5 && storedSpacing <= 3) spacingInput.value = String(storedSpacing);

  const graph = createGraph(document.querySelector<SVGSVGElement>("#graph")!, model, {
    reduceMotion,
    spacing: Number(spacingInput.value),
    onOpen: (id, from) => openDoc(id, undefined, from),
    onFocus: (id) => setFocus(id),
  });

  let spacingTimer = 0;
  spacingInput.addEventListener("input", () => {
    window.clearTimeout(spacingTimer);
    spacingTimer = window.setTimeout(() => graph.setSpacing(Number(spacingInput.value)), 60);
    try {
      localStorage.setItem(SPACING_KEY, spacingInput.value);
    } catch {
      // ignore
    }
  });

  const sidebar = createSidebar(document.getElementById("sidebar")!, model, {
    onOpen: (id, anchor) => openDoc(id, anchor, document.activeElement),
    onTab: () => undefined,
  });

  const reader = createReader(readerView, model, {
    reduceMotion,
    fontsCss: document.getElementById("kiara-fonts")?.textContent ?? "",
    readerCss: document.getElementById("kiara-reader-css")?.textContent ?? "",
    onNavigate: (id, anchor) => openDoc(id, anchor),
    onClose: () => closeReader(),
    onLoaded: (doc, outline) => {
      sidebar.setCurrent(doc, outline);
      if (sidebar.tab() === "files" && !outcome) sidebar.showTab("links");
    },
  });

  function updateStats(): void {
    const shown = graph.visibleCount();
    stats.textContent =
      shown === model.nodes.length
        ? `${model.nodes.length} files · ${model.edges.length} links`
        : `${shown} of ${model.nodes.length} files`;
  }

  // ---- filters (compose with search) ------------------------------------------
  const hiddenGroups = new Set<string>();
  let linkedOnly = false;
  let searchMatches: Set<string> | null = null;
  let focus: { id: string; hops: number } | null = null;
  let minLinks = 0;
  let field: { name: string; values: Set<string> } | null = null;
  let changedSince: string | null = null;
  let brokenOnly = false;
  function applyFilters(): void {
    const visible = visibleIds(model, {
      search: searchMatches,
      hiddenGroups,
      linkedOnly,
      focus,
      minLinks,
      field,
      changedSince,
      brokenOnly,
    });
    graph.setFilter(visible, visible ? searchMatches : null);
    sidebar.setVisible(visible);
    updateStats();
  }

  // ---- search ---------------------------------------------------------------
  const runSearch = createSearch(model, data.search);
  let searchSeq = 0;
  let searchTimer = 0;
  async function search(query: string): Promise<void> {
    const seq = ++searchSeq;
    if (!query.trim()) {
      outcome = null;
      sidebar.showResults(null);
      searchMatches = null;
      emptyState.hidden = true;
      app.classList.remove("searching");
      applyFilters();
      return;
    }
    sidebar.showResults(null, true);
    const result = await runSearch(query);
    if (seq !== searchSeq) return;
    outcome = result;
    app.classList.add("searching");
    sidebar.showTab("search");
    sidebar.showResults(result);
    const matches = new Set(result.hits.map((hit) => hit.id));
    searchMatches = matches;
    applyFilters();
    emptyState.hidden = matches.size > 0;
  }
  input.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void search(input.value), 120);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      sidebar.moveActive(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      window.clearTimeout(searchTimer);
      void search(input.value).then(() => sidebar.openActive());
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (input.value) {
        input.value = "";
        void search("");
      } else {
        input.blur();
      }
    }
  });
  document.getElementById("clear-search")!.addEventListener("click", () => {
    input.value = "";
    void search("");
    input.focus();
  });

  // ---- reader routing (deep links + back button) ----------------------------
  let currentId: string | null = null;
  function show(id: string, anchor?: string): void {
    if (!model.byId.has(id)) return;
    const wasHidden = readerView.hidden;
    readerView.hidden = false;
    graphView.hidden = true;
    app.classList.add("reading");
    graph.pause();
    graph.setCurrent(id);
    currentId = id;
    reader.show(id, anchor, outcome?.terms ?? []);
    if (wasHidden) reader.focus();
  }
  function hide(): void {
    if (readerView.hidden) return;
    readerView.hidden = true;
    graphView.hidden = false;
    app.classList.remove("reading");
    sidebar.setCurrent(null, []);
    if (sidebar.tab() === "links") sidebar.showTab(outcome ? "search" : "files");
    graph.resume();
    graph.fit(false);
    if (opener instanceof HTMLElement || opener instanceof SVGElement) opener.focus({ preventScroll: true });
    opener = null;
  }
  function openDoc(id: string, anchor?: string, from?: Element | null): void {
    if (!model.byId.has(id)) return;
    if (readerView.hidden) opener = from ?? document.querySelector(`#nodes [data-id="${CSS.escape(id)}"]`);
    depth++;
    const state: HistoryState = { kiaraDoc: id, kiaraAnchor: anchor ?? null, depth };
    history.pushState(state, "", `#doc=${encodeURIComponent(id)}${anchor ? `&at=${encodeURIComponent(anchor)}` : ""}`);
    show(id, anchor);
  }
  function closeReader(): void {
    if (depth > 0) {
      closing = true;
      history.go(-depth);
      return;
    }
    history.replaceState(null, "", location.pathname + location.search);
    hide();
  }
  window.addEventListener("popstate", (event) => {
    const state = event.state as HistoryState | null;
    if (closing) {
      closing = false;
      depth = 0;
      if (state?.kiaraDoc) history.replaceState(null, "", location.pathname + location.search);
      hide();
      return;
    }
    if (state?.kiaraDoc && model.byId.has(state.kiaraDoc)) {
      depth = state.depth;
      show(state.kiaraDoc, state.kiaraAnchor ?? undefined);
    } else {
      depth = 0;
      hide();
    }
  });

  // ---- toolbar + keyboard ---------------------------------------------------
  document.getElementById("fit")!.addEventListener("click", () => {
    if (!readerView.hidden) closeReader();
    else graph.fit(true);
  });
  const themeButton = document.getElementById("theme-toggle")!;
  function syncThemeButton(): void {
    const dark = currentTheme() === "dark";
    themeButton.setAttribute("aria-pressed", String(dark));
    themeButton.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    themeButton.title = dark ? "Light theme" : "Dark theme";
  }
  themeButton.addEventListener("click", () => {
    setTheme(currentTheme() === "dark" ? "light" : "dark");
    syncThemeButton();
    reader.refresh();
  });
  syncThemeButton();

  document.addEventListener("keydown", (event) => {
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
    if (event.key === "/" && !typing) {
      event.preventDefault();
      input.focus();
      input.select();
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      input.focus();
      input.select();
    } else if (event.key === "Escape" && !typing && readerView.hidden && focus) {
      event.preventDefault();
      setFocus(null);
    } else if (event.key === "Escape" && !typing && !readerView.hidden) {
      event.preventDefault();
      closeReader();
    } else if (event.key === "\\" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      setSidebar(app.classList.contains("sidebar-closed"));
    }
  });

  // ---- focus (a file and its neighbourhood) ---------------------------------
  const focusChip = document.getElementById("focus-chip")!;
  const focusTitle = document.getElementById("focus-title")!;
  const hopButtons = [...focusChip.querySelectorAll<HTMLButtonElement>("[data-hops]")];
  function syncFocus(): void {
    focusChip.hidden = focus === null;
    app.classList.toggle("focused", focus !== null);
    if (!focus) return;
    focusTitle.textContent = model.byId.get(focus.id)?.title ?? focus.id;
    for (const button of hopButtons) button.setAttribute("aria-pressed", String(Number(button.dataset.hops) === focus.hops));
  }
  function setFocus(id: string | null, hops = focus?.hops ?? 1): void {
    focus = id && model.byId.has(id) ? { id, hops } : null;
    syncFocus();
    applyFilters();
  }
  for (const button of hopButtons) {
    button.addEventListener("click", () => {
      if (focus) setFocus(focus.id, Number(button.dataset.hops));
    });
  }
  document.getElementById("focus-exit")!.addEventListener("click", () => setFocus(null));
  document.getElementById("focus-here")!.addEventListener("click", () => {
    const id = currentId;
    if (!id) return;
    closeReader();
    setFocus(id);
  });

  // ---- legend ---------------------------------------------------------------
  const legend = document.getElementById("legend")!;
  const unlinked = model.nodes.filter((n) => n.out.length + n.inc.length === 0).length;
  const showAll = document.createElement("button");
  showAll.type = "button";
  showAll.className = "legend-reset";
  showAll.textContent = "Show all";
  showAll.hidden = true;
  const syncReset = () => {
    showAll.hidden = hiddenGroups.size === 0;
  };
  if (model.groups.length >= 2) {
    model.groups.forEach((group, index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "legend-item";
      button.setAttribute("aria-pressed", "true");
      button.title = "Show or hide this folder";
      const swatch = document.createElement("span");
      swatch.className = "swatch";
      swatch.style.setProperty("--node", `var(--g${index % 8})`);
      button.append(swatch, group || "(root)");
      button.addEventListener("click", () => {
        if (hiddenGroups.has(group)) hiddenGroups.delete(group);
        else hiddenGroups.add(group);
        button.setAttribute("aria-pressed", String(!hiddenGroups.has(group)));
        syncReset();
        applyFilters();
      });
      item.append(button);
      legend.append(item);
    });
    const resetItem = document.createElement("li");
    showAll.addEventListener("click", () => {
      hiddenGroups.clear();
      legend.querySelectorAll(".legend-item").forEach((b) => b.setAttribute("aria-pressed", "true"));
      syncReset();
      applyFilters();
    });
    resetItem.append(showAll);
    legend.append(resetItem);
  }
  if (unlinked > 0) {
    const item = document.createElement("li");
    item.className = "legend-option";
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.id = "linked-only";
    box.addEventListener("change", () => {
      linkedOnly = box.checked;
      applyFilters();
    });
    label.append(box, `Linked only (hide ${unlinked} unlinked)`);
    item.append(label);
    legend.append(item);
  }
  // ---- more filters (only what the data supports) ---------------------------
  const facets = filterFacets(model);
  const more = document.createElement("details");
  more.className = "more-filters";
  const moreSummary = document.createElement("summary");
  const moreBody = document.createElement("div");
  moreBody.className = "more-body";
  more.append(moreSummary, moreBody);
  const resets: (() => void)[] = [];
  const activeCount = () =>
    Number(minLinks > 0) + Number(field !== null) + Number(changedSince !== null) + Number(brokenOnly);
  const syncMore = () => {
    const n = activeCount();
    moreSummary.textContent = n > 0 ? `More filters · ${n}` : "More filters";
    clearMore.hidden = n === 0;
  };
  const row = (labelText: string, control: HTMLElement, extra?: HTMLElement): void => {
    const label = document.createElement("label");
    label.className = "more-row";
    const span = document.createElement("span");
    span.textContent = labelText;
    label.append(span, control);
    if (extra) label.append(extra);
    moreBody.append(label);
  };

  if (facets.maxLinks >= 2) {
    const range = document.createElement("input");
    range.type = "range";
    range.id = "min-links";
    range.min = "0";
    range.max = String(Math.min(facets.maxLinks, 20));
    range.step = "1";
    range.value = "0";
    const out = document.createElement("output");
    out.htmlFor.add("min-links");
    out.textContent = "any";
    range.addEventListener("input", () => {
      minLinks = Number(range.value);
      out.textContent = minLinks === 0 ? "any" : `${minLinks}+`;
      syncMore();
      applyFilters();
    });
    resets.push(() => {
      range.value = "0";
      out.textContent = "any";
      minLinks = 0;
    });
    row("Links", range, out);
  }

  if (facets.fields.length > 0) {
    const select = document.createElement("select");
    select.id = "field-filter";
    select.append(new Option("Any", ""));
    for (const facet of facets.fields.slice(0, 4)) {
      const group = document.createElement("optgroup");
      group.label = facet.name.replace(/_/g, " ");
      for (const [value, count] of facet.values) {
        group.append(new Option(`${value} (${count})`, `${facet.name}\u0000${value}`));
      }
      select.append(group);
    }
    select.addEventListener("change", () => {
      const [name, value] = select.value.split("\u0000");
      field = select.value ? { name, values: new Set([value]) } : null;
      syncMore();
      applyFilters();
    });
    resets.push(() => {
      select.value = "";
      field = null;
    });
    row("Front matter", select);
  }

  if (facets.newest) {
    const select = document.createElement("select");
    select.id = "changed-within";
    select.append(new Option("Any time", ""));
    for (const days of [7, 30, 90, 365]) select.append(new Option(days === 365 ? "Last year" : `Last ${days} days`, String(days)));
    const today = new Date().toISOString().slice(0, 10);
    select.addEventListener("change", () => {
      changedSince = select.value ? daysBefore(today, Number(select.value)) : null;
      syncMore();
      applyFilters();
    });
    resets.push(() => {
      select.value = "";
      changedSince = null;
    });
    row("Changed", select);
  }

  if (facets.brokenFiles > 0) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.id = "broken-only";
    box.addEventListener("change", () => {
      brokenOnly = box.checked;
      syncMore();
      applyFilters();
    });
    resets.push(() => {
      box.checked = false;
      brokenOnly = false;
    });
    row(`Broken links (${facets.brokenFiles} file${facets.brokenFiles === 1 ? "" : "s"})`, box);
  }

  const clearMore = document.createElement("button");
  clearMore.type = "button";
  clearMore.className = "legend-reset";
  clearMore.textContent = "Clear filters";
  clearMore.addEventListener("click", () => {
    resets.forEach((reset) => reset());
    syncMore();
    applyFilters();
  });
  moreBody.append(clearMore);
  syncMore();
  if (resets.length > 0) {
    const item = document.createElement("li");
    item.className = "legend-more";
    item.append(more);
    legend.append(item);
  }
  legend.hidden = legend.children.length === 0;
  const legendToggle = document.getElementById("legend-toggle")!;
  legendToggle.hidden = legend.hidden;
  legendToggle.addEventListener("click", () => {
    const open = !legend.classList.contains("open");
    legend.classList.toggle("open", open);
    legendToggle.setAttribute("aria-expanded", String(open));
  });

  updateStats();
  if (snapshot) {
    input.value = snapshot.query;
    outcome = {
      query: snapshot.query,
      hits: snapshot.matches.map((id) => ({
        id, title: model.byId.get(id)!.title, section: "", snippet: id,
      })),
      terms: queryTerms(snapshot.query, {}),
      corrected: {},
    };
    searchMatches = new Set(snapshot.matches);
    app.classList.add("searching");
    sidebar.showTab("search");
    sidebar.showResults(outcome);
    graph.setFilter(null, searchMatches);
  }
  const deep = /^#doc=([^&]+)(?:&at=(.+))?$/.exec(location.hash);
  if (deep) {
    const id = decodeURIComponent(deep[1]!);
    const anchor = deep[2] ? decodeURIComponent(deep[2]) : undefined;
    if (model.byId.has(id)) {
      history.replaceState({ kiaraDoc: id, kiaraAnchor: anchor ?? null, depth: 0 } satisfies HistoryState, "", location.hash);
      opener = document.querySelector(`#nodes [data-id="${CSS.escape(id)}"]`);
      show(id, anchor);
    }
  }
  document.documentElement.classList.add("ready");
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
