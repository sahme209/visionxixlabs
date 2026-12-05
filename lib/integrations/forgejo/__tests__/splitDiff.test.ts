import { describe, expect, it } from "vitest";
import { changedSpans, markSpan, splitRows } from "../splitDiff";
import { parseUnifiedDiff } from "../unifiedDiff";

const L = (kind: "add" | "del" | "context" | "meta", text = "") => ({ kind, text });

describe("splitRows", () => {
  it("pairs removed with added lines and keeps context on both sides", () => {
    const lines = [L("context"), L("del"), L("del"), L("add"), L("context"), L("add"), L("meta"), L("del")];
    expect(splitRows(lines)).toEqual([
      { kind: "pair", left: 0, right: 0 },
      { kind: "pair", left: 1, right: 3 },
      { kind: "pair", left: 2, right: null },
      { kind: "pair", left: 4, right: 4 },
      { kind: "pair", left: null, right: 5 },
      { kind: "meta", index: 6 },
      { kind: "pair", left: 7, right: null },
    ]);
  });

  it("lays out a real diff", () => {
    const file = parseUnifiedDiff("diff --git a/r.md b/r.md\n--- a/r.md\n+++ b/r.md\n@@ -1,3 +1,4 @@\n # T\n-Node 20 API\n+Node 22 API\n+New line\n end\n").files[0];
    const rows = splitRows(file.hunks[0].lines);
    expect(rows).toHaveLength(4);
    expect(rows[1]).toEqual({ kind: "pair", left: 1, right: 2 });
    expect(rows[2]).toEqual({ kind: "pair", left: null, right: 3 });
  });
});

describe("changedSpans", () => {
  it("marks only the changed word on each side", () => {
    const lines = [L("del", "backend  Cloud Run API (Node 20, TypeScript)"), L("add", "backend  Cloud Run API (Node 22, TypeScript)")];
    const spans = changedSpans(lines);
    expect(lines[0].text.slice(...spans.get(0)!)).toBe("20");
    expect(lines[1].text.slice(...spans.get(1)!)).toBe("22");
  });

  it("leaves mostly rewritten or identical lines unmarked", () => {
    expect(changedSpans([L("del", "const a = 1;"), L("add", "return fetchUser(id);")]).size).toBe(0);
    expect(changedSpans([L("del", "same"), L("add", "same")]).size).toBe(0);
    expect(changedSpans([L("del", "unpaired")]).size).toBe(0);
  });
});

describe("markSpan", () => {
  it("splits tokens at the span and flags the inside", () => {
    const tokens = [{ text: "const ", kind: "keyword" }, { text: "x = 20;", kind: "plain" }];
    expect(markSpan(tokens, [10, 12])).toEqual([
      { text: "const ", kind: "keyword" },
      { text: "x = ", kind: "plain" },
      { text: "20", kind: "plain", changed: true },
      { text: ";", kind: "plain" },
    ]);
    expect(markSpan(tokens, undefined)).toBe(tokens);
    expect(markSpan(tokens, [3, 9]).filter((token) => token.changed).map((token) => token.text).join("")).toBe("st x =");
  });
});
