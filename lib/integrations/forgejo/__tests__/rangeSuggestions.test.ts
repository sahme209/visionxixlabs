import { describe, expect, it } from "vitest";
import { applySuggestionToText, linesOf, MAX_RANGE_LINES, parseRange, rangeFingerprint, rangeMarker, suggestionTarget, viaBody } from "../suggestions";

const FILE = "one\ntwo\nthree\nfour\n";
const via = (body: string) => `**Lee** (via V19):\n\n${body}`;

describe("range comments", () => {
  it("fingerprints the exact lines", () => {
    expect(rangeFingerprint(["a", "b"])).toMatch(/^[0-9a-f]{16}$/);
    expect(rangeFingerprint(["a", "b"])).toBe(rangeFingerprint(["a", "b"]));
    expect(rangeFingerprint(["a", "b"])).not.toBe(rangeFingerprint(["a", "c"]));
    expect(rangeFingerprint(["ab"])).not.toBe(rangeFingerprint(["a", "b"]));
  });

  it("reads back the marker it writes and strips it from the body", () => {
    const marker = rangeMarker(2, 3, ["two", "three"]);
    const parsed = parseRange(`${marker}Looks off.`);
    expect(parsed.range).toEqual({ start: 2, end: 3, fingerprint: rangeFingerprint(["two", "three"]) });
    expect(parsed.body).toBe("Looks off.");
    expect(parseRange("Plain comment").range).toBeNull();
  });

  it("ignores impossible ranges but still hides the marker", () => {
    expect(parseRange(`<!-- v19-range:3-3:${"a".repeat(16)} -->\nx`)).toEqual({ range: null, body: "x" });
    expect(parseRange(`<!-- v19-range:1-${MAX_RANGE_LINES + 1}:${"a".repeat(16)} -->\nx`).range).toBeNull();
  });

  it("returns a slice of lines or null when out of range", () => {
    expect(linesOf(FILE, 2, 3)).toEqual(["two", "three"]);
    expect(linesOf(FILE, 3, 9)).toBeNull();
  });

  it("splices a range with any number of replacement lines", () => {
    expect(applySuggestionToText(FILE, 3, ["2+3"], 2)).toBe("one\n2+3\nfour\n");
    expect(applySuggestionToText(FILE, 2, ["a", "b", "c"])).toBe("one\na\nb\nc\nthree\nfour\n");
  });

  it("targets the whole range only while those lines are unchanged", () => {
    const body = via(`${rangeMarker(2, 3, ["two", "three"])}\`\`\`suggestion\n2+3\n\`\`\``);
    expect(viaBody(body).startsWith("<!-- v19-range")).toBe(true);
    expect(suggestionTarget(FILE, body, 3, "three", false)).toEqual({ start: 2, end: 3, current: ["two", "three"] });
    expect(suggestionTarget("one\nTWO\nthree\nfour\n", body, 3, "three", false)).toBeNull();
    expect(suggestionTarget(FILE, body, 4, "four", false)).toBeNull();
  });

  it("still targets a single line without a marker", () => {
    expect(suggestionTarget(FILE, via("```suggestion\n2\n```"), 2, "two", false)).toEqual({ start: 2, end: 2, current: ["two"] });
    expect(suggestionTarget(FILE, "```suggestion\n2\n```", 2, null, true)).toEqual({ start: 2, end: 2, current: ["two"] });
    expect(suggestionTarget(FILE, "```suggestion\n2\n```", 2, null, false)).toBeNull();
  });
});
