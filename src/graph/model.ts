/**
 * Internal knowledge graph — the in-memory structure kiara indexes.
 * It is derived at load time from Markdown/HTML docs or from an OKF bundle
 * (Open Knowledge Format v0.3, a directory of Markdown concepts — see
 * src/okf/). It is never written to disk: OKF is the interchange format.
 *
 * Hierarchy: root → document → heading → section → paragraph via `contains`
 * edges (a spanning tree), plus `links_to` edges between documents. Node
 * `terms` hold raw tokens — the normalization pipeline applies when the graph
 * is projected onto a search index.
 */

/** Front-matter attribute values (arrays are stored as data, not filterable). */
export type GraphAttrValue = string | number | boolean | string[];

export type GraphNode =
  | { id: string; type: "root"; label: string }
  | {
      id: string;
      type: "document";
      /** Corpus-relative POSIX path. */
      path: string;
      /** File-layer terms: raw filename + title tokens (unprocessed). */
      terms: string[];
      title?: string;
      url?: string;
      attrs?: Record<string, GraphAttrValue>;
    }
  | {
      id: string;
      type: "heading";
      /** Heading level 2–6 (H1 is the document title, not a heading node). */
      level: number;
      text: string;
      /** Raw token terms (unprocessed — the pipeline applies at projection). */
      terms: string[];
      /** Unique per document (slug + `-2`… on collision). */
      anchor?: string;
    }
  | {
      id: string;
      type: "section";
      headingId?: string;
      terms: string[];
      /**
       * Original span text — present on depth-capped graphs where the
       * section is a leaf and must carry snippet text (`--graph-depth section`).
       */
      text?: string;
    }
  | { id: string; type: "paragraph"; text: string; terms: string[] };

export type GraphEdge =
  | { from: string; to: string; type: "contains" }
  | { from: string; to: string; type: "links_to"; via: string; anchor?: string };

export interface KnowledgeGraph {
  generator: string;
  created: string;
  root: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}