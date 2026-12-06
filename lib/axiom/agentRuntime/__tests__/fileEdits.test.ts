import { describe, expect, it, vi } from "vitest";
import { applyFileEdits, parseFileEdits, sliceFileLines } from "../fileEdits";
import { expandAgentFileEdits } from "../fileEditExpansion";

describe("applyFileEdits", () => {
  it("replaces exact text that appears once, in order", () => {
    const out = applyFileEdits("a\nb\nc\n", [{ oldText: "b", newText: "B" }, { oldText: "B\nc", newText: "B\nC" }]);
    expect(out).toEqual({ ok: true, content: "a\nB\nC\n" });
  });
  it("refuses text that is missing or appears more than once", () => {
    expect(applyFileEdits("x x", [{ oldText: "x", newText: "y" }])).toEqual({ ok: false, error: "edit_old_text_not_unique", editIndex: 0 });
    expect(applyFileEdits("abc", [{ oldText: "z", newText: "y" }])).toEqual({ ok: false, error: "edit_old_text_not_found", editIndex: 0 });
  });
  it("refuses edits that change nothing", () => {
    expect(applyFileEdits("abc", [{ oldText: "b", newText: "b" }])).toEqual({ ok: false, error: "edit_no_change" });
  });
  it("treats replacement text literally ($ patterns are not special)", () => {
    expect(applyFileEdits("price", [{ oldText: "price", newText: "$& $1" }])).toEqual({ ok: true, content: "$& $1" });
  });
});

describe("parseFileEdits", () => {
  it("accepts 1 to 20 well-formed edits and rejects the rest", () => {
    expect(parseFileEdits([{ oldText: "a", newText: "" }])).toEqual([{ oldText: "a", newText: "" }]);
    expect(parseFileEdits([])).toBeNull();
    expect(parseFileEdits([{ oldText: "", newText: "x" }])).toBeNull();
    expect(parseFileEdits([{ oldText: "a" }])).toBeNull();
    expect(parseFileEdits(Array.from({ length: 21 }, () => ({ oldText: "a", newText: "b" })))).toBeNull();
  });
});

describe("sliceFileLines", () => {
  it("returns the requested 1-based inclusive lines unchanged, clamped to the file", () => {
    expect(sliceFileLines("1\n2\n3\n4", 2, 3)).toEqual({ text: "2\n3", startLine: 2, endLine: 3, totalLines: 4 });
    expect(sliceFileLines("1\n2", 0, 99)).toEqual({ text: "1\n2", startLine: 1, endLine: 2, totalLines: 2 });
  });
});

describe("expandAgentFileEdits", () => {
  const read = vi.fn(async (args: Record<string, unknown>) => ({ ok: true as const, result: { content: `file ${String(args.path)} old line` } }));

  it("turns edits into full content read from the target branch", async () => {
    const out = await expandAgentFileEdits("commit_github_file", {
      repositoryFullName: "o/r", branch: "v19/x", path: "a.ts", message: "m", edits: [{ oldText: "old", newText: "new" }],
    }, read);
    expect(out).toEqual({ ok: true, args: { repositoryFullName: "o/r", branch: "v19/x", path: "a.ts", message: "m", content: "file a.ts new line" } });
    expect(read).toHaveBeenCalledWith({ repositoryFullName: "o/r", branch: "v19/x", path: "a.ts" });
  });

  it("mixes edited and full-content files in one multi-file commit", async () => {
    const out = await expandAgentFileEdits("commit_github_files", {
      repositoryFullName: "o/r", branch: "v19/x", message: "m",
      files: [{ path: "new.ts", content: "fresh" }, { path: "b.ts", edits: [{ oldText: "old", newText: "new" }] }],
    }, read);
    expect(out.ok && out.args.files).toEqual([{ path: "new.ts", content: "fresh" }, { path: "b.ts", content: "file b.ts new line" }]);
  });

  it("returns a retryable message instead of writing when an edit cannot apply", async () => {
    const out = await expandAgentFileEdits("commit_github_file", { repositoryFullName: "o/r", branch: "v19/x", path: "a.ts", edits: [{ oldText: "missing", newText: "x" }] }, read);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/not found in a\.ts/);
  });

  it("refuses content and edits together, and a file that cannot be read", async () => {
    const both = await expandAgentFileEdits("commit_github_file", { path: "a.ts", content: "x", edits: [{ oldText: "a", newText: "b" }] }, read);
    expect(both.ok).toBe(false);
    const missing = await expandAgentFileEdits("commit_github_file", { path: "gone.ts", edits: [{ oldText: "a", newText: "b" }] }, async () => ({ ok: false, error: "github_not_found" }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toMatch(/send "content" instead/);
  });

  it("leaves full-content commits untouched", async () => {
    const args = { path: "a.ts", content: "x" };
    expect(await expandAgentFileEdits("commit_github_file", args, read)).toEqual({ ok: true, args });
  });
});
