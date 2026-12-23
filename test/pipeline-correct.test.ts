import { describe, expect, it } from "vitest";
import { createQueryCorrector } from "../src/pipeline/correct.js";
import { normalizeText, normalizeTextRaw } from "../src/pipeline/normalize.js";

// Default lexicons are built into normalizeText, matching what the index
// was built with in these scenarios.
const normalize = (raw: string) => normalizeText(raw).terms;

// A tiny slice of a real index vocabulary, expressed in canonical
// (stemmed + synonym-canonicalized) terms.
const vocabulary = new Set([
  "instal", // canonical of "setup" via the synonym layer
  "configur", // stem of "configuration"
  "payment",
  "gateway",
  "debug",
]);

const corrector = createQueryCorrector(vocabulary, normalize);

describe("createQueryCorrector", () => {
  it("passes in-vocabulary terms through untouched", () => {
    const { terms, corrections } = corrector.correct("payment gateway setup", ["payment", "gateway", "instal"]);
    expect(terms).toEqual(["payment", "gateway", "instal"]);
    expect(corrections).toEqual({});
  });

  it("corrects a typo of a synonym-canonicalized word via transposition", () => {
    // "seutp" is one transposition from "setup", which canonicalizes to "instal".
    const { terms, corrections } = corrector.correct("seutp guide", normalize("seutp guide"));
    expect(terms).toContain("instal");
    expect(Object.values(corrections)).toContain("instal");
  });

  it("corrects a typo that breaks the stemmer's pattern via insertion", () => {
    // "configuraton" does not stem to "configur"; the insertion variant does.
    const { terms } = corrector.correct("configuraton", normalize("configuraton"));
    expect(terms).toEqual(["configur"]);
  });

  it("maps the correction back to the user's raw token, not the canonical term", () => {
    const { corrections } = corrector.correct("configuraton", normalize("configuraton"));
    expect(corrections).toEqual({ configuraton: "configur" });
  });

  it("leaves tokens with no in-vocabulary one-edit variant alone", () => {
    const { terms, corrections } = corrector.correct("xyzzyq", ["xyzzyq"]);
    expect(terms).toEqual(["xyzzyq"]);
    expect(corrections).toEqual({});
  });

  it("does not correct very short or non-alphabetic tokens", () => {
    const { corrections } = corrector.correct("ab1 cd", ["ab1", "cd"]);
    expect(corrections).toEqual({});
  });

  it("works against a raw-mode (unnormalized) vocabulary", () => {
    const rawCorrector = createQueryCorrector(
      new Set(["setup", "payments"]),
      (raw) => normalizeTextRaw(raw).terms,
    );
    const { terms, corrections } = rawCorrector.correct("paymnts", ["paymnts"]);
    expect(terms).toEqual(["payments"]);
    expect(corrections).toEqual({ paymnts: "payments" });
  });

  it("returns the input unchanged for an empty vocabulary or empty terms", () => {
    const empty = createQueryCorrector(new Set(), normalize);
    expect(empty.correct("anything", ["anything"])).toEqual({ terms: ["anything"], corrections: {} });
    expect(corrector.correct("anything", [])).toEqual({ terms: [], corrections: {} });
  });
});