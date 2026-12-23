/**
 * OKF — Open Knowledge Format (spec v1.1, see PIPELINE-PLAN.md §4).
 * A small JSON graph spec: docs directory → knowledge graph, with
 * `contains` edges forming a tree and `links_to` edges connecting documents.
 * Since v1.1 node `terms` hold raw tokens only — the normalization pipeline
 * applies when the graph is projected onto a search index, never here, so
 * OKF files stay human-readable and lexicon-independent.
 */

/** OKF format version this package emits and reads. */
export const OKF_VERSION = "1.1";

/** Front-matter attribute values (arrays are stored as data, not filterable in v1). */
export type OkfAttrValue = string | number | boolean | string[];

export type OkfNode =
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
      attrs?: Record<string, OkfAttrValue>;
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

export type OkfEdge =
  | { from: string; to: string; type: "contains" }
  | { from: string; to: string; type: "links_to"; via: string; anchor?: string };

export interface OkfGraph {
  okf: typeof OKF_VERSION;
  generator: string;
  created: string;
  root: string;
  nodes: OkfNode[];
  edges: OkfEdge[];
}