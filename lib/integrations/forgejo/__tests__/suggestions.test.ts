import { describe, expect, it } from "vitest";
import { applySuggestionToText, lineOf, parseSuggestion, suggestionTemplate } from "../suggestions";
import { groupLineThreads, unresolvedThreads } from "../lineThreads";
import type { CodeLineComment } from "../forgejoCodeClient";

describe("parseSuggestion", () => {
  it("splits the text around the first suggestion block", () => {
    expect(parseSuggestion("Use the constant:\n```suggestion\nconst retries = MAX_RETRIES;\n```\nThanks")).toEqual({ before: "Use the constant:", lines: ["const retries = MAX_RETRIES;"], after: "Thanks" });
  });
  it("supports several lines, tilde fences and Windows line endings", () => {
    expect(parseSuggestion("~~~suggestion\r\na\r\nb\r\n~~~")?.lines).toEqual(["a", "b"]);
  });
  it("reads an empty block as deleting the line, and a blank line as a blank line", () => {
    expect(parseSuggestion("```suggestion\n```")?.lines).toEqual([]);
    expect(parseSuggestion("```suggestion\n\n```")?.lines).toEqual([""]);
  });
  it("ignores ordinary code blocks and unclosed blocks", () => {
    expect(parseSuggestion("```ts\nconst a = 1;\n```")).toBeNull();
    expect(parseSuggestion("```suggestion\nconst a = 1;")).toBeNull();
  });
  it("round-trips its own template, even for a line with backticks", () => {
    expect(parseSuggestion(suggestionTemplate("const a = 1;"))?.lines).toEqual(["const a = 1;"]);
    expect(parseSuggestion(suggestionTemplate("const md = \"```\";"))?.lines).toEqual(["const md = \"```\";"]);
  });
});

describe("applySuggestionToText", () => {
  it("replaces one line and keeps the final newline", () => {
    expect(applySuggestionToText("a\nb\nc\n", 2, ["B"])).toBe("a\nB\nc\n");
  });
  it("can turn one line into several, or remove it", () => {
    expect(applySuggestionToText("a\nb\nc", 2, ["b1", "b2"])).toBe("a\nb1\nb2\nc");
    expect(applySuggestionToText("a\nb\nc\n", 2, [])).toBe("a\nc\n");
  });
  it("keeps Windows line endings", () => {
    expect(applySuggestionToText("a\r\nb\r\n", 1, ["A"])).toBe("A\r\nb\r\n");
  });
  it("refuses a line that doesn't exist", () => {
    expect(applySuggestionToText("a\nb\n", 3, ["x"])).toBeNull();
    expect(applySuggestionToText("a", 0, ["x"])).toBeNull();
  });
  it("reads one line back", () => {
    expect(lineOf("a\nb\n", 2)).toBe("b");
    expect(lineOf("a\nb\n", 3)).toBeNull();
  });
});

const c = (over: Partial<CodeLineComment>): CodeLineComment => ({ id: 1, reviewId: 1, login: "lee", body: "x", path: "a.ts", side: "new", line: 4, commitId: "h", createdAt: "2026-12-03T00:00:00Z", resolved: false, lineText: null, ...over });

describe("groupLineThreads", () => {
  it("groups comments on the same line of the same commit, oldest first", () => {
    const threads = groupLineThreads([c({ id: 3, createdAt: "2026-12-03T02:00:00Z" }), c({ id: 2, createdAt: "2026-12-03T01:00:00Z" }), c({ id: 5, line: 9 }), c({ id: 6, commitId: "old" })]);
    const byRoot = Object.fromEntries(threads.map((thread) => [thread.rootId, thread.comments.map((comment) => comment.id)]));
    expect(byRoot).toEqual({ 2: [2, 3], 5: [5], 6: [6] });
  });
  it("takes V19's latest mark over the server's own state", () => {
    const comments = [c({ id: 2, resolved: true })];
    expect(groupLineThreads(comments)[0].resolved).toBe(true);
    const reopened = groupLineThreads(comments, [{ rootId: 2, resolved: true, byName: "Sam", at: "2026-12-03T01:00:00Z" }, { rootId: 2, resolved: false, byName: "Lee", at: "2026-12-03T02:00:00Z" }]);
    expect(reopened[0].resolved).toBe(false);
    expect(reopened[0].resolvedBy).toBeNull();
    const resolved = groupLineThreads([c({ id: 2 })], [{ rootId: 2, resolved: true, byName: "Sam", at: "2026-12-03T01:00:00Z" }]);
    expect(resolved[0]).toMatchObject({ resolved: true, resolvedBy: "Sam" });
    expect(unresolvedThreads(resolved)).toHaveLength(0);
  });
});
