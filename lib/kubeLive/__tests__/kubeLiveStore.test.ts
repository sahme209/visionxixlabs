import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  clusterFindUnique: vi.fn(), clusterCreate: vi.fn(), clusterUpdate: vi.fn(), clusterFindMany: vi.fn(),
  objFindMany: vi.fn(), objDeleteMany: vi.fn(), objCreateMany: vi.fn(), gateFindMany: vi.fn(),
  envFindFirst: vi.fn(), execFindMany: vi.fn(), audit: vi.fn(), readManifests: vi.fn(), token: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  kubeCluster: { findUnique: m.clusterFindUnique, create: m.clusterCreate, update: m.clusterUpdate, findMany: m.clusterFindMany },
  kubeLiveObject: { findMany: m.objFindMany, deleteMany: m.objDeleteMany, createMany: m.objCreateMany },
  externalDeployGate: { findMany: m.gateFindMany },
  environment: { findFirst: m.envFindFirst },
  deploymentExecution: { findMany: m.execFindMany },
  $transaction: (ops: unknown[]) => Promise.all(ops),
} }));
vi.mock("@/lib/security/credentialVault", () => ({ decryptScopedCredential: (enc: string) => enc }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/externalGates/externalGateService", () => ({ gateVaultContext: () => "ctx" }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ parseRepositoryFullName: (r: string) => { const [owner, repo] = r.split("/"); return { owner, repo }; }, resolveTenantScopedToken: m.token }));
vi.mock("@/lib/kubeReview/kubeReviewRead", () => ({ readManifestsAt: m.readManifests }));

import { readKubernetesLive, saveAgentReport } from "../kubeLiveStore";
import { parseAgentReport } from "../kubeLiveKernel";

const now = new Date("2026-12-12T10:00:00Z");
const spec = { replicas: 3, template: { spec: { containers: [{ name: "web", image: "acme/web:1" }] } } };
const row = (over: Record<string, unknown>) => ({ apiVersion: "apps/v1", kind: "Deployment", namespace: "web", name: "web", generation: 1, labels: {}, spec, status: {}, revision: null, warnings: [], health: "healthy", healthReason: "3 of 3 replicas available.", firstSeenAt: now, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  m.token.mockResolvedValue({ ok: true, token: "t" });
  m.clusterFindMany.mockResolvedValue([{ id: "c1", name: "prod-eu-1", environment: "production", agentVersion: "0.1.0", namespaces: ["web"], unreadable: [], truncated: false, lastReportAt: new Date("2026-12-12T09:59:30Z") }]);
});

describe("saveAgentReport", () => {
  it("creates the cluster on its first report, keeps when each object was first seen and audits once", async () => {
    const first = new Date("2026-12-01T00:00:00Z");
    m.clusterFindUnique.mockResolvedValue(null);
    m.clusterCreate.mockResolvedValue({ id: "c1" });
    m.objFindMany.mockResolvedValue([{ kind: "Deployment", namespace: "web", name: "web", firstSeenAt: first }]);
    const parsed = parseAgentReport({ cluster: "prod-eu-1", agentVersion: "0.1.0", namespaces: ["web"], objects: [{ apiVersion: "apps/v1", kind: "Deployment", namespace: "web", name: "web", spec, status: { updatedReplicas: 3, availableReplicas: 3 } }, { apiVersion: "v1", kind: "Service", namespace: "web", name: "web", spec: {}, status: {} }] });
    if (!parsed.ok) throw new Error(parsed.error);
    const out = await saveAgentReport({ organizationId: "org1", apiKeyId: "k1" }, parsed.value, now);
    expect(out).toEqual({ clusterId: "c1", objects: 2, intervalSeconds: 30 });
    const data = m.objCreateMany.mock.calls[0][0].data as Array<{ name: string; kind: string; firstSeenAt: Date; health: string }>;
    expect(data.find((d) => d.kind === "Deployment")).toMatchObject({ firstSeenAt: first, health: "healthy" });
    expect(data.find((d) => d.kind === "Service")?.firstSeenAt).toEqual(now);
    expect(m.objDeleteMany).toHaveBeenCalledWith({ where: { clusterId: "c1" } });
    expect(m.audit.mock.calls[0][1]).toMatchObject({ kind: "kubernetes_agent.connected" });
  });
});

describe("readKubernetesLive", () => {
  it("compares with the commit a V19 gate let through and says what drifted", async () => {
    m.gateFindMany.mockResolvedValue([{ externalKey: "prod-eu-1/argocd/web@3f2a91c#rollout", callbackEncrypted: JSON.stringify({ repository: "acme/web", commit: "3f2a91c0" }) }]);
    m.objFindMany.mockResolvedValue([row({ spec: { ...spec, replicas: 5 } }), row({ kind: "ConfigMap", name: "scratch", spec: { data: {} } }), row({ apiVersion: "argoproj.io/v1alpha1", kind: "Application", namespace: "argocd", revision: "9999999aa" })]);
    m.readManifests.mockResolvedValue({ complete: true, objects: [{ kind: "Deployment", namespace: "web", name: "web", body: { spec }, file: "k8s/web.yaml" }, { kind: "Deployment", namespace: "web", name: "worker", body: { spec }, file: "k8s/worker.yaml" }] });
    const { clusters } = await readKubernetesLive("org1", now);
    const c = clusters[0];
    expect(c.live).toBe(true);
    expect(c.approved).toEqual({ read: "complete", sources: [{ repository: "acme/web", commit: "3f2a91c0", how: "gate" }] });
    const by = (k: string) => c.objects.find((o) => o.kind === k)!;
    expect(by("Deployment")).toMatchObject({ drift: "drifted", driftPaths: ["spec.replicas"] });
    expect(by("ConfigMap").drift).toBe("not_approved");
    expect(by("Application").revision).toMatchObject({ state: "other_revision" });
    expect(c.missing.map((x) => x.name)).toEqual(["worker"]);
    expect(c.sentence).toContain("running a revision V19 did not approve");
  });
  it("falls back to the environment's last V19 deploy, and never calls anything unapproved when GitHub can't be read", async () => {
    m.gateFindMany.mockResolvedValue([]);
    m.envFindFirst.mockResolvedValue({ id: "env1" });
    m.execFindMany.mockResolvedValue([{ repositoryFullName: "github:acme/api", sourceCommitSha: "ABCDEF1" }]);
    m.token.mockResolvedValue({ ok: false });
    m.objFindMany.mockResolvedValue([row({ namespace: "api", name: "api" })]);
    const { clusters } = await readKubernetesLive("org1", now);
    expect(clusters[0].approved).toEqual({ read: "unreadable", sources: [{ repository: "acme/api", commit: "abcdef1", how: "deploy" }] });
    expect(clusters[0].objects[0].drift).toBe("not_checked");
    expect(clusters[0].missing).toEqual([]);
  });
});
