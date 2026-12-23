import type { GraphEdge, KnowledgeGraph, GraphNode } from "./model.js";

/**
 * Validate the internal knowledge graph's structural invariants. Returns one string per
 * violation — an empty array means the graph is valid.
 */
export function validateGraph(graph: unknown): string[] {
  const errors: string[] = [];
  if (typeof graph !== "object" || graph === null) {
    return ["graph must be a JSON object"];
  }
  const g = graph as Partial<KnowledgeGraph>;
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

  const nodes = g.nodes as GraphNode[];
  const edges = g.edges as GraphEdge[];
  if (typeof g.root !== "string") errors.push('"root" must be a node id');

  const byId = new Map<string, GraphNode>();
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

/**
 * Accumulates graph content with sequential ids `n1…nN` in insertion order
 * (the deterministic walk order the spec requires).
 */
export class GraphBuilder {
  readonly nodes: GraphNode[] = [];
  readonly edges: GraphEdge[] = [];

  private nextId = 1;

  private add(node: GraphNode): string {
    const id = `n${this.nextId++}`;
    this.nodes.push({ ...node, id });
    return id;
  }

  addRoot(label: string): string {
    return this.add({ type: "root", label } as GraphNode);
  }

  addDocument(node: Omit<Extract<GraphNode, { type: "document" }>, "id" | "type">): string {
    return this.add({ type: "document", ...node } as GraphNode);
  }

  addHeading(node: Omit<Extract<GraphNode, { type: "heading" }>, "id" | "type">): string {
    return this.add({ type: "heading", ...node } as GraphNode);
  }

  addSection(node: Omit<Extract<GraphNode, { type: "section" }>, "id" | "type">): string {
    return this.add({ type: "section", ...node } as GraphNode);
  }

  addParagraph(node: Omit<Extract<GraphNode, { type: "paragraph" }>, "id" | "type">): string {
    return this.add({ type: "paragraph", ...node } as GraphNode);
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
  build(generator: string, created = new Date().toISOString()): KnowledgeGraph {
    const root = this.nodes.find((node) => node.type === "root");
    if (!root) throw new Error("GraphBuilder.build(): no root node was added");
    const graph: KnowledgeGraph = {
      generator,
      created,
      root: root.id,
      nodes: this.nodes,
      edges: this.edges,
    };
    const errors = validateGraph(graph);
    if (errors.length > 0) {
      throw new Error(`GraphBuilder produced an invalid graph:\n- ${errors.join("\n- ")}`);
    }
    return graph;
  }
}