import { createSiteSearch, makeSnippet } from "./searcher.js";
import type { ScoredSearchRow, ScoredSearchRowV2, SiteSearch, SiteSearchBundle, SiteSearchResult } from "./types.js";

export const KIARA_SEARCH_TAG = "kiara-search";

const STYLE = `
:host {
  display: block;
  font-family: inherit;
  font-size: 16px;
  color: inherit;
}
.kss-box {
  position: relative;
}
.kss-input {
  box-sizing: border-box;
  width: 100%;
  padding: 10px 14px;
  font: inherit;
  color: inherit;
  background: var(--kss-input-bg, #fff);
  border: 1px solid var(--kss-border, #d0d7de);
  border-radius: var(--kss-radius, 8px);
  outline: none;
}
.kss-input:focus {
  border-color: var(--kss-focus, #0969da);
  box-shadow: 0 0 0 3px var(--kss-focus-ring, rgba(9, 105, 218, 0.15));
}
.kss-results {
  position: absolute;
  z-index: 10;
  left: 0;
  right: 0;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  background: var(--kss-bg, #fff);
  border: 1px solid var(--kss-border, #d0d7de);
  border-radius: var(--kss-radius, 8px);
  box-shadow: 0 8px 24px rgba(140, 149, 159, 0.2);
  max-height: 60vh;
  overflow-y: auto;
}
.kss-results:empty {
  display: none;
}
.kss-results li {
  padding: 8px 12px;
  cursor: pointer;
  border-top: 1px solid var(--kss-border, #d0d7de);
}
.kss-results li:first-child {
  border-top: 0;
}
.kss-results li.active,
.kss-results li:hover {
  background: var(--kss-hover, #f6f8fa);
}
.kss-title {
  display: block;
  font-weight: 600;
}
.kss-section,
.kss-breadcrumb {
  display: block;
  color: var(--kss-muted, #57606a);
  font-size: 0.85em;
}
.kss-snippet {
  display: block;
  color: var(--kss-muted, #57606a);
  font-size: 0.9em;
}
.kss-status {
  display: block;
  padding: 6px 2px;
  color: var(--kss-muted, #57606a);
  font-size: 0.85em;
}
mark {
  background: var(--kss-mark-bg, #fff8c5);
  color: inherit;
  padding: 0;
}
`;

/** v2 layered rows carry a display breadcrumb; v1 rows carry a section label. */
function isLayeredRow(row: ScoredSearchRow): row is ScoredSearchRowV2 {
  return "breadcrumb" in row;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightSnippet(text: string, query: string): string {
  const escaped = escapeHtml(makeSnippet(text, query, 90));
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 1);
  if (tokens.length === 0) return escaped;
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  return escaped.replace(pattern, "<mark>$1</mark>");
}

// Allow importing this module in non-browser environments (SSR, Node) without
// crashing; registration below is guarded separately.
const HTMLElementBase: typeof HTMLElement =
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

export class KiaraSearchElement extends HTMLElementBase {
  static get observedAttributes(): readonly string[] {
    return ["src", "placeholder", "limit"];
  }

  #searcher: SiteSearch | null = null;
  #result: SiteSearchResult | null = null;
  #activeIndex = -1;
  #debounce: ReturnType<typeof setTimeout> | undefined;
  readonly #shadow: ShadowRoot;
  readonly #input: HTMLInputElement;
  readonly #status: HTMLSpanElement;
  readonly #list: HTMLUListElement;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: "open" });
    this.#shadow.innerHTML = `
      <style>${STYLE}</style>
      <span class="kss-status" part="status"></span>
      <div class="kss-box">
        <input class="kss-input" type="search" autocomplete="off" spellcheck="false"
          role="combobox" aria-expanded="false" aria-controls="kss-list" />
        <ul class="kss-results" id="kss-list" role="listbox"></ul>
      </div>
    `;
    this.#input = this.#shadow.querySelector(".kss-input") as HTMLInputElement;
    this.#status = this.#shadow.querySelector(".kss-status") as HTMLSpanElement;
    this.#list = this.#shadow.querySelector(".kss-list, .kss-results") as HTMLUListElement;
    this.#input.addEventListener("input", this.#onInput);
    this.#input.addEventListener("keydown", this.#onKeyDown);
    this.#list.addEventListener("mousedown", this.#onClick);
  }

  connectedCallback(): void {
    const src = this.getAttribute("src");
    if (src) void this.#loadBundle(src);
    const placeholder = this.getAttribute("placeholder");
    if (placeholder) this.#input.placeholder = placeholder;
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || newValue === null) return;
    if (name === "src") void this.#loadBundle(newValue);
    if (name === "placeholder") this.#input.placeholder = newValue;
  }

  #loadBundle = async (url: string): Promise<void> => {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bundle = (await response.json()) as SiteSearchBundle;
      this.#searcher = createSiteSearch(bundle);
      this.#setStatus("");
    } catch (error) {
      this.#setStatus(`Failed to load search index: ${String(error)}`);
    }
  };

  #onInput = (): void => {
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => void this.#runSearch(), 120);
  };

  #onKeyDown = (event: KeyboardEvent): void => {
    const count = this.#result?.results.length ?? 0;
    if (event.key === "ArrowDown" && count > 0) {
      event.preventDefault();
      this.#activeIndex = (this.#activeIndex + 1) % count;
      this.#paintActive();
    } else if (event.key === "ArrowUp" && count > 0) {
      event.preventDefault();
      this.#activeIndex = (this.#activeIndex - 1 + count) % count;
      this.#paintActive();
    } else if (event.key === "Enter") {
      const index = this.#activeIndex >= 0 ? this.#activeIndex : 0;
      const row = this.#result?.results[index];
      if (row) this.#navigate(row.url, row.title);
    } else if (event.key === "Escape") {
      this.#input.value = "";
      this.#render(null);
    }
  };

  #onClick = (event: MouseEvent): void => {
    const target = (event.target as Element | null)?.closest("li");
    if (!target) return;
    const index = Number(target.getAttribute("data-index"));
    const row = this.#result?.results[index];
    if (row) this.#navigate(row.url, row.title);
  };

  #navigate = (url: string, title: string): void => {
    this.dispatchEvent(new CustomEvent("kiara-select", { detail: { url, title }, bubbles: true }));
    if (typeof window !== "undefined") window.location.href = url;
  };

  #runSearch = async (): Promise<void> => {
    if (!this.#searcher) return;
    const query = this.#input.value;
    if (query.trim() === "") {
      this.#render(null);
      return;
    }
    const limit = Number(this.getAttribute("limit") ?? "0") || undefined;
    const result = await this.#searcher.search(query, { limit });
    this.#result = result;
    this.#activeIndex = -1;
    this.#render(result);
  };

  #render = (result: SiteSearchResult | null): void => {
    this.#result = result;
    if (!result || result.results.length === 0) {
      this.#list.innerHTML = "";
      this.#input.setAttribute("aria-expanded", "false");
      return;
    }
    const query = this.#input.value;
    this.#list.innerHTML = result.results
      .map((row, index) => {
        const layered = isLayeredRow(row);
        const meta = layered
          ? `<span class="kss-breadcrumb">${escapeHtml(row.breadcrumb.join(" › "))}</span>`
          : row.section
            ? `<span class="kss-section">${escapeHtml(String(row.section))}</span>`
            : "";
        return `
          <li role="option" data-index="${index}">
            <span class="kss-title">${escapeHtml(row.title)}</span>
            ${meta}
            <span class="kss-snippet">${highlightSnippet(row.text, query)}</span>
          </li>`;
      })
      .join("");
    this.#input.setAttribute("aria-expanded", "true");
    this.#paintActive();
  };

  #paintActive = (): void => {
    const items = this.#list.querySelectorAll("li");
    items.forEach((item, index) => item.classList.toggle("active", index === this.#activeIndex));
    if (this.#activeIndex >= 0) {
      this.#input.setAttribute("aria-activedescendant", `kss-option-${this.#activeIndex}`);
    }
  };

  #setStatus = (message: string): void => {
    this.#status.textContent = message;
  };
}

if (typeof customElements !== "undefined" && !customElements.get(KIARA_SEARCH_TAG)) {
  customElements.define(KIARA_SEARCH_TAG, KiaraSearchElement);
}