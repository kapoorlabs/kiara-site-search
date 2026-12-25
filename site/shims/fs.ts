// The browser demo hands documents to the indexer directly; these are never called.
const unsupported = async (): Promise<never> => { throw new Error("node:fs is not available in the browser"); };
export const readFile = unsupported;
export const readdir = unsupported;
