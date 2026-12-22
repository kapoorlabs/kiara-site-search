import { describe, expect, it } from "vitest";
import {
  OkfBuilder,
  readOkf,
  serializeOkf,
  validateOkf,
} from "../src/graph/okf.js";
import type { OkfGraph } from "../src/graph/model.js";

function sampleGraph(): OkfGraph {
  const builder = new OkfBuilder();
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

describe("OkfBuilder", () => {
  it("assigns sequential ids in insertion order", () => {
    const graph = sampleGraph();
    expect(graph.nodes.map((node) => node.id)).toEqual(["n1", "n2", "n3", "n4", "n5", "n6"]);
    expect(graph.root).toBe("n1");
  });

  it("emits the OKF version and generator", () => {
    const graph = sampleGraph();
    expect(graph.okf).toBe("1.0");
    expect(graph.generator).toBe("kiara-site-search/test");
  });

  it("rejects a graph without a root", () => {
    const builder = new OkfBuilder();
    builder.addDocument({ path: "a.md", terms: [] });
    expect(() => builder.build("g")).toThrow(/no root node/);
  });
});

describe("validateOkf", () => {
  it("accepts a well-formed graph", () => {
    expect(validateOkf(sampleGraph())).toEqual([]);
  });

  it("reports every violation at once", () => {
    const errors = validateOkf({
      okf: "2.0",
      nodes: [
        { id: "n1", type: "root", label: "docs" },
        { id: "n1", type: "document", path: "a.md", terms: [] },
      ],
      edges: [{ from: "n1", to: "n9", type: "links_to", via: "x.md" }],
    });
    expect(errors).toContain('unsupported OKF major version "2.0" (this reader supports 1.x)');
    expect(errors).toContain('duplicate node id "n1"');
    expect(errors).toContain('edge references unknown node "n9"');
    expect(errors).toContain('links_to edges may only connect document nodes ("n1" → "n9")');
    expect(errors).toContain('"generator" must be a non-empty string');
  });

  it("requires exactly one root", () => {
    const errors = validateOkf({
      okf: "1.0",
      generator: "g",
      created: "2026-12-22T20:00:00.000Z",
      root: "n1",
      nodes: [{ id: "n1", type: "document", path: "a.md", terms: [] }],
      edges: [],
    });
    expect(errors).toContain('exactly one "root" node is required (found 0)');
  });

  it("requires a spanning tree", () => {
    // Hand-built invalid graph: OkfBuilder would refuse to produce it.
    const graph = {
      okf: "1.0",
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
    const errors = validateOkf(graph);
    expect(errors.some((error) => error.includes('has 2 "contains" parents'))).toBe(true);
    expect(errors.some((error) => error.includes("spanning tree"))).toBe(true);
  });

  it("rejects non-objects", () => {
    expect(validateOkf("nope")).toEqual(["graph must be a JSON object"]);
  });
});

describe("serializeOkf / readOkf", () => {
  it("round-trips identity", () => {
    const graph = sampleGraph();
    const restored = readOkf(serializeOkf(graph));
    expect(restored).toEqual(graph);
  });

  it("is byte-stable", () => {
    const graph = sampleGraph();
    expect(serializeOkf(graph)).toBe(serializeOkf(graph));
    expect(serializeOkf(graph)).toMatch(/\n$/);
  });

  it("throws on unparseable JSON", () => {
    expect(() => readOkf("{not json")).toThrow(/not parseable JSON/);
  });

  it("throws on unsupported major versions", () => {
    expect(() => readOkf('{"okf":"2.0"}')).toThrow(/Unsupported OKF version "2\.0"/);
  });

  it("lists all validation failures", () => {
    try {
      readOkf('{"okf":"1.0","nodes":[],"edges":[],"root":"n1","generator":"g","created":"nope"}');
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('"root" must reference the root node');
      expect(message).toContain('"created" must be an ISO 8601 timestamp');
    }
  });

  it("accepts an already-parsed graph", () => {
    expect(readOkf(sampleGraph()).nodes.length).toBeGreaterThan(0);
  });
});