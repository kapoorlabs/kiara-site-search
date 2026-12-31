import { describe, expect, it } from "vitest";
import { DEMO_MAP_MAX_AGE, parseDemoMap } from "../src/viz/client/demo-map.js";

const now = 1_000_000_000;
const snapshot = {
  version: 1,
  createdAt: now,
  query: "network policy",
  matches: ["tasks/network.md"],
  nodes: [
    { id: "tasks/network.md", title: "Network", group: "tasks", html: "<h1>Network</h1>" },
    { id: "concepts/policy.md", title: "Policy", group: "concepts", html: "<h1>Policy</h1>" },
  ],
  edges: [{ from: "tasks/network.md", to: "concepts/policy.md" }],
};

describe("demo search map transfer", () => {
  it("preserves the query, selected results, context and links", () => {
    expect(parseDemoMap(JSON.stringify(snapshot), now)).toEqual(snapshot);
  });

  it("rejects expired snapshots and references to missing nodes", () => {
    expect(() => parseDemoMap(JSON.stringify(snapshot), now + DEMO_MAP_MAX_AGE + 1)).toThrow();
    expect(() => parseDemoMap(JSON.stringify({ ...snapshot, matches: ["missing.md"] }), now)).toThrow();
    expect(() => parseDemoMap(JSON.stringify({ ...snapshot, edges: [{ from: "missing.md", to: "concepts/policy.md" }] }), now)).toThrow();
  });
});
