import { describe, expect, it, vi } from "vitest";
import { stemEnglishToken } from "@kapoorlabs/kiara-ts";
import {
  buildFileTerms,
  buildPipelineMeta,
  normalizeQuery,
  normalizeText,
  normalizeTextRaw,
  readPipelineMeta,
  RAW_MARKER,
} from "../src/pipeline/normalize.js";
import { DEFAULT_STOPWORDS, parseStopwordFile } from "../src/pipeline/stopwords.js";
import { DEFAULT_SYNONYM_GROUPS, buildSynonymMap, parseSynonymFile } from "../src/pipeline/synonyms.js";

describe("normalizeText — pipeline goldens", () => {
  it("maps exception words to the canonical error term", () => {
    expect(normalizeText("exceptions").terms).toEqual(["error"]);
  });

  it("runs the full pipeline: stop-words, stemming, synonyms", () => {
    expect(normalizeText("The payments failed").terms).toEqual(["payment", "error"]);
  });

  it("drops stop words and pure numbers", () => {
    expect(normalizeText("net 30 days").terms).toEqual(["net", "dai"]);
  });

  it("keeps mixed alphanumerics unstemmed", () => {
    expect(normalizeText("upgrade to v2").terms).toEqual(["upgrad", "v2"]);
  });

  it("dedupes order-preservingly after canonicalization", () => {
    expect(normalizeText("error error exception failure").terms).toEqual(["error"]);
  });

  it("checks stop words against the stemmed form too", () => {
    const options = { stopwords: new Set(["run"]), synonyms: new Map<string, string>() };
    expect(normalizeText("running", options).terms).toEqual([]);
  });

  it("honors custom lexicons", () => {
    const options = {
      stopwords: new Set(["the"]),
      // keys and values are stemmed forms (beam → beam, ray → rai)
      synonyms: new Map([["beam", "rai"]]),
    };
    expect(normalizeText("the beam", options).terms).toEqual(["rai"]);
  });
});

describe("normalizeQuery — symmetry and fallback", () => {
  it("mirrors normalizeText for regular queries", () => {
    const options = { stopwords: new Set(["the"]), synonyms: new Map<string, string>() };
    const query = normalizeQuery("the payment exceptions", options);
    expect(query.terms).toEqual(["payment", "except"]);
  });

  it("falls back to stemmed raw tokens when normalization collapses", () => {
    const result = normalizeQuery("the of");
    expect(result.terms.length).toBeGreaterThan(0);
    expect(result.terms).toContain(stemEnglishToken("the"));
  });
});

describe("normalizeTextRaw — the --no-normalize mode", () => {
  it("tokenizes without stemming or stop-word removal", () => {
    expect(normalizeTextRaw("The Net-30 payments").terms).toEqual(["the", "net", "payments"]);
  });
});

describe("buildFileTerms — file-layer tokenization", () => {
  it("splits paths on separators and camelCase, drops the extension", () => {
    expect(buildFileTerms("guides/Payments-Guide.md", "Payments Guide")).toEqual(["guid", "payment"]);
  });

  it("handles snake_case and dotted names", () => {
    expect(buildFileTerms("user_guide.v2.md", "User Guide")).toEqual(["user", "guid", "v2"]);
  });
});

describe("lexicon files", () => {
  it("parses stop-word files with comments", () => {
    expect(parseStopwordFile("# comment\n\nthe\nquick\n")).toEqual(["the", "quick"]);
  });

  it("rejects multi-word stop-word lines with a line number", () => {
    expect(() => parseStopwordFile("hello world")).toThrow(/line 1/);
  });

  it("parses synonym groups (canonical first)", () => {
    expect(parseSynonymFile("error, exception, failure\n# comment\ninstall,setup")).toEqual([
      ["error", "exception", "failure"],
      ["install", "setup"],
    ]);
  });

  it("rejects single-word groups and multi-word members", () => {
    expect(() => parseSynonymFile("only")).toThrow(/line 1/);
    expect(() => parseSynonymFile("two words, more")).toThrow(/line 1/);
  });
});

describe("buildSynonymMap", () => {
  it("keys on stemmed forms and maps to the stemmed canonical", () => {
    const map = buildSynonymMap([["payment", "pay"]]);
    expect(map.get(stemEnglishToken("pay"))).toBe(stemEnglishToken("payment"));
    expect(map.get(stemEnglishToken("payment"))).toBe(stemEnglishToken("payment"));
  });

  it("lets later groups win collisions", () => {
    const map = buildSynonymMap([
      ["alpha", "shared"],
      ["beta", "shared"],
    ]);
    expect(map.get(stemEnglishToken("shared"))).toBe(stemEnglishToken("beta"));
  });
});

describe("default lexicon hygiene", () => {
  it("has no cross-group stem collisions", () => {
    const map = buildSynonymMap(DEFAULT_SYNONYM_GROUPS);
    for (const group of DEFAULT_SYNONYM_GROUPS) {
      const canonical = stemEnglishToken(group[0]);
      expect(map.get(canonical)).toBe(canonical);
      for (const member of group.slice(1)) {
        expect(map.get(stemEnglishToken(member))).toBe(canonical);
      }
    }
  });

  it("ships a Snowball-scale stop list", () => {
    expect(DEFAULT_STOPWORDS.length).toBeGreaterThan(100);
    expect(DEFAULT_STOPWORDS).toContain("the");
  });
});

describe("bundle pipeline meta", () => {
  it("round-trips the effective lexicons symmetrically", () => {
    const meta = buildPipelineMeta(DEFAULT_STOPWORDS, DEFAULT_SYNONYM_GROUPS);
    const config = readPipelineMeta(JSON.parse(JSON.stringify(meta)));
    expect(config.mode).toBe("pipeline");
    const input = "The exceptions were failing during payments";
    expect(normalizeText(input, { stopwords: config.stopwords, synonyms: config.synonyms })).toEqual(
      normalizeText(input),
    );
  });

  it("recognizes the raw marker", () => {
    const config = readPipelineMeta({ pipeline: RAW_MARKER, stopwords: [], synonyms: [] });
    expect(config.mode).toBe("raw");
    expect(config.stopwords.size).toBe(0);
  });

  it("fails loudly on unknown pipelines", () => {
    expect(() => readPipelineMeta({ pipeline: "someone-else/9", stopwords: [], synonyms: [] })).toThrow();
    expect(() => readPipelineMeta(undefined)).toThrow();
  });

  it("warns when the lists exceed the 64 KB budget", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const huge = Array.from({ length: 20000 }, (_, i) => `word${i}`);
    buildPipelineMeta(huge, []);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});