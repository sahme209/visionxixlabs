// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  secure: vi.fn(async (): Promise<unknown[]> => []),
  events: vi.fn(async (): Promise<unknown[]> => []),
  claim: vi.fn(async () => ({ count: 1 })),
  update: vi.fn(async () => ({})),
  list: vi.fn(async (): Promise<unknown[]> => []),
  audit: vi.fn(async () => true),
  enrolled: vi.fn(async () => true),
  dest: vi.fn(async () => ({ ok: true })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { secureAuditRecord: { findMany: m.secure }, auditEvent: { findMany: m.events }, auditStream: { updateMany: m.claim, update: m.update, findMany: m.list } } }));
vi.mock("@/lib/security/fieldEncryption", () => ({ decryptField: (v: string) => v.replace("enc:", "") }));
vi.mock("@/lib/webhooks/selectDeliveriesForEvent", () => ({ checkWebhookDestination: m.dest }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ mayDeliverTenantWebhook: m.enrolled }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
import { deliverAuditStream, deliverAuditStreams } from "../auditStreamDeliver";

const now = new Date("2026-12-01T10:00:00.000Z");
const stream = (over: Record<string, unknown> = {}) => ({ id: "s1", organizationId: "o", name: "splunk", kind: "splunk_hec", url: "https://splunk.acme.com/services/collector/event", tokenEncrypted: "enc:hec", cursorAt: new Date("2026-12-01T09:00:00.000Z"), cursorId: "", consecutiveFailures: 0, lastAttemptAt: null, ...over });
const ev = (id: string, at: string) => ({ id, createdAt: new Date(at), kind: "release.created", outcome: "ok", subjectKind: "release", subjectId: "r", actorUserId: null, correlationId: null });
beforeEach(() => { vi.clearAllMocks(); m.secure.mockResolvedValue([]); m.events.mockResolvedValue([]); });

it("sends new events in order, then advances the cursor to the last one accepted", async () => {
  m.events.mockResolvedValueOnce([ev("a", "2026-12-01T09:10:00.000Z"), ev("b", "2026-12-01T09:20:00.000Z")]);
  const fetchImpl = vi.fn(async () => new Response("ok", { status: 200 }));
  const r = await deliverAuditStream(stream(), now, fetchImpl as unknown as typeof fetch);
  expect(r).toMatchObject({ outcome: "delivered", delivered: 2 });
  const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  expect((init.headers as Record<string, string>).Authorization).toBe("Splunk hec");
  expect(init.redirect).toBe("manual");
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cursorId: "b", cursorAt: new Date("2026-12-01T09:20:00.000Z"), consecutiveFailures: 0 }) }));
  // Only events at least a minute old are read.
  expect(JSON.stringify((m.events.mock.calls[0] as unknown[])[0])).toContain("2026-12-01T09:59:00.000Z");
});

it("keeps the cursor on a refused send, counts the failure and audits the first one", async () => {
  m.events.mockResolvedValueOnce([ev("a", "2026-12-01T09:10:00.000Z")]);
  const r = await deliverAuditStream(stream(), now, (async () => new Response("no", { status: 403 })) as unknown as typeof fetch);
  expect(r).toMatchObject({ outcome: "failed", error: "http_403" });
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: { consecutiveFailures: { increment: 1 }, lastError: "http_403" } }));
  expect(m.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cursorId: "a" }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "audit_stream.failing" }));
});

it("refuses a destination that now resolves privately, and skips a stream another run claimed", async () => {
  m.dest.mockResolvedValueOnce({ ok: false, reason: "private_ip_blocked" } as never);
  expect(await deliverAuditStream(stream(), now, vi.fn() as unknown as typeof fetch)).toMatchObject({ error: "destination_refused:private_ip_blocked" });
  m.claim.mockResolvedValueOnce({ count: 0 });
  const fetchImpl = vi.fn();
  expect(await deliverAuditStream(stream(), now, fetchImpl as unknown as typeof fetch)).toMatchObject({ outcome: "skipped" });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("waits out the backoff and records recovery", async () => {
  m.list.mockResolvedValueOnce([stream({ consecutiveFailures: 4, lastAttemptAt: new Date("2026-12-01T09:59:00.000Z") })]);
  expect(await deliverAuditStreams(now, vi.fn() as unknown as typeof fetch)).toMatchObject({ skipped: 1 });
  const r = await deliverAuditStream(stream({ consecutiveFailures: 2 }), now, vi.fn() as unknown as typeof fetch);
  expect(r.outcome).toBe("idle");
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "audit_stream.recovered" }));
});

it("object storage streams send through the cloud's federation, skip the token, and keep the cursor on failure", async () => {
  const objectDeps = { fetchImpl: vi.fn(), sign: vi.fn(async () => "jwt"), s3Put: vi.fn(async () => undefined) };
  objectDeps.fetchImpl.mockImplementation(async () => new Response("<Credentials><AccessKeyId>A</AccessKeyId><SecretAccessKey>B</SecretAccessKey><SessionToken>C</SessionToken></Credentials>", { status: 200 }));
  const s3 = stream({ kind: "s3", url: "https://acme-audit.s3.us-east-1.amazonaws.com/", tokenEncrypted: null, config: { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-audit" } });
  m.events.mockResolvedValueOnce([ev("a", "2026-12-01T09:10:00.000Z")]);
  expect(await deliverAuditStream(s3, now, fetch, objectDeps as never)).toMatchObject({ outcome: "delivered", delivered: 1 });
  expect(m.dest).not.toHaveBeenCalled();
  expect(objectDeps.s3Put).toHaveBeenCalledWith(expect.objectContaining({ key: "v19-audit/o/2026/12/01/20261201T091000000Z_a.ndjson" }));
  m.events.mockResolvedValueOnce([ev("b", "2026-12-01T09:20:00.000Z")]);
  objectDeps.s3Put.mockRejectedValueOnce(Object.assign(new Error("x"), { $metadata: { httpStatusCode: 403 } }));
  expect(await deliverAuditStream(s3, now, fetch, objectDeps as never)).toMatchObject({ outcome: "failed", error: "s3_put_http_403" });
  expect(await deliverAuditStream({ ...s3, config: { bucket: "x" } }, now, fetch, objectDeps as never)).toMatchObject({ outcome: "failed", error: "config_invalid" });
});
