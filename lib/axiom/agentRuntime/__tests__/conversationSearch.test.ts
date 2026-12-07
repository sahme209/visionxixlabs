import { describe, expect, it } from "vitest";
import { searchExcerpt } from "../conversationSearch";

describe("searchExcerpt", () => {
  it("returns the whole short text with the hit", () => {
    expect(searchExcerpt("Deploy to staging now", "STAGING")).toBe("Deploy to staging now");
  });
  it("cuts long text around the first hit and flattens lines", () => {
    const text = `${"a".repeat(100)}\nthe needle is here\n${"b".repeat(100)}`;
    const excerpt = searchExcerpt(text, "needle", 10)!;
    expect(excerpt.startsWith("…")).toBe(true);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt).toContain("the needle is here");
    expect(excerpt).not.toContain("\n");
  });
  it("returns null when there is no hit or no query", () => {
    expect(searchExcerpt("nothing here", "missing")).toBeNull();
    expect(searchExcerpt("text", "  ")).toBeNull();
  });
  it("does not match inside a suggested-replies block", () => {
    expect(searchExcerpt("Which one?\n```choices\n- Staging\n- Production\n```", "production")).toBeNull();
  });
});
