import "server-only";
/**
 * Fetches the Dockerfiles a change touches, at the live commit and at the commit under review,
 * for the Dockerfile change review (imageReviewKernel.ts). One GitHub contents read per side per file, at most
 * DF_MAX_FILES files, each capped at DF_MAX_BYTES; all in parallel with a short timeout. A file that cannot be
 * fetched is passed on as unreadable so the review says "not checked" instead of guessing.
 */
import { DF_MAX_BYTES, DF_MAX_FILES, isDockerfilePath, reviewDockerfiles, type DfInputFile, type DfReviewReport } from "./imageReviewKernel";
import type { ReviewFileReader } from "@/lib/reach/reviewFiles";

export interface DfChangedFile { path: string; status?: string | null; previousPath?: string | null }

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
    if (length > DF_MAX_BYTES) return { error: "The Dockerfile is too large for V19 to read here." };
    const text = await res.text();
    return text.length > DF_MAX_BYTES ? { error: "The Dockerfile is too large for V19 to read here." } : { text };
  } catch {
    return { error: "GitHub did not answer in time for this file." };
  }
}

/** Null when the change touches no Dockerfile. */
export async function readDockerfileReview(input: { token: string; owner: string; repo: string; base: string; head: string; files: readonly DfChangedFile[]; tags: readonly string[]; readFile?: ReviewFileReader }): Promise<DfReviewReport | null> {
  const at = (path: string, ref: string) => input.readFile ? input.readFile(path, ref, DF_MAX_BYTES) : fileAt(input.token, input.owner, input.repo, path, ref);
  const candidates = input.files.filter((f) => isDockerfilePath(f.path) || (f.previousPath != null && isDockerfilePath(f.previousPath))).sort((a, b) => a.path.localeCompare(b.path));
  if (!candidates.length) return null;
  const fetched: DfInputFile[] = await Promise.all(candidates.slice(0, DF_MAX_FILES).map(async (f): Promise<DfInputFile> => {
    const leaves = !isDockerfilePath(f.path);
    const [before, after] = await Promise.all([
      f.status === "added" ? Promise.resolve({ text: null }) : at(f.previousPath ?? f.path, input.base),
      f.status === "removed" || leaves ? Promise.resolve({ text: null }) : at(f.path, input.head),
    ]);
    const path = leaves ? f.previousPath as string : f.path;
    if ("error" in before) return { path, before: null, after: null, unreadable: before.error };
    if ("error" in after) return { path, before: null, after: null, unreadable: after.error };
    return { path, before: before.text, after: after.text };
  }));
  const rest: DfInputFile[] = candidates.slice(DF_MAX_FILES).map((f) => ({ path: f.path, before: null, after: null }));
  return reviewDockerfiles({ files: [...fetched, ...rest], tags: input.tags });
}
