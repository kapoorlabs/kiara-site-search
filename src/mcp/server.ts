/**
 * kiara-mcp — local MCP server exposing a Kiara knowledge-graph search.
 *
 * Startup takes a docs directory (Markdown/HTML) or an Open Knowledge Format
 * (OKF v0.3) bundle directory — auto-detected — builds an in-memory knowledge
 * graph and search index, and serves three tools over stdio:
 *   - search: top-N files, each with its matched paragraphs (best first) and
 *     the whole file content — an orchestrator agent gets the paragraph hit
 *     plus enough context to follow links to other files or sections
 *   - list_documents: every document in the graph (path, title, type,
 *     description, paragraphs)
 *   - get_document: the full text of one document
 *
 * In docs mode the server can also write the docs as an OKF bundle
 * (--okf-out <dir>). Server code never writes to stdout — stdout is the MCP
 * protocol channel; diagnostics go to stderr.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { buildGraph, GRAPH_GENERATOR, type GraphDepth } from "../graph/builder.js";
import { bundleFromGraph } from "../graph/project.js";
import { loadKnowledgeSource } from "../okf/source.js";
import { writeOkfBundle } from "../okf/writer.js";
import type { KnowledgeGraph, GraphNode } from "../graph/model.js";
import { parseStopwordFile, DEFAULT_STOPWORDS } from "../pipeline/stopwords.js";
import { parseSynonymFile, DEFAULT_SYNONYM_GROUPS } from "../pipeline/synonyms.js";
import type { SynonymGroup } from "../pipeline/synonyms.js";
import { RAW_MARKER, buildPipelineMeta } from "../pipeline/normalize.js";
import type { PipelineMeta } from "../pipeline/normalize.js";
import { createSiteSearch } from "../searcher.js";
import type { FieldSpec, ScoredSearchRowV2, SiteSearchBundleV2 } from "../types.js";

/** Server version reported during the MCP initialize handshake. */
export const MCP_SERVER_VERSION = "0.4.0";

export interface KiaraMcpOptions {
  /** Docs directory (docs mode) or an OKF v0.3 bundle directory (OKF mode). */
  readonly target: string;
  /** Stop-word list file — replaces the built-in Snowball list. */
  readonly stopwordsFile?: string | null;
  /** Synonym file — replaces the built-in WordNet-derived seed. */
  readonly synonymsFile?: string | null;
  /** Project raw tokens: skip stop-word removal, stemming and synonyms. */
  readonly normalize?: boolean;
  /** Deepest graph node: paragraph | section (default "paragraph"). */
  readonly graphDepth?: GraphDepth;
  /** Prefix for page URLs, e.g. "/docs/" (docs mode). */
  readonly baseUrl?: string;
  /** Extra structured front-matter fields (docs mode). */
  readonly fields?: readonly FieldSpec[];
  /** Write the docs as an OKF bundle to this directory (docs mode; default: off). */
  readonly okfOut?: string | null;
  /** Truncate indexed file content to this many characters (default: off). */
  readonly maxFileChars?: number;
  /** Row pool per search call (default 200; widened automatically when one file crowds out others). */
  readonly rowPool?: number;
  /** Base directory for resolving relative paths (default: process.cwd()). */
  readonly cwd?: string;
  /** Diagnostics sink (default: stderr — never stdout, the protocol channel). */
  readonly log?: (message: string) => void;
}

/** The indexed state the MCP tools operate on. */
interface KiaraIndex {
  readonly graph: KnowledgeGraph;
  readonly bundle: SiteSearchBundleV2;
  readonly searcher: ReturnType<typeof createSiteSearch>;
  /** Root directory of the docs or bundle (raw file reads). */
  readonly docsRoot: string | null;
  /** Char cap applied to file content — both indexed and returned to the LLM. */
  readonly maxFileChars?: number;
  /** Base row pool for search calls. */
  readonly rowPool?: number;
}

interface McpSearchHit {
  filename: string;
  title?: string;
  type?: string;
  description?: string;
  paragraphMatch: string[];
  fileContent: string;
}

interface McpSearchPayload {
  query: string;
  results: McpSearchHit[];
  correctedKeywords?: Record<string, string>;
}

/** Build the knowledge graph + search bundle from the startup options. */
async function buildIndex(options: KiaraMcpOptions): Promise<KiaraIndex> {
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? ((message: string) => process.stderr.write(`kiara-mcp: ${message}\n`));
  const okfOut = options.okfOut ? resolve(cwd, options.okfOut) : null;
  const source = await loadKnowledgeSource(options.target, {
    cwd,
    ...(okfOut ? { exclude: [okfOut] } : {}),
  });
  for (const warning of source.warnings) log(`warning: ${warning}`);
  const fields: readonly FieldSpec[] = options.fields ?? [];

  if (okfOut) {
    if (source.mode === "okf") {
      throw new Error(`--okf-out: "${options.target}" is already an OKF bundle`);
    }
    const written = await writeOkfBundle(source.documents, okfOut, {
      sourceDir: source.root,
      title: source.label,
    });
    for (const warning of written.warnings) log(`warning: ${warning}`);
    log(`wrote OKF bundle: ${written.conceptCount} concepts -> ${written.outDir}`);
  }

  const capped = options.maxFileChars
    ? source.documents.map((doc) =>
        doc.content.length > options.maxFileChars!
          ? { ...doc, content: doc.content.slice(0, options.maxFileChars!) }
          : doc,
      )
    : source.documents;
  // Graphs are pipeline-free: terms hold raw tokens; the normalization
  // pipeline applies at projection, driven by the meta below.
  const graph = buildGraph(capped, {
    baseUrl: options.baseUrl ?? "",
    rootLabel: source.label,
    fields,
    graphDepth: options.graphDepth ?? "paragraph",
    generator: GRAPH_GENERATOR,
  });

  const bundle = bundleFromGraph(graph, { fields, meta: buildPipelineMetaFrom(options) });
  return {
    graph,
    bundle,
    searcher: createSiteSearch(bundle),
    docsRoot: source.root,
    maxFileChars: options.maxFileChars,
    rowPool: options.rowPool,
  };
}

function buildPipelineMetaFrom(options: KiaraMcpOptions): PipelineMeta {
  if (options.normalize === false) {
    // Raw-token indexing: the meta must say "raw" so neither side runs the
    // pipeline (query normalization must stay symmetric with the index).
    return { pipeline: RAW_MARKER, stopwords: [], synonyms: [] };
  }
  return buildPipelineMeta(loadStopwords(options), loadSynonymGroups(options));
}

function loadStopwords(options: KiaraMcpOptions): readonly string[] {
  if (!options.stopwordsFile) return DEFAULT_STOPWORDS;
  try {
    return parseStopwordFile(readFileSync(resolveFile(options, options.stopwordsFile), "utf8"));
  } catch (error) {
    throw new Error(`invalid --stopwords file "${options.stopwordsFile}": ${errorMessage(error)}`);
  }
}

function loadSynonymGroups(options: KiaraMcpOptions): readonly SynonymGroup[] {
  if (!options.synonymsFile) return DEFAULT_SYNONYM_GROUPS;
  try {
    return parseSynonymFile(readFileSync(resolveFile(options, options.synonymsFile), "utf8"));
  } catch (error) {
    throw new Error(`invalid --synonyms file "${options.synonymsFile}": ${errorMessage(error)}`);
  }
}

function resolveFile(options: KiaraMcpOptions, file: string): string {
  return resolve(options.cwd ?? process.cwd(), file);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Default row pool per search call: enough rows to group dozens of files. */
const DEFAULT_ROW_POOL = 200;

/** Files grouped from search rows, in best-first order, before content reads. */
interface GroupedFileHit {
  path: string;
  paragraphs: string[];
}

/** Group v2 search rows by file, keeping the searcher's best-first order. */
function groupByFile(rows: readonly ScoredSearchRowV2[]): GroupedFileHit[] {
  const byFile = new Map<string, GroupedFileHit>();
  for (const row of rows) {
    const hit = byFile.get(row.path);
    if (hit) hit.paragraphs.push(row.text);
    else byFile.set(row.path, { path: row.path, paragraphs: [row.text] });
  }
  return [...byFile.values()];
}

/** Group search rows by file: matched paragraphs best-first + full file content. */
async function runSearch(
  index: KiaraIndex,
  query: string,
  limit: number,
): Promise<McpSearchPayload> {
  const pool = index.rowPool ?? DEFAULT_ROW_POOL;
  let outcome = await index.searcher.search(query, { limit: pool });
  if (outcome.error) throw outcome.error;

  // The server only ever projects v2 bundles (bundleFromGraph), so rows are v2.
  let rows = outcome.results as readonly ScoredSearchRowV2[];
  let hits = groupByFile(rows);

  // A saturated pool can fill with one huge file's paragraphs and starve the
  // requested file count — widen the pool once in that pathological case.
  if (hits.length < limit && rows.length >= pool) {
    const retry = await index.searcher.search(query, { limit: pool * 4 });
    if (!retry.error) {
      const retryRows = retry.results as readonly ScoredSearchRowV2[];
      if (retryRows.length > rows.length) {
        rows = retryRows;
        hits = groupByFile(rows);
      }
    }
  }

  const payload: McpSearchPayload = {
    query,
    results: hits.slice(0, limit).map((hit) => ({
      filename: hit.path,
      ...documentFacts(index.graph, hit.path),
      paragraphMatch: hit.paragraphs,
      fileContent: fileContentFor(index, hit.path),
    })),
  };
  if (Object.keys(outcome.correctedKeywords).length > 0) {
    payload.correctedKeywords = { ...outcome.correctedKeywords };
  }
  return payload;
}

/** Title, OKF `type` and `description` of a document, when known. */
function documentFacts(
  graph: KnowledgeGraph,
  path: string,
): { title?: string; type?: string; description?: string } {
  const node = graph.nodes.find((candidate) => isNodeType(candidate, "document") && candidate.path === path);
  if (!node || !isNodeType(node, "document")) return {};
  const attr = (key: string) => {
    const value = node.attrs?.[key];
    return typeof value === "string" && value.trim() ? value : undefined;
  };
  const type = attr("type");
  const description = attr("description");
  return {
    ...(node.title ? { title: node.title } : {}),
    ...(type ? { type } : {}),
    ...(description ? { description } : {}),
  };
}

/**
 * Full content of an indexed document: the file on disk (original doc or
 * OKF concept, front matter included), or a reconstruction from the graph
 * when the file is gone. Disk reads honor the maxFileChars cap — the
 * graph was built from capped content, so reconstructions are bounded too.
 */
function fileContentFor(index: KiaraIndex, path: string): string {
  if (index.docsRoot && isInsideDocsRoot(index.docsRoot, path)) {
    try {
      return capContent(index, readFileSync(resolve(index.docsRoot, path), "utf8"));
    } catch {
      // Deleted after indexing — fall through to the graph reconstruction.
    }
  }
  return reconstructFromGraph(index.graph, path);
}

/** Strict variant for get_document: fails loudly for unknown documents. */
function readDocumentContent(index: KiaraIndex, path: string): string {
  if (!hasDocument(index.graph, path)) {
    throw new Error(`document not found: "${path}" — call list_documents for available paths`);
  }
  if (index.docsRoot && isInsideDocsRoot(index.docsRoot, path)) {
    const resolved = resolve(index.docsRoot, path);
    if (existsSync(resolved) && statSync(resolved).isFile()) {
      return capContent(index, readFileSync(resolved, "utf8"));
    }
  }
  return reconstructFromGraph(index.graph, path);
}

function capContent(index: KiaraIndex, content: string): string {
  return index.maxFileChars && content.length > index.maxFileChars
    ? content.slice(0, index.maxFileChars)
    : content;
}

function isInsideDocsRoot(docsRoot: string, path: string): boolean {
  const resolved = resolve(docsRoot, path);
  return resolved.startsWith(docsRoot + sep);
}

function hasDocument(graph: KnowledgeGraph, path: string): boolean {
  return graph.nodes.some((node) => node.type === "document" && node.path === path);
}

function isNodeType<K extends GraphNode["type"]>(
  node: GraphNode,
  type: K,
): node is Extract<GraphNode, { type: K }> {
  return node.type === type;
}

/** Rebuild a readable document from the graph (headings + content). */
function reconstructFromGraph(graph: KnowledgeGraph, path: string): string {
  const document = graph.nodes.find((node) => isNodeType(node, "document") && node.path === path);
  if (!document || !isNodeType(document, "document")) return "";

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const children = containsChildren(graph);
  const parts: string[] = [];
  const walk = (id: string): void => {
    for (const childId of children.get(id) ?? []) {
      const node = byId.get(childId);
      if (!node) continue;
      if (isNodeType(node, "heading")) parts.push(node.text);
      else if (isNodeType(node, "paragraph")) parts.push(node.text);
      else if (isNodeType(node, "section")) {
        if ((children.get(childId)?.length ?? 0) === 0) parts.push(node.text ?? "");
        else walk(childId);
      }
    }
  };
  walk(document.id);
  return parts.filter((part) => part.trim().length > 0).join("\n\n");
}

/** All documents in the graph, with their paragraph texts in reading order. */
function listDocuments(
  graph: KnowledgeGraph,
): Array<{ path: string; title: string; type?: string; description?: string; url?: string; paragraphs: string[] }> {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const children = containsChildren(graph);
  const collectParagraphs = (id: string): string[] => {
    const paragraphs: string[] = [];
    for (const childId of children.get(id) ?? []) {
      const node = byId.get(childId);
      if (!node) continue;
      if (isNodeType(node, "paragraph")) paragraphs.push(node.text);
      else if (isNodeType(node, "section")) {
        // Depth-capped graphs end at leaf sections that carry span text.
        if ((children.get(childId)?.length ?? 0) === 0) {
          if (node.text) paragraphs.push(node.text);
        } else paragraphs.push(...collectParagraphs(childId));
      } else paragraphs.push(...collectParagraphs(childId));
    }
    return paragraphs;
  };
  return graph.nodes
    .filter((node) => isNodeType(node, "document"))
    .map((node) => {
      if (!isNodeType(node, "document")) return null;
      const { type, description } = documentFacts(graph, node.path);
      return {
        path: node.path,
        title: node.title ?? node.path,
        ...(type ? { type } : {}),
        ...(description ? { description } : {}),
        ...(node.url ? { url: node.url } : {}),
        paragraphs: collectParagraphs(node.id),
      };
    })
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null);
}

function containsChildren(graph: KnowledgeGraph): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.type !== "contains") continue;
    children.set(edge.from, [...(children.get(edge.from) ?? []), edge.to]);
  }
  return children;
}

function errorResult(error: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: `Error: ${errorMessage(error)}` }],
    isError: true,
  };
}

/**
 * Create the MCP server (tools registered, not yet connected). Startup
 * indexing failures throw — the CLI entry maps them to stderr + exit 1.
 */
export async function createKiaraMcpServer(options: KiaraMcpOptions): Promise<McpServer> {
  const index = await buildIndex(options);
  const server = new McpServer({ name: "kiara-mcp", version: MCP_SERVER_VERSION });

  server.registerTool(
    "search",
    {
      title: "Kiara keyword search",
      description:
        "Search the Kiara knowledge graph with typo- and synonym-forgiving keyword matching. " +
        "Returns the top files: each hit lists the matched paragraphs (best first) plus the " +
        "whole file content, so an agent can read the context and follow links to other files.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .describe("Free-text query; normalized with the same pipeline used at indexing."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(5)
          .describe("Maximum distinct files to return (1-20, default 5)."),
      },
    },
    async ({ query, limit }) => {
      try {
        const payload = await runSearch(index, query, limit);
        return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "list_documents",
    {
      title: "List indexed documents",
      description:
        "List every document in the Kiara knowledge graph with its path, title, OKF type and " +
        "description (when present) and paragraph texts.",
      inputSchema: {},
    },
    async () => {
      try {
        const payload = { documents: listDocuments(index.graph) };
        return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_document",
    {
      title: "Get document content",
      description:
        "Return the full text of one indexed document by its path (as listed by " +
        "list_documents or search results).",
      inputSchema: {
        path: z
          .string()
          .trim()
          .min(1)
          .describe("Corpus-relative document path, e.g. guides/payments.md"),
      },
    },
    async ({ path }) => {
      try {
        const fileContent = readDocumentContent(index, path);
        const payload = { filename: path, fileContent };
        return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}

/** Connect the server to stdio (the MCP protocol channel). */
export async function startMcpServer(options: KiaraMcpOptions): Promise<void> {
  const server = await createKiaraMcpServer(options);
  await server.connect(new StdioServerTransport());
}