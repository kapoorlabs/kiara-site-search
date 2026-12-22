import type { OkfEdge, OkfGraph, OkfNode } from "./model.js";
import { OKF_VERSION } from "./model.js";

/**
 * Validate an OKF graph against the spec rules (§4). Returns one string per
 * violation — an empty array means the graph is valid.
 */
export function validateOkf(graph: unknown): string[] {
  const errors: string[] = [];
  if (typeof graph !== "object" || graph === null) {
    return ["graph must be a JSON object"];
  }
  const g = graph as Partial<OkfGraph>;
  if (typeof g.okf !== "string" || !/^\d+\.\d+$/.test(g.okf)) {
    errors.push(`"okf" must be a version string like "${OKF_VERSION}"`);
  } else if (!g.okf.startsWith("1.")) {
    errors.push(`unsupported OKF major version "${g.okf}" (this reader supports 1.x)`);
  }
  if (typeof g.generator !== "string" || !g.generator) {
    errors.push('"generator" must be a non-empty string');
  }
  if (typeof g.created !== "string" || Number.isNaN(Date.parse(g.created))) {
    errors.push('"created" must be an ISO 8601 timestamp');
  }
  if (!Array.isArray(g.nodes)) {
    errors.push('"nodes" must be an array');
  }
  if (!Array.isArray(g.edges)) {
    errors.push('"edges" must be an array');
  }
  if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) return errors;

  const nodes = g.nodes as OkfNode[];
  const edges = g.edges as OkfEdge[];
  if (typeof g.root !== "string") errors.push('"root" must be a node id');

  const byId = new Map<string, OkfNode>();
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || typeof node.type !== "string") {
      errors.push('every node needs string "id" and "type"');
      continue;
    }
    if (byId.has(node.id)) {
      errors.push(`duplicate node id "${node.id}"`);
      continue;
    }
    byId.set(node.id, node);
  }

  const rootNodes = nodes.filter((node) => node.type === "root");
  if (rootNodes.length !== 1) {
    errors.push(`exactly one "root" node is required (found ${rootNodes.length})`);
  }
  if (typeof g.root === "string" && byId.get(g.root)?.type !== "root") {
    errors.push('"root" must reference the root node');
  }

  const incoming = new Map<string, number>();
  for (const edge of edges) {
    if (!edge || typeof edge.from !== "string" || typeof edge.to !== "string") {
      errors.push('every edge needs string "from" and "to"');
      continue;
    }
    if (!byId.has(edge.from)) errors.push(`edge references unknown node "${edge.from}"`);
    if (!byId.has(edge.to)) errors.push(`edge references unknown node "${edge.to}"`);
    if (edge.type === "contains") {
      incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    } else if (edge.type === "links_to") {
      if (typeof (edge as { via?: unknown }).via !== "string") {
        errors.push(`links_to edge "${edge.from}" → "${edge.to}" needs a "via" href`);
      }
      if (byId.get(edge.from)?.type !== "document" || byId.get(edge.to)?.type !== "document") {
        errors.push(`links_to edges may only connect document nodes ("${edge.from}" → "${edge.to}")`);
      }
    } else {
      errors.push(`unknown edge type "${(edge as { type?: string }).type}"`);
    }
  }

  // contains edges form a spanning tree: exactly one parent per non-root node.
  for (const node of nodes) {
    if (node.type === "root") {
      if (incoming.has(node.id)) {
        errors.push('the root node must not have a "contains" parent');
      }
      continue;
    }
    const parents = incoming.get(node.id) ?? 0;
    if (parents === 0) {
      errors.push(`node "${node.id}" is not connected to the tree`);
    } else if (parents > 1) {
      errors.push(`node "${node.id}" has ${parents} "contains" parents (must be exactly one)`);
    }
  }
  const containsCount = edges.filter((edge) => edge.type === "contains").length;
  if (nodes.length > 0 && containsCount !== nodes.length - 1) {
    errors.push(
      `"contains" edges must form a spanning tree: ${containsCount} edges for ${nodes.length} nodes`,
    );
  }
  return errors;
}

/** Serialize deterministically: stable 2-space JSON plus trailing newline. */
export function serializeOkf(graph: OkfGraph): string {
  return `${JSON.stringify(graph, null, 2)}\n`;
}

/**
 * Parse and validate an OKF document. Accepts raw JSON text or an
 * already-parsed value; throws on invalid JSON, unsupported versions and
 * spec violations (the error lists every violation, not just the first).
 */
export function readOkf(json: string | unknown): OkfGraph {
  let value: unknown;
  if (typeof json === "string") {
    try {
      value = JSON.parse(json);
    } catch (error) {
      throw new Error(`Invalid OKF: not parseable JSON (${(error as Error).message})`);
    }
  } else {
    value = json;
  }
  if (typeof value === "object" && value !== null) {
    const version = (value as { okf?: unknown }).okf;
    if (typeof version === "string" && !version.startsWith("1.")) {
      throw new Error(
        `Unsupported OKF version "${version}" — this reader supports 1.x. ` +
          "Upgrade kiara-site-search, or re-generate the graph.",
      );
    }
  }
  const errors = validateOkf(value);
  if (errors.length > 0) {
    throw new Error(`Invalid OKF graph:\n- ${errors.join("\n- ")}`);
  }
  return value as OkfGraph;
}

/**
 * Accumulates graph content with sequential ids `n1…nN` in insertion order
 * (the deterministic walk order the spec requires).
 */
export class OkfBuilder {
  readonly nodes: OkfNode[] = [];
  readonly edges: OkfEdge[] = [];

  private nextId = 1;

  private add(node: OkfNode): string {
    const id = `n${this.nextId++}`;
    this.nodes.push({ ...node, id });
    return id;
  }

  addRoot(label: string): string {
    return this.add({ type: "root", label } as OkfNode);
  }

  addDocument(node: Omit<Extract<OkfNode, { type: "document" }>, "id" | "type">): string {
    return this.add({ type: "document", ...node } as OkfNode);
  }

  addHeading(node: Omit<Extract<OkfNode, { type: "heading" }>, "id" | "type">): string {
    return this.add({ type: "heading", ...node } as OkfNode);
  }

  addSection(node: Omit<Extract<OkfNode, { type: "section" }>, "id" | "type">): string {
    return this.add({ type: "section", ...node } as OkfNode);
  }

  addParagraph(node: Omit<Extract<OkfNode, { type: "paragraph" }>, "id" | "type">): string {
    return this.add({ type: "paragraph", ...node } as OkfNode);
  }

  addContains(from: string, to: string): void {
    this.edges.push({ from, to, type: "contains" });
  }

  addLink(from: string, to: string, via: string, anchor?: string): void {
    this.edges.push(
      anchor === undefined
        ? { from, to, type: "links_to", via }
        : { from, to, type: "links_to", via, anchor },
    );
  }

  /** Assemble and validate; throws if the accumulated graph is invalid. */
  build(generator: string, created = new Date().toISOString()): OkfGraph {
    const root = this.nodes.find((node) => node.type === "root");
    if (!root) throw new Error("OkfBuilder.build(): no root node was added");
    const graph: OkfGraph = {
      okf: OKF_VERSION,
      generator,
      created,
      root: root.id,
      nodes: this.nodes,
      edges: this.edges,
    };
    const errors = validateOkf(graph);
    if (errors.length > 0) {
      throw new Error(`OkfBuilder produced an invalid graph:\n- ${errors.join("\n- ")}`);
    }
    return graph;
  }
}