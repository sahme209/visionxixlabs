import "server-only";
/**
 * Fetches the lockfiles a change touches, at the live commit and at the commit under review, for the dependency
 * change review (depReviewKernel.ts). One GitHub contents read per side per file, at most DEP_MAX_FILES files,
 * each capped at DEP_MAX_BYTES; all in parallel with a short timeout. A file that cannot be fetched is passed on
 * as unreadable so the review says "not checked" instead of guessing. Lockfiles V19 does not read are not fetched.
 */
import { DEP_MAX_BYTES, DEP_MAX_FILES, depCandidates, depEcosystem, reviewDependencies, type DepInputFile, type DepReviewReport } from "./depReviewKernel";
import type { ReviewFileReader } from "@/lib/reach/reviewFiles";

export interface DepChangedFile { path: string; status?: string | null; previousPath?: string | null }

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
    if (length > DEP_MAX_BYTES) return { error: "The lockfile is too large for V19 to read here." };
    const text = await res.text();
    return text.length > DEP_MAX_BYTES ? { error: "The lockfile is too large for V19 to read here." } : { text };
  } catch {
    return { error: "GitHub did not answer in time for this file." };
  }
}

/** Null when the change touches no lockfile. */
export async function readDepReview(input: { token: string; owner: string; repo: string; base: string; head: string; files: readonly DepChangedFile[]; tags: readonly string[]; readFile?: ReviewFileReader }): Promise<DepReviewReport | null> {
  const at = (path: string, ref: string) => input.readFile ? input.readFile(path, ref, DEP_MAX_BYTES) : fileAt(input.token, input.owner, input.repo, path, ref);
  const candidates = depCandidates(input.files);
  if (!candidates.length) return null;
  const readable = candidates.filter((f) => depEcosystem(f.path) !== null);
  const fetched: DepInputFile[] = await Promise.all(readable.slice(0, DEP_MAX_FILES).map(async (f): Promise<DepInputFile> => {
    const [before, after] = await Promise.all([
      f.status === "added" ? Promise.resolve({ text: null }) : at(f.previousPath ?? f.path, input.base),
      f.status === "removed" ? Promise.resolve({ text: null }) : at(f.path, input.head),
    ]);
    if ("error" in before) return { path: f.path, before: null, after: null, unreadable: before.error };
    if ("error" in after) return { path: f.path, before: null, after: null, unreadable: after.error };
    return { path: f.path, before: before.text, after: after.text };
  }));
  const rest: DepInputFile[] = [
    ...readable.slice(DEP_MAX_FILES).map((f) => ({ path: f.path, before: null, after: null })),
    ...candidates.filter((f) => depEcosystem(f.path) === null).map((f) => ({ path: f.path, before: null, after: null })),
  ];
  return reviewDependencies({ files: [...fetched, ...rest], tags: input.tags });
}
