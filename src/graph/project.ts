/**
 * Bundle projection (plan §7, D4): knowledge graph → search-index.json.
 * Reads ONLY the graph — one row per hierarchy leaf (paragraph, or section
 * on depth-capped graphs); the layer fields re-create the document tree
 * inside kiara's internal index. The normalization pipeline lives HERE:
 * node terms are raw tokens, normalized per node at projection time, driven
 * by the bundle meta — source docs and OKF bundles stay human-readable.
 */
import type { FieldSpec, SearchRowV2, SiteSearchBundleV2 } from "../types.js";
import { normalizeText, readPipelineMeta, type PipelineMeta } from "../pipeline/normalize.js";
import type { KnowledgeGraph, GraphNode } from "./model.js";

export interface ProjectOptions {
  /** Custom filterable front-matter fields (as declared to the CLI). */
  readonly fields?: readonly FieldSpec[];
  /** Pipeline handshake embedded in the bundle (built by `buildPipelineMeta`). */
  readonly meta?: PipelineMeta;
}

/** Separator joining crumb labels in the row's `crumbs` field. */
export const CRUMB_SEPARATOR = "\u001f";

export function bundleFromGraph(
  graph: KnowledgeGraph,
  options: ProjectOptions = {},
): SiteSearchBundleV2 {
  const nodes = new Map<string, GraphNode>();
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

  // Projection-time pipeline: graph node terms are raw tokens, so the
  // normalization pipeline (stop-words → stem → synonyms) applies HERE,
  // per node, driven by the bundle meta. Without meta the built-in default
  // lexicons apply; raw meta uses the stored terms verbatim.
  const pipeline = options.meta ? readPipelineMeta(options.meta) : null;
  const termsOf = (rawTerms: readonly string[]): string[] => {
    if (pipeline?.mode === "raw") return [...rawTerms];
    return normalizeText(
      rawTerms.join(" "),
      pipeline ? { stopwords: pipeline.stopwords, synonyms: pipeline.synonyms } : {},
    ).terms;
  };

  const rows: SearchRowV2[] = [];
  for (const leaf of leaves) {
    if (leaf.type === "document") continue; // empty documents resolve links but carry no rows

    // Walk leaf → root collecting the lineage.
    const lineage: GraphNode[] = [];
    for (let cursor: string | undefined = leaf.id; cursor; cursor = parentOf.get(cursor)) {
      const node = nodes.get(cursor);
      if (!node) break;
      lineage.unshift(node);
    }
    const document = lineage.find((node) => node.type === "document");
    if (!document || document.type !== "document") continue;

    const headings = lineage.filter((node): node is Extract<GraphNode, { type: "heading" }> => node.type === "heading");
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
    const ownTerms = leaf.type === "paragraph" || leaf.type === "section" ? termsOf(leaf.terms) : [];
    if (!text.trim() && ownTerms.length === 0) continue;

    const row: SearchRowV2 = {
      url: anchor ? `${base}#${anchor}` : base,
      title: document.title ?? document.path,
      path: document.path,
      fileTerms: termsOf(document.terms).join(" "),
      headingTerms: headings.map((heading) => termsOf(heading.terms).join(" ")).join(" ").trim(),
      sectionTerms: termsOf(section && section.type === "section" ? section.terms : []).join(" "),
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
  document: Extract<GraphNode, { type: "document" }>,
  fields: readonly FieldSpec[],
): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {};
  if (!document.attrs) return values;
  const byLowerKey = new Map(
    Object.entries(document.attrs).map(([key, value]) => [key.toLowerCase(), value]),
  );
  for (const spec of fields) {
    const value = byLowerKey.get(spec.name.toLowerCase());
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      values[spec.name] = value;
    }
  }
  return values;
}