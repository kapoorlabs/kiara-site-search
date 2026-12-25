import type { ClientData, ClientEdge, ClientNode } from "./types.js";

export interface DocNode extends ClientNode {
  readonly out: DocEdge[];
  readonly inc: DocEdge[];
  readonly groupIndex: number;
}

export interface DocEdge extends ClientEdge {
  readonly source: DocNode;
  readonly target: DocNode;
}

export interface Model {
  readonly title: string;
  readonly nodes: readonly DocNode[];
  readonly edges: readonly DocEdge[];
  readonly groups: readonly string[];
  readonly byId: ReadonlyMap<string, DocNode>;
}

export function buildModel(data: ClientData): Model {
  const groups: string[] = [];
  const byId = new Map<string, DocNode>();
  const nodes = data.nodes.map((node) => {
    if (!groups.includes(node.group)) groups.push(node.group);
    const doc: DocNode = { ...node, out: [], inc: [], groupIndex: groups.indexOf(node.group) };
    byId.set(node.id, doc);
    return doc;
  });
  const edges: DocEdge[] = [];
  for (const edge of data.edges) {
    const source = byId.get(edge.from);
    const target = byId.get(edge.to);
    if (!source || !target) continue;
    const docEdge: DocEdge = { ...edge, source, target };
    source.out.push(docEdge);
    target.inc.push(docEdge);
    edges.push(docEdge);
  }
  return { title: data.title, nodes, edges, groups, byId };
}

/**
 * The matched nodes plus their most relevant direct neighbours, for context.
 * Neighbours linked to several matches come first; the budget shrinks as the
 * match count grows so a broad query never redraws the whole graph.
 */
export function withNeighbours(model: Model, ids: Iterable<string>): Set<string> {
  const matches = new Set([...ids].filter((id) => model.byId.has(id)));
  const links = new Map<string, number>();
  for (const id of matches) {
    const node = model.byId.get(id)!;
    for (const other of [...node.out.map((edge) => edge.to), ...node.inc.map((edge) => edge.from)]) {
      if (!matches.has(other)) links.set(other, (links.get(other) ?? 0) + 1);
    }
  }
  const budget = matches.size >= 30 ? 0 : Math.max(12, matches.size * 2);
  const degree = (id: string): number => {
    const node = model.byId.get(id);
    return node ? node.out.length + node.inc.length : 0;
  };
  const context = [...links]
    .sort((a, b) => b[1] - a[1] || degree(b[0]) - degree(a[0]) || a[0].localeCompare(b[0]))
    .slice(0, budget)
    .map(([id]) => id);
  return new Set([...matches, ...context]);
}

export function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
