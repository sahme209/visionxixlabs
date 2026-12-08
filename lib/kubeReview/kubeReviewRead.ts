import "server-only";
/**
 * Fetches the Kubernetes manifests a change touches, at the live commit and at the commit under review, for
 * the Kubernetes change review (kubeReviewKernel.ts). One GitHub contents read per side per file, at most
 * KUBE_MAX_FILES files, each capped at KUBE_MAX_BYTES; all in parallel with a short timeout. A file that
 * cannot be fetched is passed on as unreadable so the review says "not checked" instead of guessing.
 */
import { KUBE_MAX_BYTES, KUBE_MAX_FILES, kubeCandidates, reviewKubernetes, type KubeInputFile, type KubeReviewReport } from "./kubeReviewKernel";

export interface KubeChangedFile { path: string; status?: string | null; previousPath?: string | null }

const TIMEOUT_MS = 6_000;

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
    if (length > KUBE_MAX_BYTES) return { error: "The file is too large for V19 to read here." };
    const text = await res.text();
    return text.length > KUBE_MAX_BYTES ? { error: "The file is too large for V19 to read here." } : { text };
  } catch {
    return { error: "GitHub did not answer in time for this file." };
  }
}

/** Null when the change touches no YAML that could be a Kubernetes manifest, or none of it holds an object. */
export async function readKubeReview(input: { token: string; owner: string; repo: string; base: string; head: string; files: readonly KubeChangedFile[]; tags: readonly string[] }): Promise<KubeReviewReport | null> {
  const candidates = kubeCandidates(input.files);
  if (!candidates.length) return null;
  const fetched: KubeInputFile[] = await Promise.all(candidates.slice(0, KUBE_MAX_FILES).map(async (f): Promise<KubeInputFile> => {
    const [before, after] = await Promise.all([
      f.status === "added" ? Promise.resolve({ text: null }) : fileAt(input.token, input.owner, input.repo, f.previousPath ?? f.path, input.base),
      f.status === "removed" ? Promise.resolve({ text: null }) : fileAt(input.token, input.owner, input.repo, f.path, input.head),
    ]);
    if ("error" in before) return { path: f.path, before: null, after: null, unreadable: before.error };
    if ("error" in after) return { path: f.path, before: null, after: null, unreadable: after.error };
    return { path: f.path, before: before.text, after: after.text };
  }));
  const rest: KubeInputFile[] = candidates.slice(KUBE_MAX_FILES).map((f) => ({ path: f.path, before: null, after: null }));
  return reviewKubernetes({ files: [...fetched, ...rest], tags: input.tags });
}
