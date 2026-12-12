import "server-only";
/**
 * Fetches the GitHub Actions workflow files a change touches, at the live commit and at the commit under review,
 * for the workflow change review (workflowReviewKernel.ts). One GitHub contents read per side per file, at most
 * WF_MAX_FILES files, each capped at WF_MAX_BYTES; all in parallel with a short timeout. A file that cannot be
 * fetched is passed on as unreadable so the review says "not checked" instead of guessing.
 */
import { WF_MAX_BYTES, WF_MAX_FILES, isWorkflowPath, reviewWorkflows, type WfInputFile, type WfReviewReport } from "./workflowReviewKernel";
import type { ReviewFileReader } from "@/lib/reach/reviewFiles";

export interface WfChangedFile { path: string; status?: string | null; previousPath?: string | null }

const TIMEOUT_MS = 8_000;

async function fileAt(token: string, owner: string, repo: string, path: string, ref: string): Promise<{ text: string | null } | { error: string }> {
  try {
    const url = `https://api.github.com/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-reach/1.0" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return { text: null };
    if (!res.ok) return { error: "GitHub did not return this file, so V19 could not read it." };
    const length = Number(res.headers.get("content-length") ?? "0");
    if (length > WF_MAX_BYTES) return { error: "The workflow file is too large for V19 to read here." };
    const text = await res.text();
    return text.length > WF_MAX_BYTES ? { error: "The workflow file is too large for V19 to read here." } : { text };
  } catch {
    return { error: "GitHub did not answer in time for this file." };
  }
}

/** Null when the change touches no workflow file. */
export async function readWorkflowReview(input: { token: string; owner: string; repo: string; base: string; head: string; files: readonly WfChangedFile[]; tags: readonly string[]; readFile?: ReviewFileReader }): Promise<WfReviewReport | null> {
  const at = (path: string, ref: string) => input.readFile ? input.readFile(path, ref, WF_MAX_BYTES) : fileAt(input.token, input.owner, input.repo, path, ref);
  const candidates = input.files.filter((f) => isWorkflowPath(f.path) || (f.previousPath != null && isWorkflowPath(f.previousPath))).sort((a, b) => a.path.localeCompare(b.path));
  if (!candidates.length) return null;
  const fetched: WfInputFile[] = await Promise.all(candidates.slice(0, WF_MAX_FILES).map(async (f): Promise<WfInputFile> => {
    const leaves = !isWorkflowPath(f.path);
    const [before, after] = await Promise.all([
      f.status === "added" ? Promise.resolve({ text: null }) : at(f.previousPath ?? f.path, input.base),
      f.status === "removed" || leaves ? Promise.resolve({ text: null }) : at(f.path, input.head),
    ]);
    const path = leaves ? f.previousPath as string : f.path;
    if ("error" in before) return { path, before: null, after: null, unreadable: before.error };
    if ("error" in after) return { path, before: null, after: null, unreadable: after.error };
    return { path, before: before.text, after: after.text };
  }));
  const rest: WfInputFile[] = candidates.slice(WF_MAX_FILES).map((f) => ({ path: f.path, before: null, after: null }));
  return reviewWorkflows({ files: [...fetched, ...rest], tags: input.tags });
}
