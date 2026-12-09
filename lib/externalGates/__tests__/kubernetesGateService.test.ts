import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn(),
  envFindFirst: vi.fn(), reqUpdateMany: vi.fn(),
  createRequest: vi.fn(), getRequest: vi.fn(), audit: vi.fn(), reviewChange: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  externalDeployGate: { findUnique: m.findUnique, findMany: m.findMany, create: m.create, updateMany: m.updateMany, update: m.update },
  environment: { findFirst: m.envFindFirst },
  agentGatewayRequest: { updateMany: m.reqUpdateMany },
} }));
vi.mock("@/lib/security/customerKeyServer", () => ({ encryptSecretValue: vi.fn(), decryptSecretValue: vi.fn() }));
vi.mock("@/lib/security/credentialVault", () => ({
  encryptScopedCredential: (plain: string, ctx: string) => `enc|${ctx}|${plain}`,
  decryptScopedCredential: (enc: string, ctx: string) => { const [, c, ...rest] = enc.split("|"); if (c !== ctx) throw new Error("context"); return rest.join("|"); },
}));
vi.mock("@/lib/webhooks/selectDeliveriesForEvent", () => ({ checkWebhookDestination: vi.fn() }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ createGatewayRequest: m.createRequest, getGatewayRequest: m.getRequest }));
vi.mock("@/lib/reach/reachRead", () => ({ reviewKubernetesChange: m.reviewChange }));
const lane = vi.hoisted(() => ({ turn: vi.fn(), started: vi.fn(), abandon: vi.fn(), finish: vi.fn() }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ externalGateLaneTurn: lane.turn, markExternalGateStarted: lane.started, abandonExternalGateClaims: lane.abandon, finishExternalGateClaims: lane.finish }));

import { askKubernetesGate } from "../kubernetesGateService";
import { finishExternalRun } from "../externalGateService";
import { parseKubernetesWaiting, type KubernetesWaiting } from "../kubernetesGate";

const caller = { organizationId: "org1", apiKeyId: "key1" };
const now = new Date("2026-12-08T21:00:00Z");
const w = (over: Record<string, unknown> = {}): KubernetesWaiting => { const p = parseKubernetesWaiting({ source: "argocd", cluster: "prod-eu-1", namespace: "web", name: "web", commit: "abcdef1234567", repository: "acme/web", environment: "production", ...over }); if (!p.ok) throw new Error(p.error); return p.value; };
const stopReport = { verdict: "stop", sentence: "Deletes the data volume web-data.", findings: [{ rule: "data-delete", action: "block" }, { rule: "image-latest", action: "warn" }] };

let rows: Record<string, Record<string, unknown>>;
beforeEach(() => {
  vi.clearAllMocks();
  rows = {};
  lane.turn.mockResolvedValue({ kind: "go", claimId: null });
  m.findUnique.mockImplementation(async ({ where }: { where: { id?: string; provider_externalKey?: { externalKey: string } } }) => where.id ? rows[where.id] ?? null : Object.values(rows).find((r) => r.externalKey === where.provider_externalKey?.externalKey) ?? null);
  m.findMany.mockResolvedValue([]);
  m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: "gate1", state: "waiting", result: null, lastError: null, attempts: 0, nextAttemptAt: new Date(0), ...data }; rows.gate1 = row; return row; });
  m.updateMany.mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { if (rows[where.id]) Object.assign(rows[where.id], data); return { count: 1 }; });
  m.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { const d = { ...data }; delete d.attempts; Object.assign(rows[where.id], d); return rows[where.id]; });
  m.envFindFirst.mockResolvedValue({ id: "env1", tags: ["k8s-block:image-latest"] });
  m.createRequest.mockResolvedValue({ ok: true, request: { id: "req1" } });
  m.reqUpdateMany.mockResolvedValue({ count: 1 });
  m.reviewChange.mockResolvedValue({ note: "No Kubernetes manifests changed between the two commits." });
});

describe("askKubernetesGate", () => {
  it("opens one V19 request on the first question and says it waits", async () => {
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    const r = await askKubernetesGate(caller, w(), {}, now);
    expect(r).toMatchObject({ ok: true, created: true, answer: { decision: "waiting", reason: "awaiting_approval" } });
    expect(m.createRequest).toHaveBeenCalledWith(caller, expect.objectContaining({ agentName: "argocd", actionKind: "deploy", environment: "production", target: "Kubernetes prod-eu-1/web/web → acme/web@abcdef123456" }), now);
    expect(m.createRequest.mock.calls[0][1].summary).toContain("Kubernetes change review: not checked. No Kubernetes manifests changed");
    expect(m.create.mock.calls[0][0].data).toMatchObject({ provider: "kubernetes", externalKey: "prod-eu-1/web/web@abcdef1234567#rollout" });
    expect(m.reviewChange).toHaveBeenCalledWith("org1", expect.objectContaining({ repository: "acme/web", head: "abcdef1234567", base: null, environmentId: "env1", tags: ["k8s-block:image-latest"] }));
  });

  it("answers later questions from the same gate and approves once the request is approved", async () => {
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    await askKubernetesGate(caller, w(), {}, now);
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    const r = await askKubernetesGate(caller, w(), {}, now);
    expect(r).toMatchObject({ ok: true, created: false, answer: { decision: "approved" } });
    expect(m.createRequest).toHaveBeenCalledTimes(1);
    expect(rows.gate1).toMatchObject({ state: "reported", result: "succeeded" });
  });

  it("refuses when the request is rejected", async () => {
    m.getRequest.mockResolvedValue({ status: "rejected", mayProceed: false, reason: "rejected" });
    expect(await askKubernetesGate(caller, w(), {}, now)).toMatchObject({ ok: true, answer: { decision: "refused", reason: "rejected" } });
  });

  it("waits for its turn when approved but the environment is busy", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    lane.turn.mockResolvedValue({ kind: "wait" });
    expect(await askKubernetesGate(caller, w(), {}, now)).toMatchObject({ ok: true, answer: { decision: "waiting", reason: "lane_busy" } });
  });

  it("refuses at once when the Kubernetes change review says stop, and closes the request", async () => {
    m.reviewChange.mockResolvedValue({ report: stopReport, base: "1111111111111111111111111111111111111111" });
    const r = await askKubernetesGate(caller, w(), {}, now);
    expect(r).toMatchObject({ ok: true, answer: { decision: "refused", reason: "kubernetes_review_stop" } });
    expect(m.create.mock.calls[0][0].data).toMatchObject({ state: "reported", result: "failed", lastError: "kubernetes_review_stop" });
    expect(m.reqUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "req1", status: "pending" }), data: expect.objectContaining({ status: "rejected", policyDecision: "deny" }) }));
    expect(m.reqUpdateMany.mock.calls[0][0].data.decisionNote).toContain("(data-delete)");
    expect(m.createRequest.mock.calls[0][1].summary).toContain("Kubernetes: policy says stop (Kubernetes change review). Deletes the data volume web-data.");
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "kubernetes_gate.review_stopped" }));
    expect(m.getRequest).not.toHaveBeenCalled();
  });

  it("compares with the commit V19 last let through for this workload", async () => {
    m.findMany.mockResolvedValue([{ externalKey: "prod-eu-1/web/web@9999999#rollout", callbackEncrypted: `enc|external-deploy-gate:org1:kubernetes:prod-eu-1/web/web@9999999#rollout|${JSON.stringify({ commit: "9999999", repository: "acme/web" })}` }]);
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    await askKubernetesGate(caller, w(), {}, now);
    expect(m.reviewChange).toHaveBeenCalledWith("org1", expect.objectContaining({ base: "9999999" }));
  });

  it("does not read the change without a repository and commit, and says so", async () => {
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    await askKubernetesGate(caller, w({ commit: "", repository: "", revision: "sha256:abc" }), {}, now);
    expect(m.reviewChange).not.toHaveBeenCalled();
    expect(m.createRequest.mock.calls[0][1].summary).toContain("No repository and commit given");
  });

  it("needs an environment and refuses another workspace's gate", async () => {
    expect(await askKubernetesGate(caller, w({ environment: "" }), {}, now)).toMatchObject({ ok: false, error: "environment_required" });
    rows.other = { id: "other", organizationId: "org2", externalKey: "prod-eu-1/web/web@abcdef1234567#rollout", state: "waiting" };
    expect(await askKubernetesGate(caller, w(), {}, now)).toMatchObject({ ok: false, error: "rollout_belongs_to_another_workspace", status: 409 });
  });
});

describe("finishExternalRun for Kubernetes", () => {
  it("frees the environment for the rollout V19 let through", async () => {
    m.findMany.mockResolvedValue([{ id: "gate1", label: "prod-eu-1 · web/web" }]);
    lane.finish.mockResolvedValue(1);
    const r = await finishExternalRun("kubernetes", caller, { cluster: "prod-eu-1", namespace: "web", name: "web", commit: "abcdef1234567" }, now);
    expect(r).toEqual({ ok: true, runs: 1, freed: 1 });
    expect(m.findMany.mock.calls[0][0].where).toMatchObject({ provider: "kubernetes", externalKey: { startsWith: "prod-eu-1/web/web@abcdef1234567#" } });
  });
});
