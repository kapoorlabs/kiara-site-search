/**
 * Bundle projection (plan §7, D4): OKF graph → search-index.json.
 * Reads ONLY the graph — one row per hierarchy leaf (paragraph, or section
 * on depth-capped graphs); the layer fields re-create the document tree
 * inside kiara's internal index.
 */
import type { FieldSpec, SearchRowV2, SiteSearchBundleV2 } from "../types.js";
import type { PipelineMeta } from "../pipeline/normalize.js";
import type { OkfGraph, OkfNode } from "./model.js";

export interface ProjectOptions {
  /** Custom filterable front-matter fields (as declared to the CLI). */
  readonly fields?: readonly FieldSpec[];
  /** Pipeline handshake embedded in the bundle (built by `buildPipelineMeta`). */
  readonly meta?: PipelineMeta;
}

/** Separator joining crumb labels in the row's `crumbs` field. */
export const CRUMB_SEPARATOR = "\u001f";

export function bundleFromOkf(
  graph: OkfGraph,
  options: ProjectOptions = {},
): SiteSearchBundleV2 {
  const nodes = new Map<string, OkfNode>();
  for (const node of graph.nodes) nodes.set(node.id, node);

  const children = new Map<string, string[]>();
  const parentOf = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.type !== "contains") continue;
    children.set(edge.from, [...(children.get(edge.from) ?? []), edge.to]);
    parentOf.set(edge.to, edge.from);
  }

  const hasChildren = (id: string): boolean => (children.get(id)?.length ?? 0) > 0;
  const leaves = graph.nodes.filter(
    (node) => node.type !== "root" && !hasChildren(node.id),
  );

  const rows: SearchRowV2[] = [];
  for (const leaf of leaves) {
    if (leaf.type === "document") continue; // empty documents resolve links but carry no rows

    // Walk leaf → root collecting the lineage.
    const lineage: OkfNode[] = [];
    for (let cursor: string | undefined = leaf.id; cursor; cursor = parentOf.get(cursor)) {
      const node = nodes.get(cursor);
      if (!node) break;
      lineage.unshift(node);
    }
    const document = lineage.find((node) => node.type === "document");
    if (!document || document.type !== "document") continue;

    const headings = lineage.filter((node): node is Extract<OkfNode, { type: "heading" }> => node.type === "heading");
    const section = lineage.find((node) => node.type === "section");
    const anchor =
      leaf.type === "heading" ? leaf.anchor : headings[headings.length - 1]?.anchor;
    const base = document.url ?? "";

    const text =
      leaf.type === "paragraph" || leaf.type === "section"
        ? leaf.text ?? ""
        : leaf.type === "heading"
          ? leaf.text
          : "";
    const ownTerms = leaf.type === "paragraph" || leaf.type === "section" ? leaf.terms : [];
    if (!text.trim() && ownTerms.length === 0) continue;

    const row: SearchRowV2 = {
      url: anchor ? `${base}#${anchor}` : base,
      title: document.title ?? document.path,
      path: document.path,
      fileTerms: document.terms.join(" "),
      headingTerms: headings.map((heading) => heading.terms.join(" ")).join(" ").trim(),
      sectionTerms: (section && section.type === "section" ? section.terms : []).join(" "),
      paragraphTerms: ownTerms.join(" "),
      text,
      crumbs: [
        document.title ?? document.path,
        ...headings.map((heading) => heading.text),
      ].join(CRUMB_SEPARATOR),
      ...customFields(document, options.fields ?? []),
    };
    rows.push(row);
  }

  return {
    version: 2,
    fields: options.fields ?? [],
    rows,
    ...(options.meta ? { meta: options.meta } : {}),
  };
}

/** Copy declared front-matter attrs onto the row as filterable fields. */
function customFields(
  document: Extract<OkfNode, { type: "document" }>,
  fields: readonly FieldSpec[],
): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {};
  if (!document.attrs) return values;
  for (const spec of fields) {
    const value = document.attrs[spec.name.toLowerCase()];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      values[spec.name] = value;
    }
  }
  return values;
}