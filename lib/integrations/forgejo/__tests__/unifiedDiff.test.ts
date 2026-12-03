import { describe, expect, it } from "vitest";
import { addedLines, MAX_LINES, parseUnifiedDiff } from "../unifiedDiff";

const DIFF = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,3 +1,4 @@ export function main()",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "+const c = 4;",
  " export {};",
  "\\ No newline at end of file",
  "diff --git a/docs/new file.md b/docs/new file.md",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/docs/new file.md",
  "@@ -0,0 +1 @@",
  "+# Hello",
  "diff --git a/old.txt b/renamed.txt",
  "similarity index 100%",
  "rename from old.txt",
  "rename to renamed.txt",
  "diff --git a/logo.png b/logo.png",
  "deleted file mode 100644",
  "Binary files a/logo.png and /dev/null differ",
  "",
].join("\n");

describe("parseUnifiedDiff", () => {
  const parsed = parseUnifiedDiff(DIFF);

  it("reads every file with its status", () => {
    expect(parsed.files.map((file) => [file.path, file.status, file.previousPath, file.binary])).toEqual([
      ["src/app.ts", "modified", null, false],
      ["docs/new file.md", "added", null, false],
      ["renamed.txt", "renamed", "old.txt", false],
      ["logo.png", "deleted", null, true],
    ]);
  });

  it("numbers old and new lines and counts changes", () => {
    const file = parsed.files[0];
    expect(file.additions).toBe(2);
    expect(file.deletions).toBe(1);
    expect(file.hunks[0].section).toBe("export function main()");
    expect(file.hunks[0].lines.map((line) => [line.kind, line.oldNumber, line.newNumber, line.text])).toEqual([
      ["context", 1, 1, "const a = 1;"],
      ["del", 2, null, "const b = 2;"],
      ["add", null, 2, "const b = 3;"],
      ["add", null, 3, "const c = 4;"],
      ["context", 3, 4, "export {};"],
      ["meta", null, null, "No newline at end of file"],
    ]);
  });

  it("lists added lines with their file and line for scanning", () => {
    expect(addedLines(parsed)).toEqual([
      { path: "src/app.ts", line: 2, text: "const b = 3;" },
      { path: "src/app.ts", line: 3, text: "const c = 4;" },
      { path: "docs/new file.md", line: 1, text: "# Hello" },
    ]);
  });

  it("stops showing lines past the limit but keeps counting", () => {
    const lines = Array.from({ length: MAX_LINES + 10 }, (_, i) => `+line ${i}`);
    const big = parseUnifiedDiff(["diff --git a/x b/x", "--- a/x", "+++ b/x", `@@ -0,0 +1,${lines.length} @@`, ...lines].join("\n"));
    expect(big.files[0].truncated).toBe(true);
    expect(big.files[0].additions).toBe(MAX_LINES + 10);
    expect(big.files[0].hunks[0].lines).toHaveLength(MAX_LINES);
  });

  it("returns nothing for text that isn't a diff", () => {
    expect(parseUnifiedDiff("hello\nworld")).toEqual({ files: [], truncated: false });
  });
});
