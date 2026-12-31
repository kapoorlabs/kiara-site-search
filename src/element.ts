import { createSiteSearch } from "./searcher.js";
import { escapeHtml, renderResults } from "./element-view.js";
import type { SiteSearch, SiteSearchBundle, SiteSearchResult } from "./types.js";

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
.kss-empty:not(:empty) {
  position: absolute;
  z-index: 10;
  left: 0;
  right: 0;
  margin: 4px 0 0;
  padding: 10px 12px;
  background: var(--kss-bg, #fff);
  border: 1px solid var(--kss-border, #d0d7de);
  border-radius: var(--kss-radius, 8px);
  box-shadow: 0 8px 24px rgba(140, 149, 159, 0.2);
  color: var(--kss-muted, #57606a);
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
  #focused = false;
  #debounce: ReturnType<typeof setTimeout> | undefined;
  readonly #shadow: ShadowRoot;
  readonly #input: HTMLInputElement;
  readonly #status: HTMLSpanElement;
  readonly #list: HTMLUListElement;
  readonly #empty: HTMLDivElement;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: "open" });
    this.#shadow.innerHTML = `
      <style>${STYLE}</style>
      <span class="kss-status" part="status"></span>
      <div class="kss-box">
        <input class="kss-input" type="search" autocomplete="off" spellcheck="false"
          role="combobox" aria-expanded="false" aria-controls="kss-list"
          aria-label="Search" aria-autocomplete="list" />
        <ul class="kss-results" id="kss-list" role="listbox"></ul>
        <div class="kss-empty" part="empty" role="status"></div>
      </div>
    `;
    this.#input = this.#shadow.querySelector(".kss-input") as HTMLInputElement;
    this.#status = this.#shadow.querySelector(".kss-status") as HTMLSpanElement;
    this.#list = this.#shadow.querySelector(".kss-results") as HTMLUListElement;
    this.#empty = this.#shadow.querySelector(".kss-empty") as HTMLDivElement;
    this.#input.addEventListener("input", this.#onInput);
    this.#input.addEventListener("keydown", this.#onKeyDown);
    this.#input.addEventListener("focus", this.#onFocus);
    this.#input.addEventListener("blur", this.#onBlur);
    this.#list.addEventListener("mousedown", this.#onClick);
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
      if (this.getAttribute("src") !== url) return;
      this.#searcher = createSiteSearch(bundle);
      this.#setStatus("");
      void this.#runSearch();
    } catch (error) {
      if (this.getAttribute("src") !== url) return;
      this.#setStatus(`Failed to load search index: ${String(error)}`);
    }
  };

  #onFocus = (): void => {
    this.#focused = true;
    this.#syncOpen();
  };

  #onBlur = (): void => {
    this.#focused = false;
    this.#syncOpen();
  };

  #cancelDebounce = (): boolean => {
    const pending = this.#debounce !== undefined;
    clearTimeout(this.#debounce);
    this.#debounce = undefined;
    return pending;
  };

  #onInput = (): void => {
    this.#focused = true;
    this.#cancelDebounce();
    this.#debounce = setTimeout(() => {
      this.#debounce = undefined;
      void this.#runSearch();
    }, 120);
  };

  #onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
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
      void this.#choose();
    } else if (event.key === "Escape") {
      this.#cancelDebounce();
      this.#input.value = "";
      this.#render(null);
    }
  };

  /** Open the active (or first) result, searching first if the text just changed. */
  #choose = async (): Promise<void> => {
    if (this.#cancelDebounce()) await this.#runSearch();
    const row = this.#result?.results[Math.max(this.#activeIndex, 0)];
    if (row) this.#navigate(row.url, row.title);
  };

  #onClick = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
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
    const query = this.#input.value;
    if (query.trim() === "") {
      this.#render(null);
      return;
    }
    if (!this.#searcher) return;
    const limit = Number(this.getAttribute("limit") ?? "0") || undefined;
    const result = await this.#searcher.search(query, { limit });
    if (this.#input.value !== query) return;
    this.#render(result);
  };

  #render = (result: SiteSearchResult | null): void => {
    this.#result = result;
    this.#activeIndex = -1;
    const found = result !== null && result.results.length > 0;
    this.#list.innerHTML = found ? renderResults(result, this.#input.value) : "";
    this.#empty.textContent = result && !found ? `No results for “${this.#input.value.trim()}”` : "";
    this.#syncOpen();
    this.#paintActive();
  };

  #syncOpen = (): void => {
    this.#list.hidden = !this.#focused;
    this.#empty.hidden = !this.#focused;
    const open = this.#focused && (this.#result?.results.length ?? 0) > 0;
    this.#input.setAttribute("aria-expanded", String(open));
  };

  #paintActive = (): void => {
    const items = this.#list.querySelectorAll("li");
    items.forEach((item, index) => {
      const active = index === this.#activeIndex;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", active ? "true" : "false");
      if (active) item.scrollIntoView({ block: "nearest" });
    });
    if (this.#activeIndex >= 0) {
      this.#input.setAttribute("aria-activedescendant", `kss-option-${this.#activeIndex}`);
    } else {
      this.#input.removeAttribute("aria-activedescendant");
    }
  };

  #setStatus = (message: string): void => {
    this.#status.textContent = message;
  };
}

if (typeof customElements !== "undefined" && !customElements.get(KIARA_SEARCH_TAG)) {
  customElements.define(KIARA_SEARCH_TAG, KiaraSearchElement);
}