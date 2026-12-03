// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  existing: vi.fn(async (): Promise<unknown> => null),
  create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ deliveredCount: 0, consecutiveFailures: 0, lastDeliveredAt: null, lastError: null, updatedAt: new Date(), ...data })),
  update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ name: "splunk", cursorAt: new Date(), deliveredCount: 0, consecutiveFailures: 0, lastDeliveredAt: null, lastError: null, createdBy: "u1", updatedAt: new Date(), ...data })),
  count: vi.fn(async () => 0),
  del: vi.fn(async () => ({})),
  audit: vi.fn(async () => true),
  dest: vi.fn(async (): Promise<unknown> => ({ ok: true })),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/security/fieldEncryption", () => ({ encryptField: (v: string) => `enc:${v}`, isEncryptionConfigured: () => true }));
vi.mock("@/lib/webhooks/selectDeliveriesForEvent", () => ({ checkWebhookDestination: m.dest }));
vi.mock("@/lib/db", () => ({ prisma: { auditStream: { findUnique: m.existing, create: m.create, update: m.update, count: m.count, delete: m.del, findMany: vi.fn(async () => []) } } }));
import { DELETE, GET, PUT } from "../route";

const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/v1/audit/streams", { method: "PUT", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["audit:streams"] }); });

it("creates a Splunk stream with an encrypted token, backfill and an audit record, never returning the token", async () => {
  const res = await put({ name: "splunk", kind: "splunk_hec", url: "https://splunk.acme.com:8088", token: "hec-secret", backfillDays: 7 });
  expect(res.status).toBe(201);
  const created = (m.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
  expect(created).toMatchObject({ url: "https://splunk.acme.com:8088/services/collector/event", tokenEncrypted: "enc:hec-secret", createdBy: "u1" });
  expect(Date.now() - (created.cursorAt as Date).getTime()).toBeGreaterThan(6.9 * 86_400_000);
  const text = await res.text();
  expect(text).not.toContain("hec-secret");
  expect(JSON.parse(text).data).toMatchObject({ hasToken: true });
  expect(JSON.stringify(m.audit.mock.calls)).not.toContain("hec-secret");
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "audit_stream.created", actorUserId: "u1" }));
});

it("refuses non-admins, private destinations, a missing token and a moved destination without a new token", async () => {
  m.owner.mockResolvedValueOnce({ userId: "u2", role: "operator" });
  expect((await put({ name: "dd", kind: "datadog", site: "datadoghq.com", token: "k" })).status).toBe(403);
  m.dest.mockResolvedValueOnce({ ok: false, reason: "private_ip_blocked" });
  expect((await put({ name: "h", kind: "http", url: "https://internal.acme.com/x" })).status).toBe(422);
  expect((await put({ name: "dd", kind: "datadog", site: "datadoghq.com" })).status).toBe(422);
  expect((await put({ name: "dd", kind: "datadog", url: "https://x.com" })).status).toBe(422);
  m.existing.mockResolvedValueOnce({ name: "splunk", kind: "splunk_hec", url: "https://old.acme.com/services/collector/event", site: null, tokenEncrypted: "enc:t", enabled: true, cursorAt: new Date(), deliveredCount: 0, consecutiveFailures: 0, lastDeliveredAt: null, lastError: null, createdBy: "u1", updatedAt: new Date() });
  const moved = await put({ name: "splunk", kind: "splunk_hec", url: "https://new.acme.com" });
  expect(await moved.json()).toMatchObject({ error: "token_required" });
  expect(m.create).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
});

it("audits turning a stream off, removes one and lists", async () => {
  const prev = { name: "splunk", kind: "splunk_hec", url: "https://splunk.acme.com/services/collector/event", site: null, tokenEncrypted: "enc:t", enabled: true, cursorAt: new Date(), deliveredCount: 3, consecutiveFailures: 0, lastDeliveredAt: null, lastError: null, createdBy: "u1", updatedAt: new Date() };
  m.existing.mockResolvedValueOnce(prev);
  expect((await put({ name: "splunk", kind: "splunk_hec", url: "https://splunk.acme.com/services/collector/event", enabled: false })).status).toBe(200);
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ tokenEncrypted: "enc:t", enabled: false }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "audit_stream.disabled" }));
  m.existing.mockResolvedValueOnce(prev);
  const res = await DELETE(new NextRequest("http://localhost/api/v1/audit/streams?name=splunk", { method: "DELETE", headers: { authorization: "Bearer k" } }));
  expect(res.status).toBe(200);
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "audit_stream.removed" }));
  expect((await GET(new NextRequest("http://localhost/api/v1/audit/streams", { headers: { authorization: "Bearer k" } }))).status).toBe(200);
});

it("creates an S3 stream with no key, returns the issuer and subject to trust, and never checks a public address", async () => {
  const res = await put({ name: "SOC archive", kind: "s3", config: { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-audit" }, backfillDays: 30 });
  expect(res.status).toBe(201);
  const created = (m.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
  expect(created).toMatchObject({ kind: "s3", url: "https://acme-audit.s3.us-east-1.amazonaws.com/", tokenEncrypted: null, config: { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-audit" } });
  expect(m.dest).not.toHaveBeenCalled();
  const data = (await res.json()).data;
  expect(data).toMatchObject({ subject: "org:o:audit-stream:SOC_archive", issuer: expect.stringMatching(/^https:\/\//), hasToken: false });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "audit_stream.created" }));
});

it("refuses a token, a url or bad settings on object storage, and a config on other kinds", async () => {
  const cfg = { account: "acmeaudit", container: "audit", tenantId: "11111111-2222-3333-4444-555555555555", clientId: "11111111-2222-3333-4444-555555555555" };
  expect((await put({ name: "az", kind: "azure_blob", config: cfg, token: "k" })).status).toBe(422);
  expect((await put({ name: "az", kind: "azure_blob", config: cfg, url: "https://x.example" })).status).toBe(422);
  expect((await put({ name: "az", kind: "azure_blob" })).status).toBe(422);
  const bad = await put({ name: "az", kind: "azure_blob", config: { ...cfg, account: "acme.evil.com" } });
  expect(bad.status).toBe(422);
  expect((await bad.json()).error).toBe("config_invalid");
  expect((await put({ name: "h", kind: "http", url: "https://siem.acme.com/in", config: cfg })).status).toBe(422);
  expect(m.create).not.toHaveBeenCalled();
});
