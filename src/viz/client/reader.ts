import type { DocNode, Model } from "./model.js";
import type { OutlineItem } from "./sidebar.js";
import { cssVar, currentTheme } from "./theme.js";

interface MermaidApi {
  initialize(config: Record<string, unknown>): void;
  render(id: string, code: string): Promise<{ svg: string }>;
}

export interface ReaderOptions {
  readonly reduceMotion: boolean;
  readonly fontsCss: string;
  readonly readerCss: string;
  /** In-corpus link clicked inside the document. */
  readonly onNavigate: (id: string, anchor?: string) => void;
  readonly onClose: () => void;
  /** Document finished loading; outline lists its headings. */
  readonly onLoaded: (doc: DocNode, outline: readonly OutlineItem[]) => void;
}

export interface Reader {
  show(id: string, anchor?: string, terms?: readonly string[]): void;
  /** Re-render the open document (theme change). */
  refresh(): void;
  scrollTo(anchor: string): void;
  readonly current: () => DocNode | null;
  focus(): void;
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function metaBlock(meta: Readonly<Record<string, string>>): string {
  const keys = Object.keys(meta).filter((key) => key !== "title");
  if (!keys.length) return "";
  const rows = keys.map((key) => `<dt>${escapeText(key)}</dt><dd>${escapeText(meta[key]!)}</dd>`).join("");
  return `<details class="properties"><summary>Properties <span>${keys.length}</span></summary><dl>${rows}</dl></details>`;
}

const SKIP_HIGHLIGHT = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "SVG", "MARK", "TEXTAREA"]);

/** Wrap occurrences of the search terms (and words they start) in <mark>. */
function highlightTerms(root: HTMLElement, terms: readonly string[]): HTMLElement | null {
  const usable = terms.filter((term) => term.length >= 2);
  if (!usable.length) return null;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${usable.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})[\\p{L}\\p{N}]*`,
    "giu",
  );
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      for (let parent = node.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (SKIP_HIGHLIGHT.has(parent.tagName.toUpperCase()) || parent.classList.contains("diagram")) {
          return NodeFilter.FILTER_REJECT;
        }
      }
      return pattern.test(node.nodeValue ?? "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
  let first: HTMLElement | null = null;
  for (const text of textNodes) {
    const value = text.nodeValue ?? "";
    const fragment = doc.createDocumentFragment();
    let last = 0;
    pattern.lastIndex = 0;
    for (const match of value.matchAll(pattern)) {
      const index = match.index ?? 0;
      fragment.append(value.slice(last, index));
      const mark = doc.createElement("mark");
      mark.className = "kiara-hit";
      mark.textContent = match[0];
      fragment.append(mark);
      first ??= mark;
      last = index + match[0].length;
    }
    fragment.append(value.slice(last));
    text.replaceWith(fragment);
  }
  return first;
}

export function createReader(root: HTMLElement, model: Model, options: ReaderOptions): Reader {
  const frame = root.querySelector<HTMLIFrameElement>("#frame")!;
  const pathBar = root.querySelector<HTMLElement>("#reader-path")!;
  root.querySelector<HTMLButtonElement>("#close")!.addEventListener("click", () => options.onClose());

  let current: DocNode | null = null;
  let loadSeq = 0;
  let lastTerms: readonly string[] = [];

  // ---- Mermaid runs in the page (the reader sandbox has no scripts) -------
  const diagramCache = new Map<string, string>();
  let diagramSeq = 0;
  let mermaidTheme = "";
  async function withDiagrams(doc: DocNode): Promise<string> {
    const mermaid = (window as unknown as { mermaid?: MermaidApi }).mermaid;
    if (!doc.diagrams || !mermaid) return doc.html;
    const theme = currentTheme();
    const key = `${theme}\n${doc.id}`;
    const cached = diagramCache.get(key);
    if (cached) return cached;
    if (mermaidTheme !== theme) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        fontFamily: cssVar("--font-ui"),
        themeVariables: {
          darkMode: theme === "dark",
          background: cssVar("--bg"),
          primaryColor: cssVar("--bg-2"),
          primaryTextColor: cssVar("--text"),
          primaryBorderColor: cssVar("--accent"),
          secondaryColor: cssVar("--bg-3"),
          tertiaryColor: cssVar("--bg"),
          lineColor: cssVar("--muted"),
          textColor: cssVar("--text"),
          mainBkg: cssVar("--bg-2"),
          nodeBorder: cssVar("--accent"),
          clusterBkg: cssVar("--bg-3"),
          clusterBorder: cssVar("--border"),
          edgeLabelBackground: cssVar("--bg"),
          noteBkgColor: cssVar("--bg-3"),
          noteTextColor: cssVar("--text"),
          actorBkg: cssVar("--bg-2"),
          actorBorder: cssVar("--accent"),
          actorTextColor: cssVar("--text"),
          signalColor: cssVar("--text"),
          signalTextColor: cssVar("--text"),
          fontSize: "15px",
        },
      });
      mermaidTheme = theme;
    }
    const holder = document.createElement("template");
    holder.innerHTML = doc.html;
    for (const block of holder.content.querySelectorAll(".mermaid")) {
      const code = block.textContent ?? "";
      const renderId = `kiara-diagram-${++diagramSeq}`;
      try {
        const { svg } = await mermaid.render(renderId, code);
        const figure = document.createElement("div");
        figure.className = "diagram";
        figure.setAttribute("role", "img");
        figure.setAttribute("aria-label", "Diagram");
        figure.innerHTML = svg;
        block.replaceWith(figure);
      } catch (error) {
        document.getElementById(`d${renderId}`)?.remove();
        const note = document.createElement("p");
        note.className = "diagram-error";
        note.textContent = `Diagram could not be rendered: ${String((error as Error)?.message ?? error).split("\n")[0]}`;
        const pre = document.createElement("pre");
        pre.textContent = code;
        block.replaceWith(note, pre);
      }
    }
    diagramCache.set(key, holder.innerHTML);
    return holder.innerHTML;
  }

  function scrollTo(anchor: string): void {
    const doc = frame.contentDocument;
    const target = doc?.getElementById(anchor) ?? doc?.getElementsByName(anchor)[0];
    target?.scrollIntoView({ behavior: options.reduceMotion ? "auto" : "smooth", block: "start" });
  }

  function wire(doc: DocNode, anchor: string | undefined, terms: readonly string[]): void {
    const inner = frame.contentDocument;
    if (!inner) return;
    const article = inner.querySelector<HTMLElement>("article")!;
    const firstHit = highlightTerms(article, terms);
    if (anchor) scrollTo(anchor);
    else if (firstHit) firstHit.scrollIntoView({ block: "center" });

    inner.addEventListener("click", (event) => {
      const link = (event.target as Element | null)?.closest?.("a");
      if (!link) return;
      const href = link.getAttribute("href") ?? "";
      const target = link.getAttribute("data-kiara-path");
      event.preventDefault();
      if (target) {
        options.onNavigate(target, link.getAttribute("data-kiara-anchor") ?? undefined);
      } else if (href.startsWith("#")) {
        scrollTo(decodeURIComponent(href.slice(1)));
      } else if (link.href && !link.href.startsWith("about:")) {
        window.open(link.href, "_blank", "noopener");
      }
    });
    inner.addEventListener("keydown", (event) => {
      if (event.key === "Escape") options.onClose();
      else if (event.key === "/" ) {
        event.preventDefault();
        document.querySelector<HTMLInputElement>("#q")?.focus();
      }
    });

    const outline: OutlineItem[] = [...article.querySelectorAll<HTMLElement>("h1[id],h2[id],h3[id],h4[id]")]
      .filter((heading) => !heading.closest(".properties"))
      .map((heading) => ({
        level: Number(heading.tagName.slice(1)),
        text: (heading.textContent ?? "").trim(),
        id: heading.id,
      }))
      .filter((item) => item.text);
    options.onLoaded(doc, outline);
  }

  function renderPath(doc: DocNode): void {
    pathBar.replaceChildren();
    const parts = doc.id.split("/");
    parts.forEach((part, index) => {
      if (index > 0) {
        const sep = document.createElement("span");
        sep.className = "sep";
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "/";
        pathBar.append(sep);
      }
      const span = document.createElement("span");
      span.className = index === parts.length - 1 ? "leaf" : "folder";
      span.textContent = part;
      pathBar.append(span);
    });
  }

  async function show(id: string, anchor?: string, terms: readonly string[] = []): Promise<void> {
    const doc = model.byId.get(id);
    if (!doc) return;
    // Same document: just move within it.
    if (current?.id === id && !root.hidden && anchor && frame.contentDocument?.querySelector("article")) {
      scrollTo(anchor);
      return;
    }
    current = doc;
    lastTerms = terms;
    renderPath(doc);
    frame.title = doc.title;
    const load = ++loadSeq;
    const html = await withDiagrams(doc);
    if (load !== loadSeq) return;
    const theme = currentTheme();
    const head =
      `<meta charset="utf-8">` +
      (doc.base ? `<base href="${escapeText(doc.base)}">` : "") +
      `<style>${options.fontsCss}</style><style>${options.readerCss}</style>`;
    frame.onload = () => {
      if (load === loadSeq) wire(doc, anchor, terms);
    };
    frame.srcdoc =
      `<!doctype html><html data-theme="${theme}" lang="en"><head>${head}</head>` +
      `<body class="${doc.format}"><article class="kiara-doc">${metaBlock(doc.meta)}${html}</article></body></html>`;
  }

  return {
    show: (id, anchor, terms) => void show(id, anchor, terms),
    refresh() {
      if (!current) return;
      const inner = frame.contentDocument;
      if (inner && !current.diagrams) {
        inner.documentElement.dataset.theme = currentTheme();
        return;
      }
      // Diagrams are drawn per theme: re-render, keeping the reading position.
      const doc = current;
      const scrollY = frame.contentWindow?.scrollY ?? 0;
      current = null;
      void show(doc.id, undefined, lastTerms).then(() => {
        const previous = frame.onload;
        frame.onload = (event) => {
          (previous as ((event: Event) => void) | null)?.(event);
          frame.contentWindow?.scrollTo(0, scrollY);
        };
      });
    },
    scrollTo,
    current: () => current,
    focus: () => frame.focus(),
  };
}
