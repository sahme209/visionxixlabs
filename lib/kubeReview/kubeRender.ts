/**
 * Rendered Helm charts and Kustomize builds, sent by CI, so the Kubernetes change review and live drift read
 * what the cluster will actually get instead of calling a template "not checked".
 *
 * V19 never runs helm or kustomize itself: the customer's CI renders with its own values and versions (the
 * V19 render step in deploy/kubernetes/v19-render/) and posts the result for one repository, commit and source
 * folder. This kernel checks the upload, seals every Secret value to a SHA-256 fingerprint before anything is
 * stored (only key names and fingerprints remain), and swaps rendered sources in for the template files a
 * change touches.
 *
 * Honesty rules: a source rendered only at the commit under review is compared with nothing and says so; a
 * template file outside every rendered source stays "not checked". Pure: no I/O and no clock.
 */
import { createHash } from "node:crypto";
import { parseAllDocuments, stringify } from "yaml";

import type { KubeInputFile } from "./kubeReviewRules";

export type KubeRenderer = "helm" | "kustomize";
export const KUBE_RENDERERS: readonly KubeRenderer[] = ["helm", "kustomize"];
export const KUBE_RENDER_MAX_BYTES = 2 * 1024 * 1024;
export const KUBE_RENDER_MAX_OBJECTS = 2_000;
/** Sources V19 reads per commit. */
export const KUBE_RENDER_MAX_SOURCES = 20;

export interface KubeRenderUpload {
  repository: string;
  commit: string;
  /** Folder in the repository that was rendered: the chart or the Kustomize overlay, e.g. "deploy/chart". */
  source: string;
  renderer: KubeRenderer;
  /** The rendered YAML stream with every Secret value sealed. */
  manifests: string;
  objects: number;
  /** SHA-256 of the sealed manifests. */
  digest: string;
  /** How many Secret values were replaced by fingerprints. */
  sealedSecretValues: number;
}

export type KubeRenderError =
  | "invalid_body" | "invalid_repository" | "invalid_commit" | "invalid_source" | "invalid_renderer"
  | "manifests_missing" | "manifests_too_large" | "manifests_unreadable" | "manifests_still_templated" | "too_many_objects" | "no_objects";

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SOURCE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

function seal(value: string): string {
  return /^sha256:[0-9a-f]{64}$/.test(value) ? value : `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

/** Normalises a source folder: no leading "./" or "/", no trailing "/", "." for the repository root. */
export function normaliseSource(raw: string): string | null {
  const s = raw.trim().replace(/^\.\/+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (s === "" || s === ".") return ".";
  if (s.length > 200 || !SOURCE.test(s) || s.split("/").some((p) => p === "." || p === "..")) return null;
  return s;
}

/** Checks an upload from CI and seals every Secret value. */
export function parseRenderUpload(body: unknown): { ok: true; value: KubeRenderUpload } | { ok: false; error: KubeRenderError } {
  if (!isObj(body)) return { ok: false, error: "invalid_body" };
  const repository = typeof body.repository === "string" ? body.repository.trim() : "";
  if (!REPOSITORY.test(repository)) return { ok: false, error: "invalid_repository" };
  const commit = typeof body.commit === "string" ? body.commit.trim().toLowerCase() : "";
  if (!COMMIT.test(commit)) return { ok: false, error: "invalid_commit" };
  const source = typeof body.source === "string" ? normaliseSource(body.source) : null;
  if (!source) return { ok: false, error: "invalid_source" };
  const renderer = body.renderer;
  if (typeof renderer !== "string" || !(KUBE_RENDERERS as readonly string[]).includes(renderer)) return { ok: false, error: "invalid_renderer" };
  if (typeof body.manifests !== "string" || !body.manifests.trim()) return { ok: false, error: "manifests_missing" };
  if (Buffer.byteLength(body.manifests, "utf8") > KUBE_RENDER_MAX_BYTES) return { ok: false, error: "manifests_too_large" };
  const sealed = sealRenderedManifests(body.manifests);
  if (!sealed.ok) return sealed;
  return { ok: true, value: { repository, commit, source, renderer: renderer as KubeRenderer, ...sealed.value } };
}

/** Parses a rendered YAML stream, seals Secret data and stringData values, and re-serialises it. */
export function sealRenderedManifests(text: string): { ok: true; value: { manifests: string; objects: number; digest: string; sealedSecretValues: number } } | { ok: false; error: KubeRenderError } {
  // A render that still holds template syntax was not rendered.
  if (/\{\{[\s\S]*?\}\}/.test(text)) return { ok: false, error: "manifests_still_templated" };
  let docs;
  try { docs = parseAllDocuments(text, { prettyErrors: false }); } catch { return { ok: false, error: "manifests_unreadable" }; }
  const list = Array.isArray(docs) ? docs : [docs];
  if (list.some((d) => d.errors.length > 0)) return { ok: false, error: "manifests_unreadable" };
  const out: Obj[] = []; let sealedSecretValues = 0;
  const add = (value: unknown) => {
    if (!isObj(value)) return;
    if (value.kind === "List" && Array.isArray(value.items)) { value.items.forEach(add); return; }
    if (typeof value.kind !== "string" || typeof value.apiVersion !== "string") return;
    if (value.kind === "Secret") {
      for (const field of ["data", "stringData"]) {
        const d = value[field];
        if (isObj(d)) for (const k of Object.keys(d)) { d[k] = seal(String(d[k] ?? "")); sealedSecretValues++; }
      }
    }
    out.push(value);
  };
  for (const d of list) add(d.toJSON());
  if (out.length > KUBE_RENDER_MAX_OBJECTS) return { ok: false, error: "too_many_objects" };
  if (!out.length) return { ok: false, error: "no_objects" };
  const manifests = out.map((o) => stringify(o, { lineWidth: 0 })).join("---\n");
  return { ok: true, value: { manifests, objects: out.length, digest: createHash("sha256").update(manifests).digest("hex"), sealedSecretValues } };
}

export interface RenderedSource { source: string; renderer: KubeRenderer; manifests: string }

/** The rendered source a repository path belongs to: the deepest source folder that holds it. */
export function sourceForPath(sources: readonly string[], path: string): string | null {
  let best: string | null = null;
  for (const s of sources) {
    const holds = s === "." || path === s || path.startsWith(`${s}/`);
    if (holds && (best === null || best === "." || (s !== "." && s.length > best.length))) best = s;
  }
  return best;
}

const RENDERER_LABEL: Record<KubeRenderer, string> = { helm: "helm template", kustomize: "kustomize build" };

/**
 * Replaces the changed files that sit inside a source CI rendered at the commit under review with one
 * synthetic file per source holding the rendered output at both commits. Files outside every rendered source
 * are kept as they are. A source rendered only at the head is compared with nothing, and says so.
 */
export function withRenderedSources<T extends { path: string }>(changed: readonly T[], head: readonly RenderedSource[], base: readonly RenderedSource[]): { keep: T[]; rendered: KubeInputFile[] } {
  const sources = head.map((h) => h.source);
  const touched = new Set<string>(); const keep: T[] = [];
  for (const f of changed) {
    const s = sourceForPath(sources, f.path);
    if (s === null) keep.push(f); else touched.add(s);
  }
  const rendered: KubeInputFile[] = [];
  for (const h of head) {
    if (!touched.has(h.source)) continue;
    const b = base.find((x) => x.source === h.source && x.renderer === h.renderer) ?? null;
    const label = `${h.source === "." ? "repository root" : h.source} (rendered by ${RENDERER_LABEL[h.renderer]} in CI)`;
    rendered.push({
      path: label, before: b ? b.manifests : null, after: h.manifests,
      note: b ? `Rendered by ${RENDERER_LABEL[h.renderer]} in CI at both commits.` : `Rendered by ${RENDERER_LABEL[h.renderer]} in CI at this commit only: nothing to compare with at the live commit, so every object counts as new.`,
    });
  }
  return { keep, rendered };
}
