// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  submit: vi.fn(async () => ({ ok: true, status: 201, change: { id: "chg1", decision: "allowed" } })),
  outcome: vi.fn(async () => ({ ok: true, status: 200, change: { id: "chg1", status: "applied" } })),
  ingest: vi.fn(async () => ({ ok: true, summary: { received: 1, changes: 1, ignored: 0, unwatched: 0, duplicates: 0, explained: 0, unexplained: 1, unexplainedIds: ["obs1"] } })),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/changes/changeIntake", () => ({ submitChange: m.submit, recordOutcome: m.outcome, OUTCOMES: ["applied", "failed", "rolled_back"] }));
vi.mock("@/lib/changes/observedChangeStore", () => ({ ingestObservedChanges: m.ingest }));
import { POST as submitPOST } from "../route";
import { POST as outcomePOST } from "../[id]/outcome/route";
import { POST as observedPOST } from "../observed/route";

const req = (path: string, body: unknown) => new NextRequest(`http://localhost${path}`, { method: "POST", headers: { authorization: "Bearer k" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const valid = { environment: "production", kind: "feature_flag", target: "checkout.new-flow", summary: "Turn on the new checkout flow", contentHash: "a".repeat(64), blastRadiusPercent: 5, rollbackPlan: "Turn the flag back off" };
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: [] }); });

it("submits a change with the key's organization and change:submit scope", async () => {
  const res = await submitPOST(req("/api/v1/changes", valid));
  expect(res.status).toBe(201);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "change:submit" }));
  expect(m.submit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", apiKeyId: "key1", environmentSlug: "production", kind: "feature_flag", blastRadiusPercent: 5, emergency: false }));
});

it("refuses deployments, bad hashes, extra fields, bad JSON and emergencies without a reason", async () => {
  expect((await submitPOST(req("/api/v1/changes", { ...valid, kind: "deployment" }))).status).toBe(422);
  expect((await submitPOST(req("/api/v1/changes", { ...valid, contentHash: "xyz" }))).status).toBe(422);
  expect((await submitPOST(req("/api/v1/changes", { ...valid, skipApproval: true }))).status).toBe(422);
  expect((await submitPOST(req("/api/v1/changes", { ...valid, emergency: true }))).status).toBe(422);
  expect((await submitPOST(req("/api/v1/changes", "{not json"))).status).toBe(400);
  expect(m.submit).not.toHaveBeenCalled();
});

it("passes gate refusals through with their status", async () => {
  m.submit.mockResolvedValueOnce({ ok: false, status: 404, error: "environment_not_found" } as never);
  const res = await submitPOST(req("/api/v1/changes", valid));
  expect(res.status).toBe(404);
  expect((await res.json()).error).toBe("environment_not_found");
});

it("needs a change:submit key", async () => {
  m.auth.mockResolvedValue({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "change:submit" });
  expect((await submitPOST(req("/api/v1/changes", valid))).status).toBe(403);
});

it("records an outcome with health signals", async () => {
  const signals = { p95LatencyNowMs: 900, p95LatencyBeforeMs: 200, errorRateNow: 0.2, errorRateBefore: 0.01, saturationNow: 0.5, saturationBefore: 0.4, minutesSinceDeploy: 4, anomalyDetected: true };
  const res = await outcomePOST(req("/api/v1/changes/chg1/outcome", { outcome: "applied", signals }), { params: Promise.resolve({ id: "chg1" }) });
  expect(res.status).toBe(200);
  expect(m.outcome).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", changeId: "chg1", outcome: "applied", signals }));
  expect((await outcomePOST(req("/api/v1/changes/chg1/outcome", { outcome: "done" }), { params: Promise.resolve({ id: "chg1" }) })).status).toBe(422);
});

it("ingests audit records with change:observe and requires a cluster for Kubernetes", async () => {
  const res = await observedPOST(req("/api/v1/changes/observed", { provider: "aws_cloudtrail", records: [{ eventID: "e1" }] }));
  expect(res.status).toBe(200);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "change:observe" }));
  expect(m.ingest).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", provider: "aws_cloudtrail" }));
  expect((await observedPOST(req("/api/v1/changes/observed", { provider: "kubernetes_audit", records: [{}] }))).status).toBe(422);
  expect((await observedPOST(req("/api/v1/changes/observed", { provider: "aws_cloudtrail", records: [] }))).status).toBe(422);
});

describe("POST /api/v1/changes/observed native Kubernetes batch", () => {
  it("accepts an audit webhook EventList when the URL names the provider and cluster", async () => {
    m.auth.mockResolvedValue({ ok: true, organizationId: "org_1" });
    m.ingest.mockResolvedValue({ ok: true, summary: { received: 1, changes: 1, ignored: 0, unwatched: 0, duplicates: 0, explained: 1, unexplained: 0, unexplainedIds: [] } });
    const res = await observedPOST(req("/api/v1/changes/observed?provider=kubernetes_audit&cluster=prod-eu", { kind: "EventList", apiVersion: "audit.k8s.io/v1", items: [{ auditID: "a1" }] }));
    expect(res.status).toBe(200);
    expect(m.ingest).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "kubernetes_audit", cluster: "prod-eu", records: [{ auditID: "a1" }] }));
  });
  it("still requires the cluster and refuses an EventList without the provider in the URL", async () => {
    m.auth.mockResolvedValue({ ok: true, organizationId: "org_1" });
    expect((await observedPOST(req("/api/v1/changes/observed?provider=kubernetes_audit", { kind: "EventList", items: [{}] }))).status).toBe(422);
    expect((await observedPOST(req("/api/v1/changes/observed", { kind: "EventList", items: [{}] }))).status).toBe(422);
    expect((await observedPOST(req("/api/v1/changes/observed?provider=kubernetes_audit&cluster=x", { kind: "EventList", items: [] }))).status).toBe(422);
  });
});
