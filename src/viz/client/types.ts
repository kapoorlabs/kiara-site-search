/** Shapes shared by the page builder (Node) and the browser client. */
export interface ClientNode {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly format: "markdown" | "html";
  readonly meta: Readonly<Record<string, string>>;
  readonly html: string;
  readonly base?: string;
  readonly diagrams?: boolean;
}

export interface ClientEdge {
  readonly from: string;
  readonly to: string;
  readonly labels: readonly string[];
}

export interface ClientData {
  readonly title: string;
  readonly nodes: readonly ClientNode[];
  readonly edges: readonly ClientEdge[];
  /** Kiara search bundle (v2) over the same documents; absent in old pages. */
  readonly search?: unknown;
}
