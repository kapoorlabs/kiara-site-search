/** Browser stand-in for the one `node:path` helper the graph builder uses. */
export function extname(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
}

// Imported by indexer.ts for its filesystem helpers, which the browser demo never calls.
const unsupported = (): never => { throw new Error("node:path is not available in the browser"); };
export const join = unsupported;
export const relative = unsupported;
export const resolve = unsupported;
export const sep = "/";
