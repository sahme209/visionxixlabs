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
import { deliverAuditStream, deliverAuditStreams, sendAuditStreamTest } from "../auditStreamDeliver";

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

it("treats an Elastic bulk response with item errors as a failed send and keeps the cursor", async () => {
  m.events.mockResolvedValueOnce([ev("a", "2026-12-01T09:10:00.000Z")]);
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ errors: true, items: [{ create: { status: 403, error: { type: "security_exception" } } }] }), { status: 200 }));
  const r = await deliverAuditStream(stream({ kind: "elastic", url: "https://es.acme.com/logs-v19.audit-default/_bulk", tokenEncrypted: "enc:key" }), now, fetchImpl as unknown as typeof fetch);
  expect(r).toMatchObject({ outcome: "failed", error: "elastic_item_403_security_exception" });
  const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  expect((init.headers as Record<string, string>).Authorization).toBe("ApiKey key");
  expect(m.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cursorId: "a" }) }));
});

it("sends syslog streams over TLS, not HTTP, and advances the cursor once written", async () => {
  m.events.mockResolvedValueOnce([ev("a", "2026-12-01T09:10:00.000Z")]);
  const fetchImpl = vi.fn();
  const written: string[] = [];
  const syslogDeps = { lookup: async () => [{ address: "93.184.216.34" }], timeoutMs: 1000, connect: (() => {
    const handlers: Record<string, () => void> = {};
    const socket = { once: (e: string, f: () => void) => { handlers[e] = f; return socket; }, end: (body: string, cb: () => void) => { written.push(body); cb(); }, destroy: () => {}, unref: () => {} };
    setTimeout(() => handlers.secureConnect?.(), 0);
    return socket;
  }) as never };
  const r = await deliverAuditStream(stream({ kind: "syslog", url: "tls://siem.acme.com:6514", tokenEncrypted: null }), now, fetchImpl as unknown as typeof fetch, undefined, syslogDeps);
  expect(r).toMatchObject({ outcome: "delivered", delivered: 1 });
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(m.dest).not.toHaveBeenCalled();
  expect(written[0]).toMatch(/^\d+ <\d+>1 .* CEF:0\|Vision XIX Labs\|V19\|/);
});

it("sends one labelled test event without touching the cursor", async () => {
  const fetchImpl = vi.fn(async () => new Response("ok", { status: 200 }));
  const r = await sendAuditStreamTest({ organizationId: "o", name: "siem", kind: "http", url: "https://siem.acme.com/in", tokenEncrypted: null, config: null }, "u1", now, { fetchImpl: fetchImpl as unknown as typeof fetch });
  expect(r).toEqual({ ok: true, eventId: `v19-test-${now.getTime()}` });
  const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(init.body).trim())).toMatchObject({ action: "audit_stream.test", actorUserId: "u1", entityRef: "audit_stream:siem", source: "test" });
  expect(m.update).not.toHaveBeenCalled();
  const refused = vi.fn(async () => new Response("no", { status: 401 }));
  expect(await sendAuditStreamTest({ organizationId: "o", name: "siem", kind: "http", url: "https://siem.acme.com/in", tokenEncrypted: null, config: null }, "u1", now, { fetchImpl: refused as unknown as typeof fetch })).toEqual({ ok: false, error: "http_401" });
});

it("delivers a few streams at a time, never more than the concurrency limit", async () => {
  const { AUDIT_STREAM_CONCURRENCY } = await import("../auditStreamDeliver");
  m.list.mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => stream({ id: `s${i}`, organizationId: `o${i}` })));
  m.events.mockImplementation(async () => [ev("a", "2026-12-01T09:10:00.000Z")]);
  let running = 0, peak = 0;
  const fetchImpl = vi.fn(async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 1)); running--; return new Response("ok", { status: 200 }); });
  const r = await deliverAuditStreams(now, fetchImpl as unknown as typeof fetch);
  expect(r).toMatchObject({ streams: 12, delivered: 12, failed: 0 });
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(AUDIT_STREAM_CONCURRENCY);
  m.events.mockReset();
});

it("starts no new batch of streams once the budget is spent, and leaves the rest for the next run", async () => {
  const { AUDIT_STREAM_BUDGET_MS, AUDIT_STREAM_CONCURRENCY } = await import("../auditStreamDeliver");
  m.list.mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => stream({ id: `s${i}`, organizationId: `o${i}` })));
  let t = 0;
  m.claim.mockImplementation(async () => { t += AUDIT_STREAM_BUDGET_MS + 1; return { count: 1 }; });
  const r = await deliverAuditStreams(now, vi.fn() as unknown as typeof fetch, () => t);
  expect(r).toMatchObject({ streams: 12, deferred: 12 - AUDIT_STREAM_CONCURRENCY });
  m.claim.mockImplementation(async () => ({ count: 1 }));
});
