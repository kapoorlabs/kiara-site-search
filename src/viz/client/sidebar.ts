import { shorten, type DocNode, type Model } from "./model.js";
import type { Hit, SearchOutcome } from "./search.js";

export type Tab = "search" | "files" | "links";

export interface SidebarOptions {
  readonly onOpen: (id: string, anchor?: string) => void;
  readonly onTab: (tab: Tab) => void;
}

export interface Sidebar {
  showTab(tab: Tab): void;
  readonly tab: () => Tab;
  showResults(outcome: SearchOutcome | null, pending?: boolean): void;
  /** Mark the open file in the tree and fill the Links tab for it. */
  setCurrent(doc: DocNode | null, outline: readonly OutlineItem[]): void;
  /** Keyboard: move the active search result. */
  moveActive(delta: number): void;
  openActive(): boolean;
  /** Files the map currently shows (null = all); results for other files are dimmed. */
  setVisible(visible: ReadonlySet<string> | null): void;
}

export interface OutlineItem {
  readonly level: number;
  readonly text: string;
  readonly id: string;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") element.className = value;
    else element.setAttribute(key, value);
  }
  element.append(...children);
  return element;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Text with query terms wrapped in <mark> (built with DOM nodes, never innerHTML). */
export function highlighted(text: string, terms: readonly string[]): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const usable = terms.filter((term) => term.length >= 2);
  if (!usable.length) {
    fragment.append(text);
    return fragment;
  }
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${usable.map(escapeRegExp).join("|")})[\\p{L}\\p{N}]*`, "giu");
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    fragment.append(text.slice(last, index), h("mark", {}, match[0]));
    last = index + match[0].length;
  }
  fragment.append(text.slice(last));
  return fragment;
}

export function createSidebar(root: HTMLElement, model: Model, options: SidebarOptions): Sidebar {
  const tabs = root.querySelectorAll<HTMLButtonElement>("[role=tab]");
  const panels = {
    search: root.querySelector<HTMLElement>("#panel-search")!,
    files: root.querySelector<HTMLElement>("#panel-files")!,
    links: root.querySelector<HTMLElement>("#panel-links")!,
  };
  let activeTab: Tab = "files";
  let activeResult = -1;
  let resultButtons: HTMLButtonElement[] = [];
  let visibleIds: ReadonlySet<string> | null = null;
  function paintVisible(): void {
    for (const button of resultButtons) {
      const hidden = visibleIds !== null && !visibleIds.has(button.dataset.id ?? "");
      button.classList.toggle("filtered-out", hidden);
      button.title = hidden ? "Hidden on the map by your filters" : "";
    }
    const note = panels.search.querySelector(".summary .hidden-note");
    const count = resultButtons.filter((button) => button.classList.contains("filtered-out")).length;
    if (note) note.textContent = count ? ` · ${count} hidden by filters` : "";
  }

  function showTab(tab: Tab): void {
    activeTab = tab;
    for (const button of tabs) {
      const selected = button.dataset.tab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== tab;
  }
  tabs.forEach((button, index) => {
    button.addEventListener("click", () => {
      showTab(button.dataset.tab as Tab);
      options.onTab(button.dataset.tab as Tab);
    });
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      next.click();
    });
  });

  // ---- Files: folder tree ---------------------------------------------------
  const fileButtons = new Map<string, HTMLButtonElement>();
  const fileDetails = new Map<string, HTMLDetailsElement[]>();
  interface Folder {
    readonly folders: Map<string, Folder>;
    readonly files: DocNode[];
  }
  const tree: Folder = { folders: new Map(), files: [] };
  for (const node of model.nodes) {
    const parts = node.id.split("/");
    let cursor = tree;
    for (const part of parts.slice(0, -1)) {
      let next = cursor.folders.get(part);
      if (!next) {
        next = { folders: new Map(), files: [] };
        cursor.folders.set(part, next);
      }
      cursor = next;
    }
    cursor.files.push(node);
  }
  function renderFolder(folder: Folder, parents: HTMLDetailsElement[]): HTMLElement {
    const list = h("ul", { class: "tree", role: "group" });
    for (const [name, child] of [...folder.folders].sort(([a], [b]) => a.localeCompare(b))) {
      const details = h("details", { open: "" });
      const count = h("span", { class: "count" }, String(countFiles(child)));
      details.append(
        h("summary", {}, h("span", { class: "folder-name" }, name), count),
        renderFolder(child, [...parents, details]),
      );
      list.append(h("li", {}, details));
    }
    for (const node of [...folder.files].sort((a, b) => a.title.localeCompare(b.title))) {
      const swatch = h("span", { class: "swatch", "aria-hidden": "true" });
      swatch.style.setProperty("--node", `var(--g${node.groupIndex % 8})`);
      const button = h(
        "button",
        { class: "file", type: "button", title: node.id },
        swatch,
        h("span", { class: "file-title" }, node.title),
      );
      button.addEventListener("click", () => options.onOpen(node.id));
      fileButtons.set(node.id, button);
      fileDetails.set(node.id, parents);
      list.append(h("li", {}, button));
    }
    return list;
  }
  function countFiles(folder: Folder): number {
    let total = folder.files.length;
    for (const child of folder.folders.values()) total += countFiles(child);
    return total;
  }
  panels.files.append(renderFolder(tree, []));

  // ---- Search results -------------------------------------------------------
  function showResults(outcome: SearchOutcome | null, pending = false): void {
    const panel = panels.search;
    panel.setAttribute("aria-busy", String(pending));
    if (pending) return;
    panel.replaceChildren();
    resultButtons = [];
    activeResult = -1;
    if (!outcome || !outcome.query) {
      panel.append(
        h(
          "p",
          { class: "empty" },
          "Type in the search box (press ",
          h("kbd", {}, "/"),
          ") to find files by their content. Typos are fine.",
        ),
      );
      return;
    }
    const fixes = Object.entries(outcome.corrected);
    panel.append(
      h(
        "p",
        { class: "summary", role: "status" },
        outcome.hits.length
          ? `${outcome.hits.length} file${outcome.hits.length === 1 ? "" : "s"} match`
          : "No matches",
        fixes.length ? ` · searched for ${fixes.map(([, to]) => `“${to}”`).join(", ")}` : "",
        h("span", { class: "hidden-note" }),
      ),
    );
    const list = h("ol", { class: "results" });
    outcome.hits.forEach((hit: Hit, index) => {
      const node = model.byId.get(hit.id)!;
      const swatch = h("span", { class: "swatch", "aria-hidden": "true" });
      swatch.style.setProperty("--node", `var(--g${node.groupIndex % 8})`);
      const button = h(
        "button",
        { class: "result", type: "button", "data-index": String(index), "data-id": hit.id },
        h("span", { class: "result-title" }, swatch, highlighted(hit.title, outcome.terms)),
        ...(hit.section ? [h("span", { class: "result-section" }, shorten(hit.section, 80))] : []),
        h("span", { class: "result-snippet" }, highlighted(hit.snippet, outcome.terms)),
        h("span", { class: "result-path" }, hit.id),
      );
      button.addEventListener("click", () => options.onOpen(hit.id, hit.anchor));
      resultButtons.push(button);
      list.append(h("li", {}, button));
    });
    panel.append(list);
    paintVisible();
  }

  function moveActive(delta: number): void {
    if (!resultButtons.length) return;
    resultButtons[activeResult]?.classList.remove("active");
    activeResult = (activeResult + delta + resultButtons.length) % resultButtons.length;
    const button = resultButtons[activeResult];
    button.classList.add("active");
    button.scrollIntoView({ block: "nearest" });
  }
  function openActive(): boolean {
    const button = resultButtons[Math.max(0, activeResult)];
    if (!button) return false;
    button.click();
    return true;
  }

  // ---- Links: outline + connections for the open file ------------------------
  function linkList(title: string, edges: readonly { id: string; labels: readonly string[] }[]): HTMLElement {
    const section = h("section", { class: "link-group" });
    section.append(h("h3", {}, title, h("span", { class: "count" }, String(edges.length))));
    if (!edges.length) {
      section.append(h("p", { class: "empty" }, "None"));
      return section;
    }
    const list = h("ul", { class: "links" });
    for (const edge of edges) {
      const node = model.byId.get(edge.id)!;
      const swatch = h("span", { class: "swatch", "aria-hidden": "true" });
      swatch.style.setProperty("--node", `var(--g${node.groupIndex % 8})`);
      const labels = edge.labels.filter((label) => label !== "links to");
      const button = h(
        "button",
        { class: "link", type: "button", title: node.id },
        h("span", { class: "link-title" }, swatch, node.title),
        ...(labels.length ? [h("span", { class: "link-label" }, shorten(labels.join(" · "), 70))] : []),
      );
      button.addEventListener("click", () => options.onOpen(node.id));
      list.append(h("li", {}, button));
    }
    section.append(list);
    return section;
  }

  function setCurrent(doc: DocNode | null, outline: readonly OutlineItem[]): void {
    for (const [id, button] of fileButtons) {
      const current = doc?.id === id;
      button.classList.toggle("current", current);
      if (current) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    if (doc) {
      for (const details of fileDetails.get(doc.id) ?? []) details.open = true;
      fileButtons.get(doc.id)?.scrollIntoView({ block: "nearest" });
    }
    const panel = panels.links;
    panel.replaceChildren();
    if (!doc) {
      panel.append(h("p", { class: "empty" }, "Open a file to see its outline and the files it links to and from."));
      return;
    }
    panel.append(h("p", { class: "links-for" }, doc.title));
    if (outline.length) {
      const section = h("section", { class: "link-group" });
      section.append(h("h3", {}, "Outline"));
      const list = h("ul", { class: "outline" });
      const top = Math.min(...outline.map((item) => item.level));
      for (const item of outline) {
        const button = h("button", { class: "outline-item", type: "button" }, item.text);
        button.style.setProperty("--depth", String(item.level - top));
        button.addEventListener("click", () => options.onOpen(doc.id, item.id));
        list.append(h("li", {}, button));
      }
      section.append(list);
      panel.append(section);
    }
    panel.append(
      linkList("Links to", doc.out.map((edge) => ({ id: edge.to, labels: edge.labels }))),
      linkList("Linked from", doc.inc.map((edge) => ({ id: edge.from, labels: edge.labels }))),
    );
  }

  showTab("files");
  showResults(null);
  setCurrent(null, []);
  function setVisible(visible: ReadonlySet<string> | null): void {
    visibleIds = visible;
    paintVisible();
  }
  return { showTab, tab: () => activeTab, showResults, setCurrent, moveActive, openActive, setVisible };
}
