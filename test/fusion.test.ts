import { describe, expect, it } from "vitest";
import { fuseScores, isQuestionLike } from "../src/fusion.js";

describe("isQuestionLike", () => {
  it("is true for questions and sentences", () => {
    expect(isQuestionLike("how do I run a pod on every node")).toBe(true);
    expect(isQuestionLike("what is a configmap?")).toBe(true);
    expect(isQuestionLike("pods restart after liveness probe fails often")).toBe(true);
  });
  it("is false for keyword queries and empty input", () => {
    expect(isQuestionLike("liveness probe restart")).toBe(false);
    expect(isQuestionLike("configmap")).toBe(false);
    expect(isQuestionLike("")).toBe(false);
    expect(isQuestionLike("   ")).toBe(false);
  });
});

describe("fuseScores", () => {
  const pool = [
    { path: "a", score: 10 },
    { path: "b", score: 5 },
  ];
  it("blends normalized lexical and semantic scores with default options", () => {
    const fused = fuseScores(pool, new Map([["a", 0.6], ["b", 0.9]]));
    expect(fused.get("a")).toBeCloseTo(0.625);
    expect(fused.get("b")).toBeCloseTo(0.75);
  });
  it("returns lex/maxLex with weight 0", () => {
    const fused = fuseScores(pool, new Map([["a", 0.6], ["b", 0.9]]), { weight: 0 });
    expect(fused.get("a")).toBeCloseTo(1);
    expect(fused.get("b")).toBeCloseTo(0.5);
  });
  it("gives a file with no cosine only its lexical part", () => {
    const fused = fuseScores(pool, new Map([["a", 0.9]]));
    expect(fused.get("a")).toBeCloseTo(1);
    expect(fused.get("b")).toBeCloseTo(0.25);
  });
});
