import { describe, expect, it } from "vitest";
import { computeBlame, matchLines, splitLines } from "../blame";

describe("splitLines", () => {
  it("drops one trailing newline and handles CRLF", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("a\r\nb")).toEqual(["a", "b"]);
  });
});

describe("matchLines", () => {
  it("pairs a longest common subsequence in order", () => {
    expect(matchLines(["a", "b", "c", "d"], ["a", "x", "c", "d"])).toEqual([[0, 0], [2, 2], [3, 3]]);
    expect(matchLines(["a", "b"], ["b", "a"]).length).toBe(1);
    expect(matchLines([], ["a"])).toEqual([]);
  });
  it("falls back to unique-line anchors for very large changed regions", () => {
    const a = Array.from({ length: 2500 }, (_, i) => `old ${i}`);
    const b = Array.from({ length: 2500 }, (_, i) => `new ${i}`);
    a[1000] = "shared"; b[1500] = "shared";
    expect(matchLines(a, b)).toEqual([[1000, 1500]]);
  });
});

describe("computeBlame", () => {
  const v = (commit: string, text: string | null) => ({ commit, text });
  it("blames each line on the commit that last changed it", () => {
    const result = computeBlame([v("c3", "one\nTWO\nthree\nfour\n"), v("c2", "one\ntwo\nthree\n"), v("c1", "one\ntwo\n")], true);
    expect(result.lines.map((line) => line.commit)).toEqual(["c1", "c3", "c2", "c3"]);
    expect(result.truncated).toBe(false);
  });
  it("leaves lines older than the history read unblamed when the history is incomplete", () => {
    const result = computeBlame([v("c2", "one\ntwo\n"), v("c1", "one\n")], false);
    expect(result.lines.map((line) => line.commit)).toEqual([null, "c2"]);
    expect(result.truncated).toBe(true);
  });
  it("blames everything on the version where the file first appears", () => {
    expect(computeBlame([v("c2", "a\nb\n"), v("c1", null)], false).lines.map((line) => line.commit)).toEqual(["c2", "c2"]);
  });
  it("returns nothing for a missing newest version", () => {
    expect(computeBlame([v("c1", null)], true)).toEqual({ lines: [], truncated: false });
  });
});
