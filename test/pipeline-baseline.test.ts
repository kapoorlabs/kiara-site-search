import { describe, expect, it } from "vitest";
import {
  KeywordSearch,
  Store,
  defineSchema,
  textField,
  type SchemaFieldInput,
} from "@kapoorlabs/kiara-ts";
import { normalizeQuery, normalizeText } from "../src/pipeline/normalize.js";

/**
 * Phase A acceptance measurement: kiara's built-in `stemmedIndex` handles
 * inflections but cannot canonicalize synonyms. Each pair uses a query word
 * the target document never contains — only the pipeline can bridge it.
 */
const PAIRS = [
  { query: "exception", docId: "error-handling" },
  { query: "docs", docId: "documentation" },
  { query: "folder", docId: "directories" },
  { query: "db", docId: "database" },
  { query: "setup", docId: "installation" },
] as const;

const DOCUMENTS: readonly { id: string; text: string }[] = [
  {
    id: "error-handling",
    text: "Error handling: this guide explains how to report an error, inspect the stack and recover.",
  },
  { id: "documentation", text: "Documentation overview: read the documentation to learn every feature." },
  { id: "directories", text: "Directory layout: each directory holds one chapter of the manual." },
  { id: "database", text: "Database basics: connect to the database and run your first statement." },
  { id: "installation", text: "Installation: run the installer to complete the installation of your workspace." },
];

type BaselineRow = { id: string; text: string };
type PipelineRow = { id: string; terms: string };

const baselineFields: SchemaFieldInput<BaselineRow, keyof BaselineRow>[] = [
  textField("text", { caseInsensitive: true, oneEditAway: true, stemmedIndex: true }),
];
const baselineSchema = defineSchema<BaselineRow>(baselineFields);

function buildBaseline(): KeywordSearch<BaselineRow> {
  const store = new Store(baselineSchema);
  store.loadRows(DOCUMENTS.map((doc) => ({ id: doc.id, text: doc.text })));
  store.prepare();
  return new KeywordSearch(store);
}

function baselineHits(): number {
  const search = buildBaseline();
  let hits = 0;
  for (const pair of PAIRS) {
    const result = search.bestMatch(pair.query, { limit: 5 });
    if (result.results.some((row) => row.id === pair.docId)) hits += 1;
  }
  return hits;
}

const pipelineFields: SchemaFieldInput<PipelineRow, keyof PipelineRow>[] = [
  textField("terms", { caseInsensitive: true, oneEditAway: true }),
];
const pipelineSchema = defineSchema<PipelineRow>(pipelineFields);

function buildPipeline(): KeywordSearch<PipelineRow> {
  const store = new Store(pipelineSchema);
  store.loadRows(
    DOCUMENTS.map((doc) => ({
      id: doc.id,
      terms: normalizeText(doc.text).terms.join(" "),
    })),
  );
  store.prepare();
  return new KeywordSearch(store);
}

function pipelineHits(): number {
  const search = buildPipeline();
  let hits = 0;
  for (const pair of PAIRS) {
    const query = normalizeQuery(pair.query).terms.join(" ");
    const result = search.bestMatch(query, { limit: 5 });
    if (result.results.some((row) => row.id === pair.docId)) hits += 1;
  }
  return hits;
}

describe("pipeline baseline measurement", () => {
  it("kiara's built-in stemmedIndex alone cannot bridge synonyms", () => {
    const baseline = baselineHits();
    console.log(`baseline (stemmedIndex only): ${baseline}/${PAIRS.length} synonym queries hit`);
    expect(baseline).toBe(0);
  });

  it("the normalization pipeline bridges every synonym pair", () => {
    const pipeline = pipelineHits();
    console.log(`pipeline (normalized terms): ${pipeline}/${PAIRS.length} synonym queries hit`);
    expect(pipeline).toBe(PAIRS.length);
  });
});