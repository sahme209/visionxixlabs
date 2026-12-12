import { describe, expect, it } from "vitest";
import { commitFileCountOk, isDeleteEntry, normalizeDeleteEntry } from "../fileDeletes";
import { expandAgentFileEdits } from "@/lib/axiom/agentRuntime/fileEditExpansion";

describe("file deletes in a multi-file commit", () => {
  it("allows 2 to 20 files, or one file when it is a delete", () => {
    expect(commitFileCountOk([{ path: "a" }])).toBe(false);
    expect(commitFileCountOk([{ path: "a", delete: true }])).toBe(true);
    expect(commitFileCountOk([{ path: "a" }, { path: "b" }])).toBe(true);
    expect(commitFileCountOk(Array.from({ length: 21 }, (_, i) => ({ path: `f${i}` })))).toBe(false);
    expect(commitFileCountOk([])).toBe(false);
    expect(isDeleteEntry({ path: "a", delete: "yes" })).toBe(false);
  });

  it("normalises a delete to empty contents and refuses one that carries contents or edits", () => {
    expect(normalizeDeleteEntry({ path: "a", delete: true })).toEqual({ path: "a", delete: true, content: "" });
    expect(normalizeDeleteEntry({ path: "a", content: "x" })).toEqual({ path: "a", content: "x" });
    expect(normalizeDeleteEntry({ path: "a", delete: true, content: "x" })).toBeNull();
    expect(normalizeDeleteEntry({ path: "a", delete: true, edits: [] })).toBeNull();
    expect(normalizeDeleteEntry({ path: "a", delete: false })).toBeNull();
  });

  it("expands a rename (delete plus edited new file) before the proposal is reviewed", async () => {
    const readFile = async () => ({ ok: true as const, result: { content: "const a = 1;\n" } });
    const out = await expandAgentFileEdits("commit_github_files", { repositoryFullName: "a/b", branch: "v19/x", files: [{ path: "src/old.ts", delete: true }, { path: "src/new.ts", edits: [{ oldText: "a = 1", newText: "a = 2" }] }] }, readFile);
    expect(out).toEqual({ ok: true, args: { repositoryFullName: "a/b", branch: "v19/x", files: [{ path: "src/old.ts", delete: true, content: "" }, { path: "src/new.ts", content: "const a = 2;\n" }] } });
    const bad = await expandAgentFileEdits("commit_github_files", { files: [{ path: "src/old.ts", delete: true, content: "x" }, { path: "b", content: "y" }] }, readFile);
    expect(bad).toMatchObject({ ok: false, message: expect.stringContaining("src/old.ts") });
  });
});
