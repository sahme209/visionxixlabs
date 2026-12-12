import { describe, expect, it } from "vitest";
// The very file the agent runs in the cluster: V19 and the cluster decide by the same rules.
import { decideAdmission, imagesOf, sameImage } from "../../../deploy/kubernetes/v19-agent/files/admission.mjs";
import { admissionSentence, buildAdmissionPolicy, parseAdmissionRecords, specImages } from "../admissionPolicy";
import { parseAgentReport } from "../kubeLiveKernel";

const NOW = Date.parse("2026-12-12T12:00:00Z");
const settings = { mode: "enforce", whenUnknown: "allow", exemptUsers: ["system:serviceaccount:kube-system:*"], maxPolicyAgeMs: 15 * 60_000 };
const dep = (image: string, extra: Record<string, unknown> = {}) => ({ metadata: { name: "web", namespace: "shop" }, spec: { replicas: 2, template: { spec: { containers: [{ name: "web", image }], ...extra } } } });
const req = (object: unknown, over: Record<string, unknown> = {}) => ({ uid: "u1", operation: "CREATE", kind: { kind: "Deployment" }, namespace: "shop", userInfo: { username: "dana@example.com" }, object, ...over });
const policy = buildAdmissionPolicy(
  [{ kind: "Deployment", namespace: "shop", spec: dep("ghcr.io/acme/web:1.2.0").spec }],
  [{ kind: "Deployment", namespace: "shop", spec: dep("ghcr.io/acme/worker@sha256:" + "a".repeat(64)).spec }],
  "complete", new Date(NOW - 60_000),
);

describe("admission guard policy (V19's side)", () => {
  it("lists approved and already-running images per namespace", () => {
    expect(policy.known).toBe(true);
    expect(policy.images.shop).toEqual(["ghcr.io/acme/web:1.2.0", "ghcr.io/acme/worker@sha256:" + "a".repeat(64)]);
  });
  it("is not known unless V19 read everything it approved", () => {
    for (const read of ["partial", "unreadable", "none"] as const) {
      const p = buildAdmissionPolicy([], [], read, new Date(NOW));
      expect(p.known).toBe(false);
      expect(p.reason).toBeTruthy();
    }
  });
  it("reads images from every workload shape", () => {
    expect(specImages("CronJob", { jobTemplate: { spec: { template: { spec: { initContainers: [{ image: "a:1" }], containers: [{ image: "b:2" }] } } } } })).toEqual(["a:1", "b:2"]);
    expect(specImages("Pod", { containers: [{ image: "c:3" }] })).toEqual(["c:3"]);
    expect(imagesOf("CronJob", { spec: { jobTemplate: { spec: { template: { spec: { containers: [{ image: "b:2" }] } } } } } })).toEqual(["b:2"]);
  });
});

describe("admission guard decision (the cluster's side)", () => {
  it("lets the approved image in", () => {
    expect(decideAdmission(req(dep("ghcr.io/acme/web:1.2.0")), policy, settings, NOW)).toMatchObject({ allowed: true, record: null });
  });
  it("refuses an unapproved image in enforce mode, with the reason and a record for V19", () => {
    const out = decideAdmission(req(dep("ghcr.io/acme/web:1.3.0-hotfix")), policy, settings, NOW);
    expect(out.allowed).toBe(false);
    expect(out.message).toContain("ghcr.io/acme/web:1.3.0-hotfix is not in a manifest V19 approved for shop");
    expect(out.record).toMatchObject({ decision: "denied", namespace: "shop", kind: "Deployment", name: "web", user: "dana@example.com" });
  });
  it("only warns in warn mode", () => {
    const out = decideAdmission(req(dep("evil:1")), policy, { ...settings, mode: "warn" }, NOW);
    expect(out).toMatchObject({ allowed: true, record: { decision: "warned" } });
    expect(out.warnings[0]).toContain("warn only");
  });
  it("lets updates that bring no new image through (scaling, restarts)", () => {
    const old = dep("evil:1");
    expect(decideAdmission(req({ ...old, spec: { ...old.spec, replicas: 5 } }, { operation: "UPDATE", oldObject: old }), policy, settings, NOW).allowed).toBe(true);
  });
  it("checks only images new in an update", () => {
    const out = decideAdmission(req(dep("ghcr.io/acme/web:1.2.0", { initContainers: [{ name: "x", image: "evil:2" }] }), { operation: "UPDATE", oldObject: dep("ghcr.io/acme/web:1.2.0") }), policy, settings, NOW);
    expect(out.allowed).toBe(false);
    expect(out.record?.images).toEqual(["evil:2"]);
  });
  it("never looks at controller-owned pods, deletes, other kinds or exempt users", () => {
    const pod = { metadata: { name: "web-x", ownerReferences: [{ controller: true }] }, spec: { containers: [{ image: "evil:1" }] } };
    expect(decideAdmission(req(pod, { kind: { kind: "Pod" } }), policy, settings, NOW).allowed).toBe(true);
    expect(decideAdmission(req(dep("evil:1"), { operation: "DELETE" }), policy, settings, NOW).allowed).toBe(true);
    expect(decideAdmission(req(dep("evil:1"), { kind: { kind: "Service" } }), policy, settings, NOW).allowed).toBe(true);
    expect(decideAdmission(req(dep("evil:1"), { userInfo: { username: "system:serviceaccount:kube-system:replicaset-controller" } }), policy, settings, NOW).allowed).toBe(true);
    const bare = { metadata: { name: "debug" }, spec: { containers: [{ image: "evil:1" }] } };
    expect(decideAdmission(req(bare, { kind: { kind: "Pod" } }), policy, settings, NOW).allowed).toBe(false);
  });
  it("treats a missing, stale or incomplete policy as not known, never as approved", () => {
    const stale = { ...policy, issuedAt: new Date(NOW - 16 * 60_000).toISOString() };
    const partial = buildAdmissionPolicy([], [], "partial", new Date(NOW));
    for (const p of [null, stale, partial]) {
      const allow = decideAdmission(req(dep("ghcr.io/acme/web:1.2.0")), p, settings, NOW);
      expect(allow).toMatchObject({ allowed: true, record: { decision: "unknown_allowed" } });
      expect(allow.warnings[0]).toContain("not known");
      expect(decideAdmission(req(dep("ghcr.io/acme/web:1.2.0")), p, { ...settings, whenUnknown: "deny" }, NOW)).toMatchObject({ allowed: false, record: { decision: "unknown_denied" } });
    }
  });
  it("matches images by registry defaults and by digest", () => {
    expect(sameImage("nginx", "docker.io/library/nginx:latest")).toBe(true);
    expect(sameImage("index.docker.io/library/nginx:1.27", "nginx:1.27")).toBe(true);
    expect(sameImage("ghcr.io/acme/worker@sha256:" + "a".repeat(64), "ghcr.io/acme/worker:2@sha256:" + "a".repeat(64))).toBe(true);
    expect(sameImage("ghcr.io/acme/worker:2", "ghcr.io/acme/worker:2@sha256:" + "a".repeat(64))).toBe(false);
    expect(sameImage("ghcr.io/acme/web@sha256:" + "b".repeat(64), "ghcr.io/acme/web:1.2.0")).toBe(false);
    expect(sameImage("localhost:5000/web:1", "localhost:5000/web:1")).toBe(true);
    expect(sameImage("evil.io/acme/web:1.2.0", "ghcr.io/acme/web:1.2.0")).toBe(false);
  });
});

describe("admission records back in V19", () => {
  it("keeps well-formed records only, bounded, and words them plainly", () => {
    const good = { at: "2026-12-12T12:00:00Z", decision: "denied", namespace: "shop", kind: "Deployment", name: "web", user: "dana", images: ["evil:1"], reason: "evil:1 is not approved" };
    const recs = parseAdmissionRecords([good, { ...good, decision: "approved" }, { ...good, images: [] }, { ...good, at: "x" }, ...Array(60).fill(good)]);
    expect(recs).toHaveLength(47);
    expect(admissionSentence("prod-eu", recs[0])).toBe("The V19 admission guard in prod-eu refused Deployment shop/web by dana: evil:1 is not approved.");
  });
  it("comes through the agent report", () => {
    const r = parseAgentReport({ cluster: "prod-eu", agentVersion: "0.2.0", objects: [], admission: true, admissions: [{ at: "2026-12-12T12:00:00Z", decision: "warned", namespace: "shop", kind: "Job", name: "j", user: "u", images: ["a:1"], reason: "r" }] });
    expect(r.ok && r.value.wantsAdmission).toBe(true);
    expect(r.ok && r.value.admissions[0].decision).toBe("warned");
  });
});
