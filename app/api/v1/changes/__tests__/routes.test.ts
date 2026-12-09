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
const idem = vi.hoisted(() => ({
  claim: vi.fn(),
  complete: vi.fn(async () => {}),
  release: vi.fn(async () => {}),
}));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: idem.claim, completeIdempotencySlot: idem.complete, releaseIdempotencySlot: idem.release }));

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

describe("POST /api/v1/changes/observed Azure Event Grid", () => {
  const eg = (type: string, body: unknown, auth = true) => new NextRequest("http://localhost/api/v1/changes/observed", { method: "POST", headers: { "aeg-event-type": type, ...(auth ? { authorization: "Bearer k" } : {}) }, body: JSON.stringify(body) });
  it("answers the validation handshake with the code and nothing else, without a key", async () => {
    m.auth.mockClear();
    const res = await observedPOST(eg("SubscriptionValidation", [{ eventType: "Microsoft.EventGrid.SubscriptionValidationEvent", data: { validationCode: "512d38b6-c7b8-40c8-89fe-f46f9e9622b6" } }], false));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ validationResponse: "512d38b6-c7b8-40c8-89fe-f46f9e9622b6" });
    expect(m.auth).not.toHaveBeenCalled();
    expect((await observedPOST(eg("SubscriptionValidation", [{ eventType: "Other", data: { validationCode: "x" } }], false))).status).toBe(400);
    expect((await observedPOST(eg("SubscriptionValidation", [{ eventType: "Microsoft.EventGrid.SubscriptionValidationEvent", data: { validationCode: "<script>" } }], false))).status).toBe(400);
  });
  it("reads a notification batch as azure_activity records, behind the key", async () => {
    m.auth.mockResolvedValue({ ok: true, organizationId: "org_1" });
    m.ingest.mockResolvedValue({ ok: true, summary: { received: 1, changes: 1, ignored: 0, unwatched: 0, duplicates: 0, explained: 0, unexplained: 1, unexplainedIds: ["o1"] } });
    const event = { id: "e1", eventType: "Microsoft.Resources.ResourceWriteSuccess", eventTime: "2026-12-01T10:00:00Z", subject: "/subscriptions/s1/resourceGroups/rg/providers/Microsoft.Network/networkSecurityGroups/nsg", data: { operationName: "Microsoft.Network/networkSecurityGroups/write", resourceUri: "/subscriptions/s1/resourceGroups/rg/providers/Microsoft.Network/networkSecurityGroups/nsg", status: "Succeeded", subscriptionId: "s1", claims: { "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn": "alex@example.com" } } };
    const res = await observedPOST(eg("Notification", [event, { ...event, id: "e2", eventType: "Microsoft.Resources.ResourceWriteFailure" }]));
    expect(res.status).toBe(200);
    expect(m.ingest).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "azure_activity", records: [expect.objectContaining({ eventDataId: "e1", caller: "alex@example.com", operationName: "Microsoft.Network/networkSecurityGroups/write" })] }));
  });
  it("refuses a notification without a key", async () => {
    m.auth.mockResolvedValue({ ok: false, reason: "missing_api_key", httpStatus: 401 });
    expect((await observedPOST(eg("Notification", [], false))).status).toBe(401);
  });
});

describe("POST /api/v1/changes/observed Cloudflare Logpush", () => {
  const ACCT = "0123456789abcdef0123456789abcdef";
  const cf = (body: Buffer | string, query = `provider=cloudflare_audit&account=${ACCT}`, auth = true) =>
    observedPOST(new NextRequest(`http://localhost/api/v1/changes/observed?${query}`, { method: "POST", headers: auth ? { authorization: "Bearer k" } : {}, body: typeof body === "string" ? body : new Uint8Array(body) }));
  const rec = (id: string, extra: Record<string, unknown> = {}) => ({ AuditLogID: id, AccountID: ACCT, ActionTimestamp: "2026-12-03T10:00:00Z", ActionType: "update", ActionResult: "success", ActorEmail: "a@x.com", ResourceType: "dns_record", ...extra });
  const ndjson = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

  it("accepts the job's gzipped validation upload without ingesting", async () => {
    const { gzipSync } = await import("node:zlib");
    const res = await cf(gzipSync(Buffer.from('{"content":"tests"}')));
    expect(res.status).toBe(200);
    expect((await res.json()).data.validation).toBe(true);
    expect(m.ingest).not.toHaveBeenCalled();
  });

  it("reads gzipped NDJSON, fills the account for old records and refuses other accounts", async () => {
    const { gzipSync } = await import("node:zlib");
    const other = rec("c3", { AccountID: "f".repeat(32) });
    const old = { ID: "c2", When: "2026-12-03T10:00:00Z", ActionType: "delete", ActionResult: true, ResourceType: "zone" };
    const res = await cf(gzipSync(Buffer.from(ndjson([rec("c1"), old, other]) + "not json\n")));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual(expect.objectContaining({ received: 3, otherAccount: 1, unreadable: 1 }));
    expect(m.ingest).toHaveBeenCalledTimes(1);
    const call = m.ingest.mock.calls[0] as unknown as [{ provider: string; records: Record<string, unknown>[] }];
    expect(call[0].provider).toBe("cloudflare_audit");
    expect(call[0].records.map((r) => r.AuditLogID ?? r.ID)).toEqual(["c1", "c2"]);
    expect(call[0].records[1].AccountID).toBe(ACCT);
  });

  it("splits large batches into chunks of 500", async () => {
    const rows = Array.from({ length: 1201 }, (_, i) => rec(`c${i}`));
    const res = await cf(ndjson(rows));
    expect(res.status).toBe(200);
    expect(m.ingest).toHaveBeenCalledTimes(3);
  });

  it("needs the key, an account id and readable gzip, and refuses a gzip bomb", async () => {
    const { gzipSync } = await import("node:zlib");
    m.auth.mockResolvedValueOnce({ ok: false, reason: "missing_key", httpStatus: 401 });
    expect((await cf(ndjson([rec("c1")]), undefined, false)).status).toBe(401);
    expect((await cf(ndjson([rec("c1")]), "provider=cloudflare_audit")).status).toBe(422);
    expect((await cf(ndjson([rec("c1")]), "provider=cloudflare_audit&account=xyz")).status).toBe(422);
    expect((await cf(Buffer.from([0x1f, 0x8b, 1, 2, 3]))).status).toBe(400);
    expect((await cf(gzipSync(Buffer.alloc(40 * 1024 * 1024, 32)))).status).toBe(400);
    expect((await cf(""))).toHaveProperty("status", 400);
    expect(m.ingest).not.toHaveBeenCalled();
  });

  it("returns 503 when ingest fails so Cloudflare retries", async () => {
    m.ingest.mockResolvedValueOnce({ ok: false, error: "changes_unavailable" } as never);
    expect((await cf(ndjson([rec("c1")]))).status).toBe(503);
  });
});

describe("POST /api/v1/changes with an Idempotency-Key", () => {
  const keyed = (key: string, body: unknown = valid) => new NextRequest("http://localhost/api/v1/changes", { method: "POST", headers: { authorization: "Bearer k", "idempotency-key": key }, body: JSON.stringify(body) });

  it("files the change once and keeps the answer for the retry", async () => {
    idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot1" });
    const res = await submitPOST(keyed("ci-run-42:change"));
    expect(res.status).toBe(201);
    expect(idem.complete).toHaveBeenCalledWith(expect.objectContaining({ recordId: "slot1", status: "completed", responseStatus: 201, responseBody: { ok: true, data: { id: "chg1", decision: "allowed" } } }));
  });

  it("a retry gets the first answer back without filing a second change", async () => {
    idem.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 200, cachedResponse: { httpStatus: 201, body: { ok: true, data: { id: "chg1" } } }, message: "" }, recordId: null });
    const res = await submitPOST(keyed("ci-run-42:change"));
    expect(res.status).toBe(201);
    expect(res.headers.get("x-vxl-idempotent-replay")).toBe("true");
    expect((await res.json()).data.id).toBe("chg1");
    expect(m.submit).not.toHaveBeenCalled();
  });

  it("a server error or a throw gives the key back so the retry runs again", async () => {
    idem.claim.mockResolvedValue({ decision: { kind: "no_record", message: "" }, recordId: "slot2" });
    m.submit.mockResolvedValueOnce({ ok: false, status: 503, error: "changes_unavailable" } as never);
    expect((await submitPOST(keyed("ci-run-43:change"))).status).toBe(503);
    expect(idem.release).toHaveBeenCalledWith("slot2");
    expect(idem.complete).not.toHaveBeenCalled();
    m.submit.mockRejectedValueOnce(new Error("db down"));
    await expect(submitPOST(keyed("ci-run-44:change"))).rejects.toThrow("db down");
    expect(idem.release).toHaveBeenCalledTimes(2);
  });

  it("a refusal (4xx) is kept like a success", async () => {
    idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot3" });
    m.submit.mockResolvedValueOnce({ ok: false, status: 404, error: "environment_not_found" } as never);
    expect((await submitPOST(keyed("ci-run-45:change"))).status).toBe(404);
    expect(idem.complete).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", responseStatus: 404 }));
  });

  it("refuses a malformed key, a key still in flight and a key reused with another body", async () => {
    expect((await submitPOST(keyed("short"))).status).toBe(400);
    idem.claim.mockResolvedValueOnce({ decision: { kind: "in_flight", httpStatus: 409, message: "" }, recordId: null });
    expect((await submitPOST(keyed("ci-run-46:change"))).status).toBe(409);
    idem.claim.mockResolvedValueOnce({ decision: { kind: "body_mismatch", httpStatus: 422, message: "" }, recordId: null });
    expect((await submitPOST(keyed("ci-run-46:change", { ...valid, blastRadiusPercent: 50 }))).status).toBe(422);
    expect(m.submit).not.toHaveBeenCalled();
  });
});
