export const DEMO_MAP_PREFIX = "kiara-site-search-map:";
export const DEMO_MAP_MAX_AGE = 24 * 60 * 60 * 1000;

export interface DemoMapSnapshot {
  version: 1;
  createdAt: number;
  query: string;
  matches: string[];
  search?: unknown;
  nodes: { id: string; title: string; group: string; html: string }[];
  edges: { from: string; to: string }[];
}

export function parseDemoMap(raw: string, now = Date.now()): DemoMapSnapshot {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object") throw new Error("Invalid search map.");
  const map = value as Partial<DemoMapSnapshot>;
  if (
    map.version !== 1 || typeof map.createdAt !== "number" || !Number.isFinite(map.createdAt) ||
    map.createdAt > now || now - map.createdAt > DEMO_MAP_MAX_AGE ||
    typeof map.query !== "string" || !Array.isArray(map.matches) || !map.matches.every((id) => typeof id === "string") ||
    !Array.isArray(map.nodes) || !map.nodes.every((n) => n && typeof n.id === "string" &&
      typeof n.title === "string" && typeof n.group === "string" && typeof n.html === "string") ||
    !Array.isArray(map.edges) || !map.edges.every((e) => e && typeof e.from === "string" && typeof e.to === "string")
  ) throw new Error("Invalid or expired search map.");
  const ids = new Set(map.nodes.map((n) => n.id));
  if (ids.size !== map.nodes.length || !map.matches.every((id) => ids.has(id)) ||
      !map.edges.every((e) => ids.has(e.from) && ids.has(e.to))) throw new Error("Incomplete search map.");
  return map as DemoMapSnapshot;
}
