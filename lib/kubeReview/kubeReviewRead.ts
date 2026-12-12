import "server-only";
/**
 * Fetches the Kubernetes manifests a change touches, at the live commit and at the commit under review, for
 * the Kubernetes change review (kubeReviewKernel.ts). One GitHub contents read per side per file, at most
 * KUBE_MAX_FILES files, each capped at KUBE_MAX_BYTES; all in parallel with a short timeout. A file that
 * cannot be fetched is passed on as unreadable so the review says "not checked" instead of guessing.
 */
import { withRenderedSources, sourceForPath, type RenderedSource } from "./kubeRender";
import { KUBE_MAX_BYTES, KUBE_MAX_FILES, kubeCandidates, parseManifestObjects, reviewKubernetes, type KubeInputFile, type KubeReviewReport } from "./kubeReviewKernel";
import type { ReviewFileReader } from "@/lib/reach/reviewFiles";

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
export async function readKubeReview(input: { token: string; owner: string; repo: string; base: string; head: string; files: readonly KubeChangedFile[]; tags: readonly string[]; renders?: { base: readonly RenderedSource[]; head: readonly RenderedSource[] }; readFile?: ReviewFileReader }): Promise<KubeReviewReport | null> {
  const at = (path: string, ref: string) => input.readFile ? input.readFile(path, ref, KUBE_MAX_BYTES) : fileAt(input.token, input.owner, input.repo, path, ref);
  // Files inside a folder CI rendered at the head are reviewed through the render, not one by one.
  const { keep, rendered } = withRenderedSources(input.files, input.renders?.head ?? [], input.renders?.base ?? []);
  const candidates = kubeCandidates(keep);
  if (!candidates.length && !rendered.length) return null;
  const room = Math.max(0, KUBE_MAX_FILES - rendered.length);
  const fetched: KubeInputFile[] = await Promise.all(candidates.slice(0, room).map(async (f): Promise<KubeInputFile> => {
    const [before, after] = await Promise.all([
      f.status === "added" ? Promise.resolve({ text: null }) : at(f.previousPath ?? f.path, input.base),
      f.status === "removed" ? Promise.resolve({ text: null }) : at(f.path, input.head),
    ]);
    if ("error" in before) return { path: f.path, before: null, after: null, unreadable: before.error };
    if ("error" in after) return { path: f.path, before: null, after: null, unreadable: after.error };
    return { path: f.path, before: before.text, after: after.text };
  }));
  const rest: KubeInputFile[] = candidates.slice(room).map((f) => ({ path: f.path, before: null, after: null }));
  return reviewKubernetes({ files: [...rendered, ...fetched, ...rest], tags: input.tags });
}

/** Files the live-status drift reads at one approved commit. */
export const KUBE_MAX_APPROVED_FILES = 40;

export interface ManifestObjectAt { kind: string; namespace: string | null; name: string; body: Record<string, unknown>; file: string }

/**
 * Every Kubernetes object in the repository at one commit, for drift against the live cluster: one tree read,
 * then up to KUBE_MAX_APPROVED_FILES manifest files. `complete` is false when any file was a Helm template,
 * could not be fetched or parsed, or was left out; the caller must then not call an unmatched object "not approved".
 */
export async function readManifestsAt(input: { token: string; owner: string; repo: string; commit: string; renders?: readonly RenderedSource[] }): Promise<{ objects: ManifestObjectAt[]; complete: boolean } | { error: string }> {
  let paths: string[]; let treeTruncated = false;
  try {
    const res = await fetch(`https://api.github.com/repos/${input.owner}/${input.repo}/git/trees/${encodeURIComponent(input.commit)}?recursive=1`, {
      headers: { Authorization: `Bearer ${input.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-kube-live/1.0" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { error: "GitHub did not list the files at that commit." };
    const body = (await res.json()) as { tree?: Array<{ path?: string; type?: string }>; truncated?: boolean };
    paths = (body.tree ?? []).flatMap((t) => (t.type === "blob" && typeof t.path === "string" ? [t.path] : []));
    treeTruncated = body.truncated === true;
  } catch {
    return { error: "GitHub did not answer in time." };
  }
  let complete = !treeTruncated;
  const renders = input.renders ?? [];
  const objects: ManifestObjectAt[] = [];
  // A folder CI rendered at this commit is read from the render; its template files are not fetched.
  for (const r of renders) {
    const parsed = parseManifestObjects(r.source, r.manifests);
    if ("note" in parsed) { complete = false; continue; }
    for (const o of parsed.objects) objects.push({ ...o, file: `${r.source} (rendered by ${r.renderer} in CI)` });
  }
  const sources = renders.map((r) => r.source);
  const candidates = kubeCandidates(paths.filter((path) => sourceForPath(sources, path) === null).map((path) => ({ path })));
  if (candidates.length > KUBE_MAX_APPROVED_FILES) complete = false;
  const read = await Promise.all(candidates.slice(0, KUBE_MAX_APPROVED_FILES).map(async (f) => ({ path: f.path, got: await fileAt(input.token, input.owner, input.repo, f.path, input.commit) })));
  for (const { path, got } of read) {
    if ("error" in got || got.text === null) { complete = false; continue; }
    const looksKube = /^\s*apiVersion\s*:/m.test(got.text) && /^\s*kind\s*:/m.test(got.text);
    const parsed = parseManifestObjects(path, got.text);
    if ("note" in parsed) { if (looksKube) complete = false; continue; }
    for (const o of parsed.objects) objects.push({ ...o, file: path });
  }
  return { objects, complete };
}
