/**
 * kiara-mcp — local MCP server exposing a Kiara knowledge-graph search.
 *
 * Startup takes a docs directory (Markdown/HTML) or an Open Knowledge Format
 * (OKF v0.3) bundle directory — auto-detected — builds an in-memory knowledge
 * graph and search index, and serves four tools over stdio:
 *   - search: top-N files ranked by relevance, each with its best matching
 *     paragraphs and their start lines (whole files only with content: "full")
 *   - list_documents: one page of documents (path, title, type, description;
 *     paragraphs on request)
 *   - get_document: the text of one document, or a line range
 *   - refresh_index: re-read the docs from disk and rebuild the index
 *
 * In docs mode the server can also write the docs as an OKF bundle
 * (--okf-out <dir>). Server code never writes to stdout — stdout is the MCP
 * protocol channel; diagnostics go to stderr.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { buildGraph, documentParagraphs, GRAPH_GENERATOR, type GraphDepth } from "../graph/builder.js";
import { bundleFromGraph } from "../graph/project.js";
import { loadKnowledgeSource } from "../okf/source.js";
import { writeOkfBundle } from "../okf/writer.js";
import type { KnowledgeGraph, GraphNode } from "../graph/model.js";
import { parseStopwordFile, DEFAULT_STOPWORDS } from "../pipeline/stopwords.js";
import { parseSynonymFile, DEFAULT_SYNONYM_GROUPS } from "../pipeline/synonyms.js";
import type { SynonymGroup } from "../pipeline/synonyms.js";
import { RAW_MARKER, buildPipelineMeta } from "../pipeline/normalize.js";
import type { PipelineMeta } from "../pipeline/normalize.js";
import { createFileRanker, type FileRanker } from "../ranker.js";
import { fuseScores, isQuestionLike } from "../fusion.js";
import { createSemanticIndex, defaultSemanticCacheDir, loadTransformersEmbedder, type Embedder, type SemanticIndex } from "../semantic.js";
import type { FieldSpec, SiteSearchBundleV2 } from "../types.js";
import { VERSION } from "../version.js";

/** Server version reported during the MCP initialize handshake. */
export const MCP_SERVER_VERSION: string = VERSION;

export interface KiaraMcpOptions {
  /** Docs directory (docs mode) or an OKF v0.3 bundle directory (OKF mode). */
  readonly target: string;
  /** Stop-word list file — replaces the built-in Snowball list. */
  readonly stopwordsFile?: string | null;
  /** Synonym file — replaces the built-in WordNet-derived seed. */
  readonly synonymsFile?: string | null;
  /** Project raw tokens: skip stop-word removal, stemming and synonyms. */
  readonly normalize?: boolean;
  /**
   * Deepest graph node: section | paragraph (default "section"). File ranking is the same either way;
   * section depth uses about half the memory, and passages are still cut per paragraph.
   */
  readonly graphDepth?: GraphDepth;
  /** Prefix for page URLs, e.g. "/docs/" (docs mode). */
  readonly baseUrl?: string;
  /** Files or folders to skip, relative to the docs directory (docs mode). */
  readonly exclude?: readonly string[];
  /** Extra structured front-matter fields (docs mode). */
  readonly fields?: readonly FieldSpec[];
  /** Write the docs as an OKF bundle to this directory (docs mode; default: off). */
  readonly okfOut?: string | null;
  /** Truncate indexed file content to this many characters (default: off). */
  readonly maxFileChars?: number;
  /** Row pool per search call (default 200; widened automatically when one file crowds out others). */
  readonly rowPool?: number;
  /** Re-rank question-like queries with a local embedding model (default true; needs the optional @huggingface/transformers). */
  readonly semantic?: boolean;
  /** Directory for cached chunk vectors (default ~/.cache/kiara-mcp). */
  readonly semanticCacheDir?: string;
  /** Wait for all chunk vectors before serving (default false: embed in the background, lexical until ready). */
  readonly waitForSemantic?: boolean;
  /** Custom embedder (tests / other models). Overrides the built-in transformers.js model. */
  readonly embedder?: Embedder;
  /** Base directory for resolving relative paths (default: process.cwd()). */
  readonly cwd?: string;
  /** Diagnostics sink (default: stderr — never stdout, the protocol channel). */
  readonly log?: (message: string) => void;
}

/** The indexed state the MCP tools operate on. */
interface KiaraIndex {
  readonly graph: KnowledgeGraph;
  readonly bundle: SiteSearchBundleV2;
  readonly ranker: FileRanker;
  readonly semantic: SemanticIndex | null;
  /** Indexed documents, after `maxFileChars` is applied and MDX import and export blocks are blanked. */
  readonly documents: readonly { readonly path: string; readonly content: string }[];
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
  /** Best matching paragraphs, best first (capped to ~700 chars each). */
  paragraphMatch: string[];
  /** 1-based start line of each paragraphMatch entry in the file (null when unknown). */
  matchLines: (number | null)[];
  /** Whole file — only when the caller asks for content: "full". */
  fileContent?: string;
}

interface McpSearchPayload {
  query: string;
  results: McpSearchHit[];
  correctedKeywords?: Record<string, string>;
}

/** What a refresh changed, compared with the previous index. */
interface RefreshSummary {
  documents: number;
  added: number;
  updated: number;
  removed: number;
}

interface BuildContext {
  /** Loads the built-in embedder once per server. */
  readonly loadEmbedder: () => Promise<Embedder | null>;
  /** The index being replaced, or null at startup. */
  readonly previous: KiaraIndex | null;
}

/** Build the knowledge graph + search bundle from the startup options. */
async function buildIndex(options: KiaraMcpOptions, context: BuildContext): Promise<KiaraIndex> {
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? ((message: string) => process.stderr.write(`kiara-mcp: ${message}\n`));
  const okfOut = options.okfOut ? resolve(cwd, options.okfOut) : null;
  const source = await loadKnowledgeSource(options.target, {
    cwd,
    ...(okfOut ? { exclude: [okfOut] } : {}),
    excludeFromRoot: options.exclude,
  });
  for (const warning of source.warnings) log(`warning: ${warning}`);
  const fields: readonly FieldSpec[] = options.fields ?? [];

  if (okfOut) {
    if (source.mode === "okf") {
      throw new Error(`--okf-out: "${options.target}" is already an OKF bundle`);
    }
    if (context.previous === null) {
      const written = await writeOkfBundle(source.documents, okfOut, {
        sourceDir: source.root,
        title: source.label,
      });
      for (const warning of written.warnings) log(`warning: ${warning}`);
      log(`wrote OKF bundle: ${written.conceptCount} concepts -> ${written.outDir}`);
    }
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
  const graphDepth = options.graphDepth ?? "section";
  const graph = buildGraph(capped, {
    baseUrl: options.baseUrl ?? "",
    rootLabel: source.label,
    fields,
    graphDepth,
    generator: GRAPH_GENERATOR,
  });

  const bundle = bundleFromGraph(graph, { fields, meta: buildPipelineMetaFrom(options) });
  const semanticPending = buildSemantic(options, capped, source.root ?? resolve(cwd, options.target), log, context);
  const byPath = new Map(capped.map((doc) => [doc.path, doc]));
  const ranker = createFileRanker(bundle, {
    documents: capped,
    ...(graphDepth === "section"
      ? { paragraphs: (path: string) => { const doc = byPath.get(path); return doc ? documentParagraphs(doc) : null; } }
      : {}),
  });
  const semantic = await semanticPending;
  return {
    graph,
    bundle,
    ranker,
    semantic,
    documents: capped,
    docsRoot: source.root,
    maxFileChars: options.maxFileChars,
    rowPool: options.rowPool,
  };
}

async function buildSemantic(
  options: KiaraMcpOptions,
  documents: readonly { readonly path: string; readonly content: string }[],
  root: string,
  log: (message: string) => void,
  context: BuildContext,
): Promise<SemanticIndex | null> {
  if (options.semantic === false) return null;
  const embed = options.embedder ?? (await context.loadEmbedder());
  if (!embed) {
    log("semantic re-ranking off (optional dependency @huggingface/transformers not installed)");
    return null;
  }
  const dir = options.semanticCacheDir
    ? resolve(options.cwd ?? process.cwd(), options.semanticCacheDir)
    : defaultSemanticCacheDir();
  const id = createHash("sha1").update(root).digest("hex").slice(0, 16);
  const semantic = await createSemanticIndex(documents, {
    embed,
    cacheFile: options.embedder ? null : join(dir, id),
    seed: context.previous?.semantic?.vectors(),
    log,
  });
  if (options.waitForSemantic) await semantic.whenReady;
  return semantic;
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

/** Rank files with the Kiara file ranker: best passages (+ whole files when `full`). */
async function runSearch(
  index: KiaraIndex,
  query: string,
  limit: number,
  full: boolean,
): Promise<McpSearchPayload> {
  const semantic = index.semantic;
  const outcome =
    semantic?.ready && isQuestionLike(query)
      ? await index.ranker.rankWith(query, limit, async (pool, { correctedQuery }) => {
          const cosine = await semantic.cosineByFile(correctedQuery, pool.map((p) => p.path));
          return cosine && fuseScores(pool, cosine);
        })
      : index.ranker.rank(query, limit);
  const payload: McpSearchPayload = {
    query,
    results: outcome.files.map((hit) => ({
      filename: hit.path,
      ...documentFacts(index.graph, hit.path),
      paragraphMatch: hit.passages.map((p) => p.text),
      matchLines: hit.passages.map((p) => p.line),
      ...(full ? { fileContent: fileContentFor(index, hit.path) } : {}),
    })),
  };
  if (Object.keys(outcome.correctedKeywords).length > 0) {
    payload.correctedKeywords = { ...outcome.correctedKeywords };
  }
  return payload;
}

const documentNodeCache = new WeakMap<KnowledgeGraph, Map<string, KnowledgeGraph["nodes"][number]>>();

function documentNode(graph: KnowledgeGraph, path: string) {
  let byPath = documentNodeCache.get(graph);
  if (!byPath) {
    byPath = new Map();
    for (const candidate of graph.nodes) {
      if (isNodeType(candidate, "document") && !byPath.has(candidate.path)) byPath.set(candidate.path, candidate);
    }
    documentNodeCache.set(graph, byPath);
  }
  return byPath.get(path);
}

/** Title, OKF `type` and `description` of a document, when known. */
function documentFacts(
  graph: KnowledgeGraph,
  path: string,
): { title?: string; type?: string; description?: string } {
  const node = documentNode(graph, path);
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
 * OKF concept, front matter included), or the indexed text when the file is
 * gone. Disk reads honor the maxFileChars cap — the graph was built from
 * capped content, so indexed text is bounded too.
 */
function fileContentFor(index: KiaraIndex, path: string): string {
  if (index.docsRoot && isInsideDocsRoot(index.docsRoot, path)) {
    try {
      return capContent(index, readFileSync(resolve(index.docsRoot, path), "utf8"));
    } catch {
      // Deleted after indexing — fall through to the indexed text.
    }
  }
  return indexedContent(index, path);
}

/** Strict variant for get_document: fails loudly for unknown documents. */
function readDocumentContent(index: KiaraIndex, path: string): string {
  if (!hasDocument(index.graph, path)) {
    throw new Error(`document not found: "${path}" — call list_documents for available paths, or refresh_index if the file is new`);
  }
  if (index.docsRoot && isInsideDocsRoot(index.docsRoot, path)) {
    const resolved = resolve(index.docsRoot, path);
    if (existsSync(resolved) && statSync(resolved).isFile()) {
      return capContent(index, readFileSync(resolved, "utf8"));
    }
  }
  return indexedContent(index, path);
}

/** The text read at indexing time, for files deleted since. */
function indexedContent(index: KiaraIndex, path: string): string {
  return index.documents.find((doc) => doc.path === path)?.content ?? "";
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

/** Inclusive 1-based line range; a trailing newline is not an extra line. */
function sliceLines(content: string, startLine?: number, endLine?: number) {
  const lines = content.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const totalLines = lines.length;
  const start = startLine ?? 1;
  if (start > totalLines) throw new Error(`startLine ${start} is past the end: the document has ${totalLines} lines`);
  if (endLine !== undefined && endLine < start) throw new Error(`endLine ${endLine} is before startLine ${start}`);
  const end = Math.min(endLine ?? totalLines, totalLines);
  return { startLine: start, endLine: end, totalLines, fileContent: lines.slice(start - 1, end).join("\n") };
}

interface ListOptions {
  readonly folder: string;
  readonly content: "summary" | "paragraphs";
  readonly limit: number;
  readonly offset: number;
  readonly includeUrl: boolean;
}

/** One page of documents in path order. */
function listDocuments(index: KiaraIndex, options: ListOptions) {
  const folder = options.folder.replace(/^(?:\.?\/)+/, "").replace(/\/+$/, "");
  const matching = index.graph.nodes
    .flatMap((node) => (isNodeType(node, "document") ? [node] : []))
    .filter((node) => folder === "" || node.path.startsWith(`${folder}/`));
  if (folder !== "" && matching.length === 0) throw new Error(`no documents under folder "${folder}"`);
  const full = options.content === "paragraphs";
  const sources = new Map(index.documents.map((doc) => [doc.path, doc]));
  const documents = matching.slice(options.offset, options.offset + options.limit).map((node) => {
    const { type, description } = documentFacts(index.graph, node.path);
    const source = full ? sources.get(node.path) : undefined;
    return {
      path: node.path,
      title: node.title ?? node.path,
      ...(type ? { type } : {}),
      ...(description ? { description } : {}),
      ...(node.url && (full || options.includeUrl) ? { url: node.url } : {}),
      ...(full ? { paragraphs: source ? documentParagraphs(source).map((paragraph) => paragraph.text) : [] } : {}),
    };
  });
  const next = options.offset + documents.length;
  return {
    total: matching.length,
    documents,
    ...(documents.length > 0 && next < matching.length ? { nextOffset: next } : {}),
  };
}

function errorResult(error: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: `Error: ${errorMessage(error)}` }],
    isError: true,
  };
}

/** Compare two index snapshots by path, then by content. */
function summarizeRefresh(
  before: readonly { readonly path: string; readonly content: string }[],
  after: readonly { readonly path: string; readonly content: string }[],
): RefreshSummary {
  const beforeByPath = new Map(before.map((doc) => [doc.path, doc]));
  const afterByPath = new Map(after.map((doc) => [doc.path, doc]));
  let added = 0;
  let updated = 0;
  let removed = 0;
  for (const doc of after) {
    const previous = beforeByPath.get(doc.path);
    if (!previous) added++;
    else if (previous.content !== doc.content) updated++;
  }
  for (const doc of before) {
    if (!afterByPath.has(doc.path)) removed++;
  }
  return { documents: after.length, added, updated, removed };
}

/**
 * Create the MCP server (tools registered, not yet connected). Startup
 * indexing failures throw — the CLI entry maps them to stderr + exit 1.
 */
export async function createKiaraMcpServer(options: KiaraMcpOptions): Promise<McpServer> {
  let embedder: Promise<Embedder | null> | undefined;
  const loadEmbedder = () => (embedder ??= loadTransformersEmbedder());
  let current = await buildIndex(options, { loadEmbedder, previous: null });
  let closed = false;
  let queue: Promise<unknown> = Promise.resolve();

  // Refreshes run one after another, so each one sees every edit made before it was called.
  const refresh = (): Promise<RefreshSummary> => {
    const run = queue.then(async () => {
      const previous = current;
      const next = await buildIndex(options, { loadEmbedder, previous });
      if (closed || (next.documents.length === 0 && previous.documents.length > 0)) {
        next.semantic?.dispose();
        throw new Error(closed ? "server is closing" : `no documents found in "${options.target}"`);
      }
      current = next;
      previous.semantic?.dispose();
      return summarizeRefresh(previous.documents, next.documents);
    });
    queue = run.catch(() => {});
    return run;
  };

  const server = new McpServer({ name: "kiara-mcp", version: MCP_SERVER_VERSION });
  const close = server.close.bind(server);
  server.close = async () => {
    closed = true;
    current.semantic?.dispose();
    await close();
  };

  server.registerTool(
    "search",
    {
      title: "Kiara keyword search",
      description:
        "Search the local docs knowledge base (Kiara index). Use this INSTEAD of grep/rg/find for any question about the docs: " +
        "it ranks whole files by relevance, forgives typos, understands synonyms, re-ranks natural-language questions by " +
        "meaning, and returns the best matching paragraphs with line numbers in a few milliseconds. Ask full questions or " +
        "keywords. Then open only the files you need with get_document (or read the given lines).",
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
        content: z
          .enum(["passages", "full"])
          .default("passages")
          .describe('"passages" (default): best matching paragraphs with line numbers — small and fast. "full": also include each whole file.'),
      },
    },
    async ({ query, limit, content }) => {
      try {
        const payload = await runSearch(current, query, limit, content === "full");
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
        "List indexed documents with path, title, OKF type and description, 100 at a time. " +
        "total is the full count; when nextOffset is present, pass it as offset for the next page. " +
        "To find something specific, use search instead.",
      inputSchema: {
        folder: z.string().trim().default("").describe('Only documents under this folder, e.g. "guides". Default: all.'),
        content: z.enum(["summary", "paragraphs"]).default("summary")
          .describe('"summary" (default): path, title, type and description. "paragraphs": also every paragraph, which can be very large.'),
        limit: z.number().int().min(1).max(1000).default(100).describe("Maximum documents to return (1-1000, default 100)."),
        offset: z.number().int().min(0).default(0).describe("Documents to skip; pass nextOffset from the previous page."),
      },
    },
    async ({ folder, content, limit, offset }) => {
      try {
        const payload = listDocuments(current, { folder, content, limit, offset, includeUrl: Boolean(options.baseUrl) });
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
        "Return one indexed document by its path (from search or list_documents). " +
        "Pass startLine and endLine to read only part of it, e.g. the lines around a search match.",
      inputSchema: {
        path: z
          .string()
          .trim()
          .min(1)
          .describe("Corpus-relative document path, e.g. guides/payments.md"),
        startLine: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("First line to return (1-based). Use matchLines from search."),
        endLine: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("Last line to return, inclusive."),
      },
    },
    async ({ path, startLine, endLine }) => {
      try {
        const fileContent = readDocumentContent(current, path);
        const payload =
          startLine === undefined && endLine === undefined
            ? { filename: path, fileContent }
            : { filename: path, ...sliceLines(fileContent, startLine, endLine) };
        return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "refresh_index",
    {
      title: "Refresh the docs index",
      description:
        "Re-read the docs from disk and rebuild the search index. Call this after docs were added, edited or " +
        "deleted, so search and list_documents see the changes. If it fails, the previous index stays in use.",
      inputSchema: {},
    },
    async () => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await refresh(), null, 2) }] };
      } catch (error) {
        return errorResult(`refresh failed, still using the previous index: ${errorMessage(error)}`);
      }
    },
  );

  return server;
}

/** Connect the server to stdio (the MCP protocol channel). */
export async function startMcpServer(options: KiaraMcpOptions): Promise<McpServer> {
  const server = await createKiaraMcpServer(options);
  await server.connect(new StdioServerTransport());
  return server;
}