import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { drag } from "d3-drag";
import { pointer, select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import "d3-transition";
import { shorten, type DocEdge, type DocNode, type Model } from "./model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Below this zoom level only emphasised labels stay visible. */
const LABEL_ZOOM = 0.6;

interface SimNode extends SimulationNodeDatum {
  readonly doc: DocNode;
  readonly r: number;
  readonly el: SVGGElement;
  readonly label: SVGTextElement;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  readonly edge: DocEdge;
  readonly el: SVGPathElement;
  readonly label: SVGTextElement;
  source: SimNode;
  target: SimNode;
}

export interface GraphOptions {
  readonly reduceMotion: boolean;
  /** Layout spread: 1 = default, larger = more space between files. */
  readonly spacing?: number;
  readonly onOpen: (id: string, from: Element) => void;
  /** Shift-click (or Shift+Enter) on a file: map only it and its neighbours. */
  readonly onFocus?: (id: string) => void;
}

export interface GraphView {
  /**
   * Show only `visible` nodes (null = all); `matches` are emphasised.
   * The layout re-settles on the subset and the view re-fits.
   */
  setFilter(visible: ReadonlySet<string> | null, matches: ReadonlySet<string> | null): void;
  /** Mark the file open in the reader. */
  setCurrent(id: string | null): void;
  fit(animate?: boolean): void;
  /** Change the layout spread (see GraphOptions.spacing); releases pinned files and re-settles. */
  setSpacing(value: number): void;
  /** Called when the graph becomes visible again (after the reader closes). */
  resume(): void;
  /** Stop the simulation while the graph is hidden. */
  pause(): void;
  readonly visibleCount: () => number;
}

function el<K extends keyof SVGElementTagNameMap>(name: K, cls?: string): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, name);
  if (cls) element.setAttribute("class", cls);
  return element;
}

export function createGraph(svg: SVGSVGElement, model: Model, options: GraphOptions): GraphView {
  const viewport = svg.querySelector<SVGGElement>("#viewport")!;
  const edgeLayer = svg.querySelector<SVGGElement>("#edges")!;
  const edgeLabelLayer = svg.querySelector<SVGGElement>("#edge-labels")!;
  const nodeLayer = svg.querySelector<SVGGElement>("#nodes")!;

  const degreeOf = (doc: DocNode) => doc.out.length + doc.inc.length;
  const maxDegree = Math.max(1, ...model.nodes.map(degreeOf));
  // The best-connected files keep their labels when zoomed out (hubs orient you).
  const hubCut = [...model.nodes.map(degreeOf)].sort((a, b) => b - a)[Math.min(model.nodes.length - 1, 7)] ?? 0;

  const simNodes: SimNode[] = model.nodes.map((doc, i) => {
    const degree = degreeOf(doc);
    const r = 5 + 7 * Math.sqrt(degree / maxDegree);
    const g = el("g", "node");
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("data-id", doc.id);
    g.setAttribute(
      "aria-label",
      `Open ${doc.title} (${doc.id}), ${doc.out.length} links out, ${doc.inc.length} links in`,
    );
    g.style.setProperty("--node", `var(--g${doc.groupIndex % 8})`);
    if (degree > 0 && degree >= hubCut) g.classList.add("hub");
    const halo = el("circle", "halo");
    halo.setAttribute("r", String(r + 6));
    const dot = el("circle", "dot");
    dot.setAttribute("r", String(r));
    const label = el("text", "label");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("dy", String(r + 14));
    label.textContent = shorten(doc.title, 32);
    const tip = el("title");
    tip.textContent = `${doc.title}\n${doc.id}`;
    g.append(tip, halo, dot, label);
    nodeLayer.append(g);
    // Seed on a phyllotaxis spiral: deterministic and already roughly even.
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const radius = 12 * Math.sqrt(i + 0.5);
    return { doc, r, el: g, label, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  const simById = new Map(simNodes.map((node) => [node.doc.id, node]));

  const simLinks: SimLink[] = model.edges.map((edge) => {
    const path = el("path", "edge");
    path.setAttribute("marker-end", "url(#arrow)");
    const tip = el("title");
    tip.textContent = `${edge.source.title} → ${edge.target.title}: ${edge.labels.join(", ")}`;
    path.append(tip);
    edgeLayer.append(path);
    const label = el("text", "edge-label");
    label.setAttribute("text-anchor", "middle");
    label.textContent = shorten(edge.labels.join(" · "), 36);
    edgeLabelLayer.append(label);
    return { edge, el: path, label, source: simById.get(edge.from)!, target: simById.get(edge.to)! };
  });

  // ---- physics ------------------------------------------------------------
  let visibleNodes = simNodes;
  let visibleLinks = simLinks;
  let spacing = Math.max(0.5, Math.min(3, options.spacing ?? 1));
  const linkForce = forceLink<SimNode, SimLink>(visibleLinks)
    .strength((link) => 0.7 / Math.min(degreeOf(link.source.doc), degreeOf(link.target.doc)) ** 0.5);
  const chargeForce = forceManyBody<SimNode>().theta(0.9);
  const collideForce = forceCollide<SimNode>().strength(0.8);
  const xForce = forceX<SimNode>(0);
  const yForce = forceY<SimNode>(0);
  function applySpacing(): void {
    linkForce.distance((link) => (95 + link.source.r + link.target.r) * spacing);
    chargeForce.strength(-420 * spacing).distanceMax(640 * spacing);
    collideForce.radius((node) => node.r + 24 * spacing);
    xForce.strength(0.045 / spacing);
    yForce.strength(0.045 / spacing);
  }
  applySpacing();
  const simulation: Simulation<SimNode, SimLink> = forceSimulation<SimNode>(visibleNodes)
    .force("link", linkForce)
    .force("charge", chargeForce)
    .force("collide", collideForce)
    .force("x", xForce)
    .force("y", yForce)
    .velocityDecay(0.32)
    .alphaDecay(0.028)
    .stop();

  function draw(): void {
    for (const link of visibleLinks) {
      const s = link.source;
      const t = link.target;
      const dx = (t.x ?? 0) - (s.x ?? 0);
      const dy = (t.y ?? 0) - (s.y ?? 0);
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const x1 = (s.x ?? 0) + ux * (s.r + 2);
      const y1 = (s.y ?? 0) + uy * (s.r + 2);
      const x2 = (t.x ?? 0) - ux * (t.r + 4);
      const y2 = (t.y ?? 0) - uy * (t.r + 4);
      link.el.setAttribute("d", `M${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}`);
      link.label.setAttribute("x", ((x1 + x2) / 2).toFixed(1));
      link.label.setAttribute("y", ((y1 + y2) / 2 - 5).toFixed(1));
    }
    for (const node of visibleNodes) {
      node.el.setAttribute("transform", `translate(${(node.x ?? 0).toFixed(1)},${(node.y ?? 0).toFixed(1)})`);
    }
  }
  simulation.on("tick", draw);

  function settle(alpha: number): void {
    if (options.reduceMotion) {
      simulation.alpha(alpha);
      while (simulation.alpha() > simulation.alphaMin()) simulation.tick();
      simulation.stop();
      draw();
      return;
    }
    simulation.alpha(alpha).restart();
  }

  // ---- zoom & pan -----------------------------------------------------------
  const svgSel = select(svg);
  let transform: ZoomTransform = zoomIdentity;
  const zoomer = zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.08, 5])
    // Wheel zoom is eased by hand below; d3 keeps drag-pan, pinch and dblclick.
    .filter((event: Event) => event.type !== "wheel" && !(event as MouseEvent).button)
    .on("zoom", (event: { transform: ZoomTransform }) => {
      transform = event.transform;
      viewport.setAttribute("transform", transform.toString());
      svg.classList.toggle("far", transform.k < LABEL_ZOOM);
    })
    .on("start", () => svg.classList.add("panning"))
    .on("end", () => svg.classList.remove("panning"));
  svgSel.call(zoomer).on("dblclick.zoom", null);

  // Smooth wheel / trackpad zoom: ease toward a target scale around the pointer.
  let targetK = 1;
  let wheelPoint: [number, number] = [0, 0];
  let wheelFrame = 0;
  svg.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode === 2 ? 1 : 0.002;
      const delta = -event.deltaY * unit * (event.ctrlKey ? 4 : 1);
      if (!wheelFrame) targetK = transform.k;
      targetK = Math.max(0.08, Math.min(5, targetK * 2 ** delta));
      wheelPoint = pointer(event, svg);
      if (options.reduceMotion) {
        zoomer.scaleTo(svgSel, targetK, wheelPoint);
        return;
      }
      if (!wheelFrame) wheelFrame = requestAnimationFrame(stepWheel);
    },
    { passive: false },
  );
  function stepWheel(): void {
    const k = transform.k + (targetK - transform.k) * 0.28;
    const done = Math.abs(targetK - k) < targetK * 0.002;
    zoomer.scaleTo(svgSel, done ? targetK : k, wheelPoint);
    wheelFrame = done ? 0 : requestAnimationFrame(stepWheel);
  }

  function fit(animate = true): void {
    const box = svg.getBoundingClientRect();
    if (!visibleNodes.length || box.width === 0 || box.height === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of visibleNodes) {
      minX = Math.min(minX, (node.x ?? 0) - node.r - 70);
      maxX = Math.max(maxX, (node.x ?? 0) + node.r + 70);
      minY = Math.min(minY, (node.y ?? 0) - node.r - 24);
      maxY = Math.max(maxY, (node.y ?? 0) + node.r + 34);
    }
    const k = Math.min(1.1, 0.92 * Math.min(box.width / (maxX - minX), box.height / (maxY - minY)));
    const next = zoomIdentity
      .translate(box.width / 2, box.height / 2)
      .scale(k)
      .translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
    if (animate && !options.reduceMotion) {
      svgSel.transition().duration(650).call(zoomer.transform, next);
    } else {
      svgSel.call(zoomer.transform, next);
    }
  }

  // ---- drag: only the dragged file moves; it stays where it is dropped -------
  let dragging = false;
  select(nodeLayer)
    .selectAll<SVGGElement, SimNode>("g.node")
    .data(simNodes)
    .call(
      drag<SVGGElement, SimNode>()
        .clickDistance(4)
        .on("start", (_event, node) => {
          simulation.stop();
          node.fx = node.x;
          node.fy = node.y;
          dragging = true;
          svg.classList.add("dragging");
        })
        .on("drag", (event, node) => {
          node.x = node.fx = event.x;
          node.y = node.fy = event.y;
          node.el.classList.add("pinned");
          draw();
        })
        .on("end", () => {
          dragging = false;
          svg.classList.remove("dragging");
        }),
    );

  function releasePins(): void {
    for (const node of simNodes) {
      node.fx = null;
      node.fy = null;
      node.el.classList.remove("pinned");
    }
  }

  // ---- hover / focus highlighting ----------------------------------------
  let current: string | null = null;
  function spotlight(id: string | null): void {
    const focusId = id ?? current;
    svg.classList.toggle("spot", focusId !== null);
    const near = new Set<string>();
    if (focusId) {
      near.add(focusId);
      const doc = model.byId.get(focusId);
      doc?.out.forEach((edge) => near.add(edge.to));
      doc?.inc.forEach((edge) => near.add(edge.from));
    }
    for (const node of simNodes) node.el.classList.toggle("near", near.has(node.doc.id));
    for (const link of simLinks) {
      const touches = focusId !== null && (link.edge.from === focusId || link.edge.to === focusId);
      link.el.classList.toggle("hi", touches);
      link.el.setAttribute("marker-end", touches ? "url(#arrow-hi)" : "url(#arrow)");
      link.label.classList.toggle("show", touches);
    }
  }

  for (const node of simNodes) {
    const g = node.el;
    g.addEventListener("click", (event) => {
      if (event.shiftKey && options.onFocus) options.onFocus(node.doc.id);
      else options.onOpen(node.doc.id, g);
    });
    g.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (event.shiftKey && options.onFocus) options.onFocus(node.doc.id);
        else options.onOpen(node.doc.id, g);
      }
    });
    g.addEventListener("pointerenter", () => {
      if (!dragging) spotlight(node.doc.id);
    });
    g.addEventListener("pointerleave", () => {
      if (!dragging) spotlight(null);
    });
    g.addEventListener("focus", () => spotlight(node.doc.id));
    g.addEventListener("blur", () => spotlight(null));
  }

  // ---- filtering ------------------------------------------------------------
  let fitTimer = 0;
  function setFilter(visible: ReadonlySet<string> | null, matches: ReadonlySet<string> | null): void {
    releasePins();
    svg.classList.toggle("filtered", visible !== null);
    for (const node of simNodes) {
      const id = node.doc.id;
      const shown = !visible || visible.has(id);
      node.el.classList.toggle("gone", !shown);
      node.el.classList.toggle("match", !!matches && matches.has(id));
      node.el.classList.toggle("context", !!matches && shown && !matches.has(id));
      if (shown) node.el.removeAttribute("aria-hidden");
      else node.el.setAttribute("aria-hidden", "true");
      node.el.setAttribute("tabindex", shown ? "0" : "-1");
    }
    visibleNodes = visible ? simNodes.filter((node) => visible.has(node.doc.id)) : simNodes;
    const shownIds = new Set(visibleNodes.map((node) => node.doc.id));
    visibleLinks = simLinks.filter((link) => shownIds.has(link.edge.from) && shownIds.has(link.edge.to));
    const linkShown = new Set(visibleLinks);
    for (const link of simLinks) {
      const shown = linkShown.has(link);
      link.el.classList.toggle("gone", !shown);
      link.label.classList.toggle("gone", !shown);
    }
    simulation.nodes(visibleNodes);
    linkForce.links(visibleLinks);
    settle(0.7);
    draw();
    window.clearTimeout(fitTimer);
    fit(true);
    if (!options.reduceMotion) fitTimer = window.setTimeout(() => fit(true), 700);
  }

  function setCurrent(id: string | null): void {
    for (const node of simNodes) node.el.classList.toggle("current", node.doc.id === id);
    current = id;
    spotlight(null);
  }

  function setSpacing(value: number): void {
    const next = Math.max(0.5, Math.min(3, value));
    if (next === spacing) return;
    spacing = next;
    applySpacing();
    releasePins();
    settle(0.6);
    draw();
    window.clearTimeout(fitTimer);
    fit(true);
    if (!options.reduceMotion) fitTimer = window.setTimeout(() => fit(true), 800);
  }

  // ---- start ----------------------------------------------------------------
  simulation.alpha(1);
  for (let i = 0; i < (options.reduceMotion ? 400 : 140); i++) simulation.tick();
  draw();
  fit(false);
  if (!options.reduceMotion) {
    settle(0.35);
    window.setTimeout(() => fit(true), 900);
  }

  return {
    setFilter,
    setCurrent,
    setSpacing,
    fit,
    resume() {
      if (!options.reduceMotion && simulation.alpha() > simulation.alphaMin()) simulation.restart();
    },
    pause() {
      simulation.stop();
    },
    visibleCount: () => visibleNodes.length,
  };
}
