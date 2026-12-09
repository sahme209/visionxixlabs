import { describe, expect, it } from "vitest";
import { flaggerStatus, kubernetesAnswer, kubernetesExternalKey, kubernetesTarget, parseFlaggerWebhook, parseKubernetesWaiting } from "../kubernetesGate";

const ask = { source: "argocd", cluster: "prod-eu-1", namespace: "web", name: "web-app", commit: "ABCDEF1234567", repository: "acme/web", environment: "production" };

describe("parseKubernetesWaiting", () => {
  it("reads the gate Job's question and keys it by workload, revision and step", () => {
    const p = parseKubernetesWaiting(ask);
    expect(p).toMatchObject({ ok: true, value: { source: "argocd", commit: "abcdef1234567", revision: "abcdef1234567", step: "rollout", repository: "acme/web" } });
    if (!p.ok) throw new Error("parse");
    expect(kubernetesExternalKey(p.value)).toBe("prod-eu-1/web/web-app@abcdef1234567#rollout");
    expect(kubernetesTarget(p.value)).toBe("Kubernetes prod-eu-1/web/web-app → acme/web@abcdef123456");
  });
  it("refuses a question with no revision, so one approval never covers the next rollout", () => {
    expect(parseKubernetesWaiting({ ...ask, commit: "" })).toEqual({ ok: false, error: "revision_required" });
    expect(parseKubernetesWaiting({ ...ask, commit: "", revision: "sha256:abc" })).toMatchObject({ ok: true, value: { revision: "sha256:abc", commit: null } });
  });
  it("refuses names Kubernetes would refuse and unknown sources", () => {
    expect(parseKubernetesWaiting({ ...ask, namespace: "Web" })).toEqual({ ok: false, error: "invalid_namespace" });
    expect(parseKubernetesWaiting({ ...ask, name: "-x" })).toEqual({ ok: false, error: "invalid_name" });
    expect(parseKubernetesWaiting({ ...ask, cluster: "a b" })).toEqual({ ok: false, error: "invalid_cluster" });
    expect(parseKubernetesWaiting({ ...ask, commit: "zzz" })).toEqual({ ok: false, error: "invalid_commit" });
    expect(parseKubernetesWaiting({ ...ask, repository: "nope" })).toEqual({ ok: false, error: "invalid_repository" });
    expect(parseKubernetesWaiting({ ...ask, source: "spinnaker" })).toEqual({ ok: false, error: "invalid_source" });
    expect(parseKubernetesWaiting({ ...ask, step: "later" })).toEqual({ ok: false, error: "invalid_step" });
    expect(parseKubernetesWaiting([])).toEqual({ ok: false, error: "invalid_body" });
  });
});

describe("parseFlaggerWebhook", () => {
  it("takes cluster, environment and commit from the Canary's webhook metadata", () => {
    const p = parseFlaggerWebhook({ name: "podinfo", namespace: "test", phase: "Progressing", checksum: "85d557f47b", metadata: { cluster: "c1", environment: "staging", commit: "1234567abc", repository: "acme/podinfo", step: "promotion", v19_api_key: "secret" } });
    expect(p).toMatchObject({ ok: true, value: { source: "flagger", name: "podinfo", namespace: "test", revision: "1234567abc", step: "promotion", environment: "staging" } });
    expect(JSON.stringify(p)).not.toContain("secret");
  });
  it("falls back to Flagger's checksum as the revision", () => {
    expect(parseFlaggerWebhook({ name: "podinfo", namespace: "test", checksum: "85d557f47b", metadata: { cluster: "c1" } })).toMatchObject({ ok: true, value: { revision: "85d557f47b", commit: null } });
    expect(parseFlaggerWebhook({ name: "podinfo", namespace: "test", metadata: { cluster: "c1" } })).toEqual({ ok: false, error: "revision_required" });
  });
});

describe("kubernetesAnswer", () => {
  it("approves, refuses or says why it waits", () => {
    expect(kubernetesAnswer({ state: "reported", result: "succeeded", lastError: null }, null)).toMatchObject({ decision: "approved", retryAfterSeconds: null });
    expect(kubernetesAnswer({ state: "reported", result: "failed", lastError: "kubernetes_review_stop" }, null)).toMatchObject({ decision: "refused", reason: "kubernetes_review_stop" });
    expect(kubernetesAnswer({ state: "gave_up", result: null, lastError: "job_token_expired" }, null)).toMatchObject({ decision: "refused", reason: "job_token_expired" });
    const wait = kubernetesAnswer({ state: "waiting", result: null, lastError: null }, "production_guard_holds");
    expect(wait).toMatchObject({ decision: "waiting", retryAfterSeconds: 15 });
    expect(wait.message).toContain("production guard");
  });
  it("gives Flagger 200 only when approved", () => {
    expect(flaggerStatus({ decision: "approved", reason: "", message: "", retryAfterSeconds: null })).toBe(200);
    expect(flaggerStatus({ decision: "waiting", reason: "", message: "", retryAfterSeconds: 15 })).toBe(423);
    expect(flaggerStatus({ decision: "refused", reason: "", message: "", retryAfterSeconds: null })).toBe(403);
  });
});
