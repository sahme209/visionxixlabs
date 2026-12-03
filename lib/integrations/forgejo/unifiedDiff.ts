/**
 * Unified diff parser for V19 Code pull requests. Pure: no I/O.
 *
 * Reads the `git diff` text Forgejo / Gitea returns for `/pulls/{n}.diff`
 * and turns it into files → hunks → lines with old and new line numbers,
 * the shape the "Files changed" view renders. Bounded: stops at
 * MAX_FILES files and MAX_LINES lines per file and says so.
 */

export type DiffLineKind = "context" | "add" | "del" | "meta";

export interface DiffLine {
  kind: DiffLineKind;
  /** Line text without the leading +, - or space. */
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
}

export interface DiffHunk {
  header: string;
  /** The function or section name git prints after the @@ range, if any. */
  section: string;
  lines: DiffLine[];
}

export type DiffFileStatus = "added" | "deleted" | "modified" | "renamed";

export interface DiffFile {
  path: string;
  /** Set when the file was renamed. */
  previousPath: string | null;
  status: DiffFileStatus;
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  /** True when the file had more lines than V19 shows. */
  truncated: boolean;
}

export interface ParsedDiff {
  files: DiffFile[];
  /** True when the diff had more files than V19 shows. */
  truncated: boolean;
}

export const MAX_FILES = 300;
export const MAX_LINES = 3000;

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

function unquote(path: string): string {
  const trimmed = path.trim();
  if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1").replace(/\\t/g, "\t").replace(/\\n/g, "\n");
  }
  return trimmed;
}

function stripPrefix(path: string): string {
  const clean = unquote(path);
  return clean.replace(/^[ab]\//, "");
}

/** `diff --git a/x b/y`: split where the b/ side starts (paths may contain spaces). */
function pathsFromGitHeader(rest: string): { a: string; b: string } | null {
  const quoted = /^"((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)"$/.exec(rest);
  if (quoted) return { a: stripPrefix(`"${quoted[1]}"`), b: stripPrefix(`"${quoted[2]}"`) };
  const marker = rest.indexOf(" b/");
  if (!rest.startsWith("a/") || marker < 0) return null;
  return { a: rest.slice(2, marker), b: rest.slice(marker + 3) };
}

export function parseUnifiedDiff(text: string): ParsedDiff {
  const files: DiffFile[] = [];
  let truncated = false;
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let lineCount = 0;

  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].replace(/\r$/, "");
    if (raw.startsWith("diff --git ")) {
      if (files.length >= MAX_FILES) { truncated = true; break; }
      const paths = pathsFromGitHeader(raw.slice("diff --git ".length));
      file = {
        path: paths?.b ?? raw.slice("diff --git ".length),
        previousPath: null,
        status: "modified",
        binary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
        truncated: false,
      };
      if (paths && paths.a !== paths.b) { file.previousPath = paths.a; file.status = "renamed"; }
      files.push(file);
      hunk = null;
      lineCount = 0;
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (raw.startsWith("new file mode")) file.status = "added";
      else if (raw.startsWith("deleted file mode")) file.status = "deleted";
      else if (raw.startsWith("rename from ")) { file.previousPath = raw.slice("rename from ".length); file.status = "renamed"; }
      else if (raw.startsWith("rename to ")) file.path = raw.slice("rename to ".length);
      else if (raw.startsWith("Binary files ") || raw === "GIT binary patch") file.binary = true;
      else if (raw.startsWith("+++ ") && raw.slice(4) !== "/dev/null") file.path = stripPrefix(raw.slice(4));
    }
    const range = HUNK.exec(raw);
    if (range) {
      oldLine = Number(range[1]);
      newLine = Number(range[3]);
      hunk = { header: raw, section: range[5]?.trim() ?? "", lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (raw.startsWith("\\")) {
      if (!file.truncated) hunk.lines.push({ kind: "meta", text: raw.slice(1).trim(), oldNumber: null, newNumber: null });
      continue;
    }
    const sign = raw[0];
    if (sign !== "+" && sign !== "-" && sign !== " " && raw !== "") continue;
    // A trailing empty string after the final newline is not a line.
    if (raw === "" && index === lines.length - 1) continue;
    if (sign === "+") file.additions += 1;
    else if (sign === "-") file.deletions += 1;
    if (lineCount >= MAX_LINES) { file.truncated = true; if (sign === "+") newLine += 1; else if (sign === "-") oldLine += 1; else { oldLine += 1; newLine += 1; } continue; }
    lineCount += 1;
    if (sign === "+") hunk.lines.push({ kind: "add", text: raw.slice(1), oldNumber: null, newNumber: newLine++ });
    else if (sign === "-") hunk.lines.push({ kind: "del", text: raw.slice(1), oldNumber: oldLine++, newNumber: null });
    else hunk.lines.push({ kind: "context", text: raw.slice(1), oldNumber: oldLine++, newNumber: newLine++ });
  }
  return { files, truncated };
}

/** The lines a diff adds, per file, for scanning (secrets, risky calls). */
export function addedLines(diff: ParsedDiff): Array<{ path: string; line: number; text: string }> {
  const out: Array<{ path: string; line: number; text: string }> = [];
  for (const file of diff.files) {
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) if (line.kind === "add" && line.newNumber !== null) out.push({ path: file.path, line: line.newNumber, text: line.text });
    }
  }
  return out;
}
