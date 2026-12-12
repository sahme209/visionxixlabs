import { describe, expect, it } from "vitest";
import { linePatch, netChangedFiles } from "../forgejoFiles";

describe("netChangedFiles", () => {
  it("keeps the first status, drops files added then removed, and skips merge commits", () => {
    expect(netChangedFiles([
      { parents: 1, files: [{ path: "a.tf", status: "added" }, { path: "b.tf", status: "modified" }, { path: "tmp.txt", status: "added" }] },
      { parents: 2, files: [{ path: "from-main.ts", status: "modified" }] },
      { parents: 1, files: [{ path: "a.tf", status: "modified" }, { path: "b.tf", status: "deleted" }, { path: "tmp.txt", status: "removed" }] },
    ])).toEqual([{ path: "a.tf", status: "added" }, { path: "b.tf", status: "removed" }]);
  });
});

describe("linePatch", () => {
  it("marks every line added for a new file", () => {
    expect(linePatch(null, "x\ny")).toBe("+x\n+y");
  });
  it("marks lines only on one side, so an edited migration reads as edited", () => {
    expect(linePatch("a\nb", "a\nc")).toBe("-b\n+c");
  });
});
