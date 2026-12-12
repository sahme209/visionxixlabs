import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { normaliseSource, parseRenderUpload, sealRenderedManifests, sourceForPath, withRenderedSources } from "../kubeRender";
import { reviewKubernetes } from "../kubeReviewKernel";
import { readKubeReview, readManifestsAt } from "../kubeReviewRead";

const COMMIT = "a".repeat(40);
const deployment = (image: string, privileged = false) => `apiVersion: apps/v1
kind: Deployment
metadata: { name: web, namespace: shop }
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: web
          image: ${image}
          securityContext: { privileged: ${privileged} }
`;
const secret = `apiVersion: v1
kind: Secret
metadata: { name: db, namespace: shop }
data: { password: dummyFakeValue00 }
stringData: { token: plain-token-value }
`;

describe("render uploads from CI", () => {
  it("accepts a render and seals every Secret value before anything is kept", () => {
    const r = parseRenderUpload({ repository: "acme/shop", commit: COMMIT.toUpperCase(), source: "./deploy/chart/", renderer: "helm", manifests: `${deployment("nginx@sha256:" + "1".repeat(64))}---\n${secret}` });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.commit).toBe(COMMIT);
    expect(r.value.source).toBe("deploy/chart");
    expect(r.value.objects).toBe(2);
    expect(r.value.sealedSecretValues).toBe(2);
    expect(r.value.manifests).not.toContain("dummyFakeValue00");
    expect(r.value.manifests).not.toContain("plain-token-value");
    expect(r.value.manifests).toMatch(/password: sha256:[0-9a-f]{64}/);
    expect(r.value.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses what it cannot trust, by name", () => {
    const base = { repository: "acme/shop", commit: COMMIT, source: "chart", renderer: "helm", manifests: deployment("nginx:1") };
    expect(parseRenderUpload(null)).toEqual({ ok: false, error: "invalid_body" });
    expect(parseRenderUpload({ ...base, repository: "nope" })).toEqual({ ok: false, error: "invalid_repository" });
    expect(parseRenderUpload({ ...base, commit: "abc123" })).toEqual({ ok: false, error: "invalid_commit" });
    expect(parseRenderUpload({ ...base, source: "../etc" })).toEqual({ ok: false, error: "invalid_source" });
    expect(parseRenderUpload({ ...base, renderer: "jsonnet" })).toEqual({ ok: false, error: "invalid_renderer" });
    expect(parseRenderUpload({ ...base, manifests: " " })).toEqual({ ok: false, error: "manifests_missing" });
    expect(parseRenderUpload({ ...base, manifests: "x".repeat(2 * 1024 * 1024 + 1) })).toEqual({ ok: false, error: "manifests_too_large" });
    expect(parseRenderUpload({ ...base, manifests: "a: [b" })).toEqual({ ok: false, error: "manifests_unreadable" });
    expect(parseRenderUpload({ ...base, manifests: "just: config" })).toEqual({ ok: false, error: "no_objects" });
    expect(parseRenderUpload({ ...base, manifests: deployment("{{ .Values.image }}") })).toEqual({ ok: false, error: "manifests_still_templated" });
  });

  it("seals idempotently", () => {
    const once = sealRenderedManifests(secret);
    const twice = once.ok ? sealRenderedManifests(once.value.manifests) : once;
    expect(once.ok && twice.ok && once.value.digest === twice.value.digest).toBe(true);
  });

  it("normalises source folders and finds the deepest one holding a path", () => {
    expect(normaliseSource(".")).toBe(".");
    expect(normaliseSource("/a/b/")).toBe("a/b");
    expect(normaliseSource("a/./b")).toBeNull();
    expect(sourceForPath(["deploy", "deploy/chart"], "deploy/chart/templates/x.yaml")).toBe("deploy/chart");
    expect(sourceForPath(["deploy"], "deployment.yaml")).toBeNull();
    expect(sourceForPath(["."], "anything.yaml")).toBe(".");
  });
});

describe("reviewing through a render", () => {
  it("reviews the rendered chart at both commits, not the templates", () => {
    const changed = [{ path: "deploy/chart/templates/deployment.yaml" }, { path: "deploy/chart/values.yaml" }, { path: "k8s/other.yaml" }];
    const { keep, rendered } = withRenderedSources(changed, [{ source: "deploy/chart", renderer: "helm", manifests: deployment("nginx:2", true) }], [{ source: "deploy/chart", renderer: "helm", manifests: deployment("nginx:1") }]);
    expect(keep.map((k) => k.path)).toEqual(["k8s/other.yaml"]);
    expect(rendered).toHaveLength(1);
    expect(rendered[0].note).toMatch(/at both commits/);
    const report = reviewKubernetes({ files: rendered });
    expect(report?.files[0]).toMatchObject({ state: "read", note: expect.stringMatching(/helm template/) });
    expect(report?.findings.some((f) => f.rule === "privileged")).toBe(true);
  });

  it("says when there was nothing to compare with at the live commit", () => {
    const { rendered } = withRenderedSources([{ path: "chart/values.yaml" }], [{ source: "chart", renderer: "kustomize", manifests: deployment("nginx:2") }], []);
    expect(rendered[0].before).toBeNull();
    expect(rendered[0].note).toMatch(/every object counts as new/);
  });

  it("leaves a template outside every rendered folder not checked", () => {
    const { keep, rendered } = withRenderedSources([{ path: "charts/a/templates/x.yaml" }], [{ source: "charts/b", renderer: "helm", manifests: deployment("nginx:1") }], []);
    expect(rendered).toEqual([]);
    expect(keep).toHaveLength(1);
    const report = reviewKubernetes({ files: [{ path: "charts/a/templates/x.yaml", before: null, after: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {{ .Release.Name }}\n" }] });
    expect(report?.files[0]).toMatchObject({ state: "not_checked", note: expect.stringMatching(/V19 render step/) });
  });
});

describe("readers use renders", () => {
  it("readKubeReview reviews a chart change through CI renders without fetching the templates", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("should not fetch"));
    const report = await readKubeReview({
      token: "t", owner: "acme", repo: "shop", base: "b", head: "h", tags: [],
      files: [{ path: "deploy/chart/templates/deployment.yaml" }],
      renders: { head: [{ source: "deploy/chart", renderer: "helm", manifests: deployment("nginx:2", true) }], base: [{ source: "deploy/chart", renderer: "helm", manifests: deployment("nginx:1") }] },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(report?.verdict).not.toBe("not_checked");
    expect(report?.objects).toEqual([expect.objectContaining({ kind: "Deployment", name: "web", change: "changed" })]);
    fetchSpy.mockRestore();
  });

  it("readManifestsAt takes rendered folders from the render and stays complete", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/git/trees/")) return new Response(JSON.stringify({ tree: [{ path: "deploy/chart/templates/deployment.yaml", type: "blob" }, { path: "deploy/chart/values.yaml", type: "blob" }] }), { status: 200 });
      throw new Error(`unexpected ${String(url)}`);
    });
    const out = await readManifestsAt({ token: "t", owner: "acme", repo: "shop", commit: COMMIT, renders: [{ source: "deploy/chart", renderer: "helm", manifests: deployment("nginx:1") }] });
    expect(out).toMatchObject({ complete: true, objects: [expect.objectContaining({ kind: "Deployment", name: "web", file: "deploy/chart (rendered by helm in CI)" })] });
    fetchSpy.mockRestore();
  });
});
