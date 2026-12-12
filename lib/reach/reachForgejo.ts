import "server-only";
/**
 * Reach for V19 Code (Forgejo) repositories: lists the files between the live commit and the commit under
 * review, commit by commit (V19 Code's compare lists commits, not files), and gives the change reviews a file
 * reader on the same server. Says why when it cannot read; never guesses a file list.
 */
import { loadForgejoCredential } from "@/lib/integrations/forgejo/forgejoConnection";
import { createForgejoCodeClient } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { isMigrationPath, type UndoInputFile } from "@/lib/undoCheck/undoKernel";
import { FORGEJO_MAX_COMMITS, linePatch, netChangedFiles } from "./forgejoFiles";
import type { ReviewFileReader } from "./reviewFiles";
import { summarizeCommits, type ReachCommits } from "./commitList";

const MIGRATION_MAX_BYTES = 256_000;
const MIGRATION_MAX_FILES = 20;

export type ForgejoChangedFile = UndoInputFile & { previousPath: string | null };

export async function forgejoChangedFiles(organizationId: string, fullName: string, base: string, head: string): Promise<{ files: ForgejoChangedFile[]; commits: ReachCommits | null; readFile: ReviewFileReader } | { note: string }> {
  const [owner, name, extra] = fullName.replace(/^forgejo:/, "").split("/");
  if (!owner || !name || extra !== undefined) return { note: "Not a V19 Code repository V19 can compare." };
  const credential = await loadForgejoCredential(organizationId).catch(() => null);
  if (!credential) return { note: "V19 Code isn't connected, so the changed files could not be listed." };
  const client = createForgejoCodeClient(credential, { owner, name });

  const readFile: ReviewFileReader = async (path, ref, limit) => {
    try {
      const got = await client.readRawFile(ref, path, limit);
      if (got === "missing") return { text: null };
      if (got === "too_large") return { error: "The file is too large for V19 to read here." };
      return { text: got.text };
    } catch {
      return { error: "V19 Code did not return this file, so V19 could not read it." };
    }
  };

  let compare: Awaited<ReturnType<typeof client.compare>>;
  try { compare = await client.compare(base, head); } catch { return { note: "V19 Code did not answer the compare request." }; }
  if (!compare) return { note: "V19 Code could not compare the live commit with this one." };
  if (compare.totalCommits > FORGEJO_MAX_COMMITS || compare.commits.length < compare.totalCommits) {
    return { note: `More than ${FORGEJO_MAX_COMMITS} commits since the live commit, so V19 did not list the changed files here. The pull request lists them.` };
  }
  const details = await Promise.all(compare.commits.map((c) => client.getCommit(c.sha).catch(() => null)));
  if (details.some((d) => !d)) return { note: "V19 Code did not return every commit, so the changed files could not be listed." };
  const net = netChangedFiles(details.map((d) => ({ parents: d!.parents?.length ?? 1, files: d!.files })));

  // The Undo check reads what a SQL migration adds; V19 Code gives no patch, so build one from both sides.
  let budget = MIGRATION_MAX_FILES;
  const files = await Promise.all(net.map(async (f): Promise<ForgejoChangedFile> => {
    let patch: string | null = null;
    if (f.status !== "removed" && isMigrationPath(f.path) && f.path.toLowerCase().endsWith(".sql") && budget-- > 0) {
      const [before, after] = await Promise.all([f.status === "added" ? Promise.resolve({ text: null }) : readFile(f.path, base, MIGRATION_MAX_BYTES), readFile(f.path, head, MIGRATION_MAX_BYTES)]);
      if (!("error" in before) && !("error" in after) && after.text !== null) patch = linePatch(before.text, after.text);
    }
    return { path: f.path, status: f.status, patch, previousPath: null };
  }));
  const commits = compare.commits.length ? summarizeCommits(compare.commits.map((c) => ({ sha: c.sha, message: c.message, author: c.authorLogin ?? c.authorName, at: c.date })), compare.totalCommits) : null;
  return { files, commits, readFile };
}
