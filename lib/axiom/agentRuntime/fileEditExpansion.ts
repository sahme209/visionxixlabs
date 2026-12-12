import { applyFileEdits, describeFileEditError, parseFileEdits } from "./fileEdits";
import { normalizeDeleteEntry } from "@/lib/connectors/github/fileDeletes";

type ReadFile = (args: Record<string, unknown>) => Promise<{ ok: true; result: unknown } | { ok: false; error: string }>;

export type FileEditExpansion =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; message: string };

async function expandOne(
  file: Record<string, unknown>,
  repositoryFullName: unknown,
  branch: unknown,
  readFile: ReadFile,
): Promise<{ ok: true; file: Record<string, unknown> } | { ok: false; message: string }> {
  if (file.edits === undefined) return { ok: true, file };
  const path = typeof file.path === "string" ? file.path : "";
  if (file.content !== undefined) return { ok: false, message: `Send either "content" or "edits" for ${path || "a file"}, not both.` };
  const edits = parseFileEdits(file.edits);
  if (!path || !edits) return { ok: false, message: describeFileEditError(path || "the file", "edits_invalid") };
  // Read the file on the branch being committed to, so edits apply to what is really there.
  const read = await readFile({ repositoryFullName, branch, path });
  const content = read.ok && read.result && typeof (read.result as { content?: unknown }).content === "string"
    ? (read.result as { content: string }).content
    : null;
  if (content === null) return { ok: false, message: describeFileEditError(path, "file_read_failed", undefined, read.ok ? undefined : read.error) };
  const applied = applyFileEdits(content, edits);
  if (!applied.ok) return { ok: false, message: describeFileEditError(path, applied.error, applied.editIndex) };
  const { edits: _edits, ...rest } = file;
  return { ok: true, file: { ...rest, content: applied.content } };
}

/**
 * Turns `edits` into full `content` for commit_github_file and each entry of
 * commit_github_files. Arguments without edits pass through unchanged.
 */
export async function expandAgentFileEdits(toolName: string, args: Record<string, unknown>, readFile: ReadFile): Promise<FileEditExpansion> {
  if (toolName === "commit_github_file") {
    const out = await expandOne(args, args.repositoryFullName, args.branch, readFile);
    return out.ok ? { ok: true, args: out.file } : out;
  }
  if (toolName === "commit_github_files" && Array.isArray(args.files) && args.files.some((f) => f && typeof f === "object" && (f as Record<string, unknown>).delete !== undefined)) {
    const normalized: unknown[] = [];
    for (const raw of args.files) {
      if (!raw || typeof raw !== "object") { normalized.push(raw); continue; }
      const file = normalizeDeleteEntry(raw as Record<string, unknown>);
      if (!file) return { ok: false, message: `To delete ${typeof (raw as Record<string, unknown>).path === "string" ? (raw as Record<string, unknown>).path : "a file"}, send { "path", "delete": true } with no content or edits.` };
      normalized.push(file);
    }
    args = { ...args, files: normalized };
  }
  if (toolName === "commit_github_files" && Array.isArray(args.files)) {
    if (!args.files.some((f) => f && typeof f === "object" && (f as Record<string, unknown>).edits !== undefined)) return { ok: true, args };
    const files: Record<string, unknown>[] = [];
    for (const raw of args.files) {
      if (!raw || typeof raw !== "object") return { ok: true, args };
      const out = await expandOne(raw as Record<string, unknown>, args.repositoryFullName, args.branch, readFile);
      if (!out.ok) return out;
      files.push(out.file);
    }
    return { ok: true, args: { ...args, files } };
  }
  return { ok: true, args };
}
