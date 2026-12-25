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

/** Every filter the viewer can apply; all optional, all compose (AND). */
export interface Filters {
  /** Search matches; the shown set is these plus `withNeighbours` context. */
  readonly search?: ReadonlySet<string> | null;
  readonly hiddenGroups?: ReadonlySet<string>;
  readonly linkedOnly?: boolean;
  /** Keep only files with at least this many links (in + out). */
  readonly minLinks?: number;
  /** Keep only this file and files within `hops` links of it (either direction). */
  readonly focus?: { readonly id: string; readonly hops: number } | null;
  /** Front-matter field and the accepted values. */
  readonly field?: { readonly name: string; readonly values: ReadonlySet<string> } | null;
  /** Keep only files whose `updated` date is on or after this `YYYY-MM-DD`. */
  readonly changedSince?: string | null;
  readonly brokenOnly?: boolean;
}

export function degreeOf(node: DocNode): number {
  return node.out.length + node.inc.length;
}

/** `id` plus every file within `hops` links of it, following links both ways. */
export function neighbourhood(model: Model, id: string, hops: number): Set<string> {
  const seen = new Set<string>();
  if (!model.byId.has(id)) return seen;
  seen.add(id);
  let frontier = [id];
  for (let step = 0; step < hops && frontier.length > 0; step++) {
    const next: string[] = [];
    for (const current of frontier) {
      const node = model.byId.get(current)!;
      for (const other of [...node.out.map((edge) => edge.to), ...node.inc.map((edge) => edge.from)]) {
        if (!seen.has(other)) {
          seen.add(other);
          next.push(other);
        }
      }
    }
    frontier = next;
  }
  return seen;
}

/** Values of a front-matter field, split on ", " (arrays are joined that way). */
export function fieldValues(node: ClientNode, name: string): string[] {
  const raw = node.meta?.[name];
  if (!raw) return [];
  return raw
    .split(", ")
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Ids passing every active filter, or `null` when nothing narrows the graph. */
export function visibleIds(model: Model, filters: Filters): Set<string> | null {
  const minLinks = filters.minLinks ?? 0;
  const active =
    Boolean(filters.search) ||
    (filters.hiddenGroups?.size ?? 0) > 0 ||
    Boolean(filters.linkedOnly) ||
    minLinks > 0 ||
    Boolean(filters.focus) ||
    Boolean(filters.field && filters.field.values.size > 0) ||
    Boolean(filters.changedSince) ||
    Boolean(filters.brokenOnly);
  if (!active) return null;
  const base = filters.search ? withNeighbours(model, filters.search) : null;
  const near = filters.focus ? neighbourhood(model, filters.focus.id, filters.focus.hops) : null;
  const field = filters.field && filters.field.values.size > 0 ? filters.field : null;
  const visible = new Set<string>();
  for (const node of model.nodes) {
    if (base && !base.has(node.id)) continue;
    if (near && !near.has(node.id)) continue;
    if (filters.hiddenGroups?.has(node.group)) continue;
    const degree = degreeOf(node);
    if (filters.linkedOnly && degree === 0) continue;
    if (degree < minLinks) continue;
    if (field && !fieldValues(node, field.name).some((value) => field.values.has(value))) continue;
    if (filters.changedSince && !(node.updated && node.updated >= filters.changedSince)) continue;
    if (filters.brokenOnly && !(node.broken && node.broken.length > 0)) continue;
    visible.add(node.id);
  }
  return visible;
}

export interface FieldFacet {
  readonly name: string;
  /** Values with file counts, most common first. */
  readonly values: readonly (readonly [string, number])[];
}

/** What the data can be filtered by — the viewer hides controls with nothing to offer. */
export interface Facets {
  readonly maxLinks: number;
  readonly fields: readonly FieldFacet[];
  /** Newest `updated` date, or null when dates are missing or all identical. */
  readonly newest: string | null;
  readonly brokenFiles: number;
}

const SKIP_FIELDS = new Set(["title", "description", "summary", "weight", "date", "id", "slug", "aliases"]);

export function filterFacets(model: Model): Facets {
  let maxLinks = 0;
  let brokenFiles = 0;
  const dates = new Set<string>();
  const counts = new Map<string, Map<string, number>>();
  const present = new Map<string, number>();
  for (const node of model.nodes) {
    maxLinks = Math.max(maxLinks, degreeOf(node));
    if (node.broken && node.broken.length > 0) brokenFiles++;
    if (node.updated) dates.add(node.updated);
    for (const name of Object.keys(node.meta ?? {})) {
      if (SKIP_FIELDS.has(name.toLowerCase())) continue;
      const values = fieldValues(node, name);
      if (values.length === 0) continue;
      present.set(name, (present.get(name) ?? 0) + 1);
      const map = counts.get(name) ?? new Map<string, number>();
      for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
      counts.set(name, map);
    }
  }
  const minPresent = Math.max(2, Math.ceil(model.nodes.length * 0.05));
  const fields: FieldFacet[] = [];
  for (const [name, map] of counts) {
    if ((present.get(name) ?? 0) < minPresent) continue;
    if (map.size < 2 || map.size > 30) continue;
    const values = [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    // A field whose values are nearly all unique (e.g. reviewers lists) is not a category.
    if (values[0][1] < 2) continue;
    fields.push({ name, values });
  }
  fields.sort((a, b) => (present.get(b.name) ?? 0) - (present.get(a.name) ?? 0) || a.name.localeCompare(b.name));
  const sorted = [...dates].sort();
  return { maxLinks, fields, newest: sorted.length > 1 ? sorted[sorted.length - 1] : null, brokenFiles };
}

/** `YYYY-MM-DD` that is `days` before `newest` (also `YYYY-MM-DD`). */
export function daysBefore(newest: string, days: number): string {
  const date = new Date(`${newest}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
