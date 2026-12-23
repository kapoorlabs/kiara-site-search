/**
 * Bundle projection (plan §7, D4): OKF graph → search-index.json.
 * Reads ONLY the graph — one row per hierarchy leaf (paragraph, or section
 * on depth-capped graphs); the layer fields re-create the document tree
 * inside kiara's internal index. Since the OKF v1.1 terms contract the
 * normalization pipeline lives HERE: node terms are raw tokens, normalized
 * per node at projection time, driven by the bundle meta.
 */
import type { FieldSpec, SearchRowV2, SiteSearchBundleV2 } from "../types.js";
import { normalizeText, readPipelineMeta, type PipelineMeta } from "../pipeline/normalize.js";
import type { OkfGraph, OkfNode } from "./model.js";

/** Graphs from these generators carry pre-normalized terms (pre-1.1 contract). */
const LEGACY_GENERATOR = /^kiara-site-search\/0\.[0-2]\./;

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
  if (LEGACY_GENERATOR.test(graph.generator)) {
    throw new Error(
      `Unsupported OKF graph: generator "${graph.generator}" predates the v1.1 terms contract ` +
        "(node terms used to be pipeline-normalized; since 0.3 they are raw tokens). " +
        "Re-run kiara-index to regenerate the OKF and the search bundle.",
    );
  }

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

  // Projection-time pipeline: OKF node terms are raw tokens, so the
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