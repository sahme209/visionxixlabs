// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CA_PEM, LEAF_PEM } from "@/lib/certificates/__tests__/fixtures";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  existing: vi.fn(async (): Promise<unknown> => null),
  create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ lastCheckedAt: null, lastError: null, archivedAt: null, updatedAt: new Date(), ...data })),
  update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ name: "api", createdBy: "u1", lastCheckedAt: null, lastError: null, archivedAt: null, updatedAt: new Date(), ...data })),
  count: vi.fn(async () => 0),
  list: vi.fn(async (): Promise<unknown[]> => []),
  audit: vi.fn(async () => true),
  probe: vi.fn(async (): Promise<unknown> => ({ ok: false, error: "timeout" })),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/certificates/certificateProbe", () => ({ probeEndpointCertificate: m.probe }));
vi.mock("@/lib/db", () => ({ prisma: { certificate: { findUnique: m.existing, create: m.create, update: m.update, count: m.count, findMany: m.list } } }));
import { DELETE, GET, PUT } from "../route";

const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/v1/certificates", { method: "PUT", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["cert:manage", "cert:read"] }); });

it("adds an uploaded chain with its facts, environment and an audit record", async () => {
  const res = await put({ name: "api", pem: LEAF_PEM + CA_PEM, environment: "prod" });
  expect(res.status).toBe(201);
  const created = (m.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
  expect(created).toMatchObject({ organizationId: "o", name: "api", source: "uploaded", environment: "prod", warnDays: 30, chainLength: 2, chainComplete: true, sans: ["api.example.com", "www.example.com"], alertLevel: "ok", createdBy: "u1" });
  expect((await res.json()).data).toMatchObject({ level: "ok", source: "uploaded" });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "certificate.added", subjectKind: "certificate", actorUserId: "u1" }));
});

it("refuses private keys without echoing them, non-admins, both inputs and a failed endpoint", async () => {
  const withKey = await put({ name: "api", pem: `${LEAF_PEM}-----BEGIN PRIVATE KEY-----\nSECRETKEYDATA\n-----END PRIVATE KEY-----` });
  expect(withKey.status).toBe(422);
  const text = await withKey.text();
  expect(text).toContain("private_key_refused");
  expect(text).not.toContain("SECRETKEYDATA");
  m.owner.mockResolvedValueOnce({ userId: "u2", role: "operator" });
  expect((await put({ name: "api", pem: LEAF_PEM })).status).toBe(403);
  expect((await put({ name: "api", pem: LEAF_PEM, host: "api.example.com" })).status).toBe(422);
  expect((await put({ name: "api", port: 443 })).status).toBe(422);
  expect(await (await put({ name: "api", host: "api.example.com" })).json()).toMatchObject({ error: "endpoint_check_failed", detail: "timeout" });
  expect(m.create).not.toHaveBeenCalled();
});

it("refreshes an endpoint certificate, keeping its environment, and resets announcements on a new certificate", async () => {
  const { parsePemChain } = await import("@/lib/certificates/certificateInventory");
  const parsed = parsePemChain(LEAF_PEM);
  if (!parsed.ok) throw new Error("fixture");
  const facts = parsed.facts;
  m.probe.mockResolvedValueOnce({ ok: true, facts, trusted: false });
  m.existing.mockResolvedValueOnce({ name: "api", environment: "prod", warnDays: 14, fingerprint256: "OLD", notAfter: new Date(), archivedAt: null });
  const res = await put({ name: "api", host: "api.example.com", port: 8443 });
  expect(res.status).toBe(200);
  expect(m.probe).toHaveBeenCalledWith("api.example.com", 8443);
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ source: "endpoint", host: "api.example.com", port: 8443, environment: "prod", warnDays: 14, trusted: false, alertLevel: "ok" }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "certificate.updated", detailJson: expect.objectContaining({ previousFingerprint256: "OLD" }) }));
});

it("lists soonest first and archives", async () => {
  const notAfter = new Date(Date.now() + 3 * 86_400_000);
  m.list.mockResolvedValueOnce([{ name: "api", source: "uploaded", host: null, port: null, environment: "prod", warnDays: 30, subject: "CN=a", issuer: "CN=b", sans: [], serialNumber: "1", fingerprint256: "F", notBefore: new Date(0), notAfter, chainLength: 1, chainComplete: true, trusted: null, lastCheckedAt: null, lastError: null, archivedAt: null, createdBy: "u1", updatedAt: new Date() }]);
  const list = await GET(new NextRequest("http://localhost/api/v1/certificates?environment=prod", { headers: { authorization: "Bearer k" } }));
  expect((await list.json()).data[0]).toMatchObject({ name: "api", level: "expiring", daysLeft: expect.any(Number) });
  expect(m.list).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", archivedAt: null, environment: "prod" }, orderBy: { notAfter: "asc" } }));
  m.existing.mockResolvedValueOnce({ name: "api", environment: "prod", fingerprint256: "F", notAfter, archivedAt: null });
  const res = await DELETE(new NextRequest("http://localhost/api/v1/certificates?name=api", { method: "DELETE", headers: { authorization: "Bearer k" } }));
  expect(res.status).toBe(200);
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: { archivedAt: expect.any(Date) } }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "certificate.archived" }));
});
