import { describe, expect, it } from "vitest";
import {
  KUBE_MAX_OBJECTS, clusterSentence, declaredDifferences, freshness, matchApproved, missingObjects, objectDrift, objectHealth, parseAgentReport,
  quantity, revisionState, sealObject, sealValue, approvedShape, type ApprovedObject, type KubeLiveObject,
} from "../kubeLiveKernel";

const report = (objects: unknown[], extra: Record<string, unknown> = {}) => ({ cluster: "prod-eu-1", agentVersion: "0.1.0", namespaces: ["web"], objects, ...extra });
const deployment = (over: Partial<KubeLiveObject> = {}): KubeLiveObject => ({
  apiVersion: "apps/v1", kind: "Deployment", namespace: "web", name: "web", generation: 4, labels: { app: "web" },
  spec: { replicas: 3, template: { spec: { containers: [{ name: "web", image: "acme/web@sha256:abc", resources: { limits: { cpu: "500m", memory: "1Gi" } } }] } } },
  status: { observedGeneration: 4, replicas: 3, updatedReplicas: 3, availableReplicas: 3 }, revision: null, warnings: [], ...over,
});
const approved = (over: Partial<ApprovedObject> = {}): ApprovedObject => ({
  kind: "Deployment", namespace: "web", name: "web", labels: { app: "web" },
  spec: { replicas: 3, template: { spec: { containers: [{ name: "web", image: "acme/web@sha256:abc", resources: { limits: { cpu: "0.5", memory: "1024Mi" } } }] } } },
  repository: "acme/web", commit: "3f2a91c0aa", file: "k8s/web.yaml", ...over,
});

describe("parseAgentReport", () => {
  it("reads a report and drops unknown kinds and duplicates", () => {
    const r = parseAgentReport(report([
      { apiVersion: "apps/v1", kind: "Deployment", namespace: "web", name: "web", spec: {}, status: {} },
      { apiVersion: "apps/v1", kind: "Deployment", namespace: "web", name: "web", spec: {}, status: {} },
      { apiVersion: "v1", kind: "Pod", namespace: "web", name: "web-1" },
    ]));
    expect(r.ok && r.value.objects).toHaveLength(1);
  });
  it("refuses Secrets outright", () => {
    expect(parseAgentReport(report([{ apiVersion: "v1", kind: "Secret", namespace: "web", name: "db" }]))).toEqual({ ok: false, error: "secrets_not_accepted" });
  });
  it("refuses bad clusters, versions and oversized reports", () => {
    expect(parseAgentReport({ ...report([]), cluster: "bad cluster" })).toEqual({ ok: false, error: "invalid_cluster" });
    expect(parseAgentReport({ ...report([]), agentVersion: "latest" })).toEqual({ ok: false, error: "invalid_agent_version" });
    expect(parseAgentReport(report(Array.from({ length: KUBE_MAX_OBJECTS + 1 }, (_, i) => ({ apiVersion: "v1", kind: "Service", namespace: "web", name: `s${i}` }))))).toEqual({ ok: false, error: "too_many_objects" });
  });
  it("seals env values and ConfigMap values even if the agent did not", () => {
    const r = parseAgentReport(report([
      { apiVersion: "apps/v1", kind: "Deployment", namespace: "web", name: "web", spec: { template: { spec: { containers: [{ name: "web", env: [{ name: "DB_PASSWORD", value: "hunter2" }, { name: "REF", valueFrom: { secretKeyRef: { name: "db", key: "pw" } } }] }] } } }, status: {} },
      { apiVersion: "v1", kind: "ConfigMap", namespace: "web", name: "cfg", spec: { data: { url: "https://x" } }, status: {} },
    ]));
    const text = JSON.stringify(r);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("https://x");
    expect(text).toContain(sealValue("hunter2"));
    expect(text).toContain("secretKeyRef");
  });
});

describe("objectHealth", () => {
  it("healthy when every replica is updated and available", () => expect(objectHealth(deployment()).health).toBe("healthy"));
  it("progressing while replicas update, degraded with a crash loop", () => {
    const rolling = deployment({ status: { observedGeneration: 4, updatedReplicas: 1, availableReplicas: 3 } });
    expect(objectHealth(rolling)).toMatchObject({ health: "progressing", reason: "1 of 3 replicas run the latest version." });
    expect(objectHealth({ ...rolling, warnings: [{ reason: "BackOff", message: "Back-off restarting failed container", count: 4, lastSeen: null }] }).health).toBe("degraded");
  });
  it("degraded when the rollout stopped making progress", () => {
    expect(objectHealth(deployment({ status: { conditions: [{ type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded" }] } })).health).toBe("degraded");
  });
  it("reads Argo CD, Flux, jobs and volume claims", () => {
    expect(objectHealth({ ...deployment(), kind: "Application", status: { health: { status: "Degraded" } } }).health).toBe("degraded");
    expect(objectHealth({ ...deployment(), kind: "Kustomization", status: { conditions: [{ type: "Ready", status: "True" }] } }).health).toBe("healthy");
    expect(objectHealth({ ...deployment(), kind: "Job", status: { conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded" }] } }).reason).toContain("BackoffLimitExceeded");
    expect(objectHealth({ ...deployment(), kind: "PersistentVolumeClaim", status: { phase: "Pending" } }).health).toBe("progressing");
  });
});

describe("drift", () => {
  it("quantities compare by value", () => {
    expect(quantity("500m")).toBeCloseTo(0.5);
    expect(quantity("1Gi")).toBe(quantity("1024Mi"));
    expect(quantity("web")).toBeNull();
  });
  it("in sync when every field the manifest sets matches, whatever the cluster added", () => {
    const live = deployment({ spec: { ...deployment().spec, strategy: { type: "RollingUpdate" }, template: { spec: { containers: [{ name: "web", image: "acme/web@sha256:abc", resources: { limits: { cpu: "500m", memory: "1Gi" } }, terminationMessagePath: "/dev/termination-log" }, { name: "istio-proxy", image: "istio/proxy" }] } } } });
    expect(objectDrift(live, approved(), "complete")).toMatchObject({ drift: "in_sync" });
  });
  it("names the fields that changed in the cluster", () => {
    const r = objectDrift(deployment({ spec: { ...deployment().spec, replicas: 5 }, labels: { app: "web2" } }), approved(), "complete");
    expect(r.drift).toBe("drifted");
    expect(r.paths).toEqual(["spec.replicas", "metadata.labels.app"]);
    expect(r.sentence).toContain("k8s/web.yaml at 3f2a91c");
  });
  it("a changed container image is drift, keyed by container name", () => {
    expect(declaredDifferences({ containers: [{ name: "web", image: "a:1" }] }, { containers: [{ name: "sidecar" }, { name: "web", image: "a:2" }] })).toEqual(["containers[web].image"]);
  });
  it("only a complete read lets a missing manifest mean not approved", () => {
    expect(objectDrift(deployment(), null, "complete").drift).toBe("not_approved");
    expect(objectDrift(deployment(), null, "partial").drift).toBe("not_checked");
    expect(objectDrift(deployment(), null, "unreadable").drift).toBe("not_checked");
    expect(objectDrift(deployment(), null, "none").sentence).toContain("approved nothing");
  });
  it("ConfigMap values compare by fingerprint", () => {
    const shape = approvedShape("ConfigMap", { data: { url: "https://a" } });
    const live = { ...deployment(), kind: "ConfigMap" as const, spec: sealObject("ConfigMap", { data: { url: "https://b" } }) };
    const r = objectDrift(live, { ...approved(), kind: "ConfigMap", ...shape }, "complete");
    expect(r).toMatchObject({ drift: "drifted", paths: ["data.url"] });
    expect(JSON.stringify(r)).not.toContain("https://");
  });
  it("matches a manifest without a namespace by kind and name", () => {
    expect(matchApproved(deployment(), [approved({ namespace: null })])?.file).toBe("k8s/web.yaml");
    expect(matchApproved(deployment(), [approved({ kind: "Service" })])).toBeNull();
  });
  it("lists approved objects missing from a watched namespace only", () => {
    const list = [approved(), approved({ name: "worker" }), approved({ name: "elsewhere", namespace: "other" })];
    expect(missingObjects(list, [deployment()], ["web"], null).map((m) => m.name)).toEqual(["worker"]);
    expect(missingObjects([...list, approved({ name: "dns", namespace: "kube-system" })], [deployment()], "all", null).map((m) => m.name)).toEqual(["worker", "elsewhere"]);
  });
});

describe("revisions, freshness and the cluster sentence", () => {
  it("says whether the revision Argo CD runs is one V19 approved", () => {
    expect(revisionState("3f2a91c0aa11", ["3f2a91c"]).state).toBe("approved");
    expect(revisionState("9999999aaaa", ["3f2a91c"])).toMatchObject({ state: "other_revision" });
    expect(revisionState("9999999", []).state).toBe("no_gate");
    expect(revisionState(null, ["3f2a91c"]).state).toBe("not_known");
  });
  it("a quiet agent is as of its last report, never live", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    expect(freshness(new Date("2026-12-12T09:59:00Z"), now).live).toBe(true);
    expect(freshness(new Date("2026-12-12T09:50:00Z"), now)).toMatchObject({ live: false });
    expect(freshness(null, now).live).toBe(false);
  });
  it("leads with what went out without V19", () => {
    expect(clusterSentence({ objects: 12, degraded: 1, progressing: 0, drifted: 2, notApproved: 3, missing: 0, otherRevision: 1 }, true)).toBe("12 objects: 1 running a revision V19 did not approve, 2 changed in the cluster since V19 approved them, 1 degraded.");
    expect(clusterSentence({ objects: 3, degraded: 0, progressing: 0, drifted: 0, notApproved: 0, missing: 0, otherRevision: 0 }, false)).toContain("(as of the last report)");
  });
});
