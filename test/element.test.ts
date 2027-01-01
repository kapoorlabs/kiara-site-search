import { describe, expect, it, vi } from "vitest";
import { indexDocuments } from "../src/indexer.js";
import { highlightSnippet } from "../src/element-view.js";

class FakeNode {
  value = "";
  innerHTML = "";
  textContent = "";
  hidden = false;
  placeholder = "";
  attributes = new Map<string, string>();
  listeners = new Map<string, ((event: unknown) => void)[]>();
  items: FakeNode[] = [];
  readonly toggledClasses: string[] = [];
  scrollIntoView: () => void = () => {};

  classList = {
    toggle: (name: string, force?: boolean): void => {
      if (force === false) return;
      this.toggledClasses.push(name);
    },
  };

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  fire(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  querySelectorAll(selector: string): FakeNode[] {
    if (selector !== "li") return [];
    const count = (this.innerHTML.match(/<li/g) ?? []).length;
    while (this.items.length < count) {
      const item = new FakeNode();
      item.scrollIntoView = () => {};
      this.items.push(item);
    }
    return this.items.slice(0, count);
  }
}

class FakeShadow {
  constructor(readonly nodes: Record<string, FakeNode>) {}
  innerHTML = "";
  querySelector(selector: string): FakeNode | null {
    return this.nodes[selector] ?? null;
  }
}

class FakeHost {
  input = new FakeNode();
  status = new FakeNode();
  list = new FakeNode();
  empty = new FakeNode();
  shadow = new FakeShadow({
    ".kss-input": this.input,
    ".kss-status": this.status,
    ".kss-results": this.list,
    ".kss-empty": this.empty,
  });
  attributes = new Map<string, string>();
  events: unknown[] = [];

  attachShadow(): FakeShadow {
    return this.shadow;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    const oldValue = this.attributes.get(name) ?? null;
    this.attributes.set(name, value);
    (this as unknown as { attributeChangedCallback?: (n: string, o: string | null, v: string) => void })
      .attributeChangedCallback?.(name, oldValue, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  dispatchEvent(event: unknown): boolean {
    this.events.push(event);
    return true;
  }
}

class FakeHTMLElement extends FakeHost {}

vi.stubGlobal("HTMLElement", FakeHTMLElement);
vi.stubGlobal("window", { location: { href: "" } });

const { KiaraSearchElement } = await import("../src/element.js");

const bundle = indexDocuments(
  [
    { path: "alpha.md", content: "# Alpha\n\nAlpha payments content for the first page.\n" },
    { path: "beta.md", content: "# Beta\n\nBeta shipping content for the second page.\n" },
  ],
  { baseUrl: "/docs/" },
);

function okResponse(payload: unknown): { ok: boolean; json: () => Promise<unknown> } {
  return { ok: true, json: () => Promise.resolve(payload) };
}

/** The element extends the stubbed HTMLElement, so it is its own host. */
function makeHost(): FakeHost {
  return new KiaraSearchElement() as unknown as FakeHost;
}

function keyEvent(key: string): { key: string; isComposing: boolean; preventDefault: () => void } {
  return { key, isComposing: false, preventDefault: () => {} };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Stub fetch with the index bundle and load it through the src attribute. */
async function loadIndex(host: FakeHost, fetchMock: ReturnType<typeof vi.fn>): Promise<void> {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(() => Promise.resolve(okResponse(bundle)));
  host.setAttribute("src", "/index.json");
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await sleep(20);
}

describe("highlightSnippet", () => {
  it("escapes text without highlighting when no term matches", () => {
    const result = highlightSnippet("Fish & chips", "amp");
    expect(result).toBe("Fish &amp; chips");
    expect(result).not.toContain("<mark>");
  });

  it("highlights corrected keywords", () => {
    const result = highlightSnippet("Payment terms", "paymnt", { paymnt: "payment" });
    expect(result).toContain("<mark>Payment</mark>");
  });
});

describe("kiara-search element", () => {
  it("fetches the index exactly once when src is set", async () => {
    const fetchMock = vi.fn();
    const host = makeHost();
    await loadIndex(host, fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/index.json");
  });

  it("shows results for text typed before the index loads", async () => {
    let resolveFetch: (response: unknown) => void = () => {};
    const fetchMock = vi.fn(
      () => new Promise((resolve) => (resolveFetch = resolve as (response: unknown) => void)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const host = makeHost();
    host.setAttribute("src", "/index.json");
    host.input.value = "payments";
    host.input.fire("input", {});
    await sleep(150); // debounce fires while the index is still loading
    expect(host.list.innerHTML).toBe("");

    resolveFetch(okResponse(bundle));
    await sleep(20);
    expect(host.list.innerHTML).toContain("kss-option-0");
    expect(host.list.innerHTML).toContain("<mark>payments</mark>");
  });

  it("shows an empty message when nothing matches", async () => {
    const fetchMock = vi.fn();
    const host = makeHost();
    await loadIndex(host, fetchMock);
    host.input.value = "zzznomatch";
    host.input.fire("input", {});
    await sleep(150);
    expect(host.empty.textContent).toBe("No results for “zzznomatch”");
  });

  it("searches the new text before navigating on Enter", async () => {
    const fetchMock = vi.fn();
    const host = makeHost();
    await loadIndex(host, fetchMock);

    host.input.value = "payments";
    host.input.fire("input", {});
    await sleep(150);
    expect(host.list.innerHTML).toContain("kss-option-0");

    host.input.value = "shipping";
    host.input.fire("input", {});
    host.input.fire("keydown", keyEvent("Enter"));
    await sleep(20);
    expect((globalThis as { window: { location: { href: string } } }).window.location.href).toBe(
      "/docs/beta",
    );
  });

  it("hides the list on blur and shows it again on focus", async () => {
    const fetchMock = vi.fn();
    const host = makeHost();
    await loadIndex(host, fetchMock);

    host.input.value = "payments";
    host.input.fire("input", {});
    await sleep(150);
    host.input.fire("focus", {});
    expect(host.list.hidden).toBe(false);
    expect(host.input.getAttribute("aria-expanded")).toBe("true");

    host.input.fire("blur", {});
    expect(host.list.hidden).toBe(true);
    expect(host.input.getAttribute("aria-expanded")).toBe("false");

    host.input.fire("focus", {});
    expect(host.list.hidden).toBe(false);
    expect(host.input.getAttribute("aria-expanded")).toBe("true");
  });

  it("moves aria-activedescendant and aria-selected on ArrowDown", async () => {
    const fetchMock = vi.fn();
    const host = makeHost();
    await loadIndex(host, fetchMock);

    host.input.value = "payments";
    host.input.fire("input", {});
    await sleep(150);
    host.input.fire("keydown", keyEvent("ArrowDown"));

    expect(host.input.getAttribute("aria-activedescendant")).toBe("kss-option-0");
    const items = host.list.querySelectorAll("li");
    expect(items[0].getAttribute("aria-selected")).toBe("true");
  });
});