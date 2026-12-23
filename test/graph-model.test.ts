import { describe, expect, it } from "vitest";
import { GraphBuilder, validateGraph } from "../src/graph/graph.js";
import type { KnowledgeGraph } from "../src/graph/model.js";

function sampleGraph(): KnowledgeGraph {
  const builder = new GraphBuilder();
  const root = builder.addRoot("docs");
  const doc = builder.addDocument({
    path: "guides/payments.md",
    title: "Payments Guide",
    url: "/docs/guides/payments.html",
    terms: ["guid", "payment"],
    attrs: { description: "How payments work", version: 2, deprecated: false },
  });
  const heading = builder.addHeading({
    level: 2,
    text: "Payment Terms",
    terms: ["payment", "term"],
    anchor: "payment-terms",
  });
  const section = builder.addSection({ headingId: heading, terms: ["payment", "term", "net"] });
  const paragraph = builder.addParagraph({
    text: "Invoices are due within 30 days.",
    terms: ["invoice", "due", "dai"],
  });
  builder.addContains(root, doc);
  builder.addContains(doc, heading);
  builder.addContains(heading, section);
  builder.addContains(section, paragraph);
  builder.addLink(doc, doc, "./refunds.md", "windows"); // placeholder, replaced below
  builder.edges.pop();
  const other = builder.addDocument({ path: "guides/refunds.md", terms: ["refund"] });
  builder.addContains(root, other);
  builder.addLink(doc, other, "./refunds.md", "windows");
  return builder.build("kiara-site-search/test", "2026-12-22T20:00:00.000Z");
}

describe("GraphBuilder", () => {
  it("assigns sequential ids in insertion order", () => {
    const graph = sampleGraph();
    expect(graph.nodes.map((node) => node.id)).toEqual(["n1", "n2", "n3", "n4", "n5", "n6"]);
    expect(graph.root).toBe("n1");
  });

  it("stamps the generator", () => {
    const graph = sampleGraph();
    expect(graph.generator).toBe("kiara-site-search/test");
  });

  it("rejects a graph without a root", () => {
    const builder = new GraphBuilder();
    builder.addDocument({ path: "a.md", terms: [] });
    expect(() => builder.build("g")).toThrow(/no root node/);
  });
});

describe("validateGraph", () => {
  it("accepts a well-formed graph", () => {
    expect(validateGraph(sampleGraph())).toEqual([]);
  });

  it("reports every violation at once", () => {
    const errors = validateGraph({
      nodes: [
        { id: "n1", type: "root", label: "docs" },
        { id: "n1", type: "document", path: "a.md", terms: [] },
      ],
      edges: [{ from: "n1", to: "n9", type: "links_to", via: "x.md" }],
    });
    expect(errors).toContain('duplicate node id "n1"');
    expect(errors).toContain('edge references unknown node "n9"');
    expect(errors).toContain('links_to edges may only connect document nodes ("n1" → "n9")');
    expect(errors).toContain('"generator" must be a non-empty string');
  });

  it("requires exactly one root", () => {
    const errors = validateGraph({
      generator: "g",
      created: "2026-12-22T20:00:00.000Z",
      root: "n1",
      nodes: [{ id: "n1", type: "document", path: "a.md", terms: [] }],
      edges: [],
    });
    expect(errors).toContain('exactly one "root" node is required (found 0)');
  });

  it("requires a spanning tree", () => {
    // Hand-built invalid graph: GraphBuilder would refuse to produce it.
    const graph = {
      generator: "g",
      created: "2026-12-22T20:00:00.000Z",
      root: "n1",
      nodes: [
        { id: "n1", type: "root", label: "docs" },
        { id: "n2", type: "document", path: "a.md", terms: [] },
      ],
      edges: [
        { from: "n1", to: "n2", type: "contains" },
        { from: "n1", to: "n2", type: "contains" },
      ],
    };
    const errors = validateGraph(graph);
    expect(errors.some((error) => error.includes('has 2 "contains" parents'))).toBe(true);
    expect(errors.some((error) => error.includes("spanning tree"))).toBe(true);
  });

  it("rejects non-objects", () => {
    expect(validateGraph("nope")).toEqual(["graph must be a JSON object"]);
  });
});
