// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  existing: vi.fn(async (): Promise<unknown> => null),
  upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({ ...create, updatedAt: new Date() })),
  del: vi.fn(async () => ({})),
  audit: vi.fn(async () => true),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { configContract: { findUnique: m.existing, upsert: m.upsert, delete: m.del, findMany: vi.fn(async () => []) } } }));
import { DELETE, GET, PUT } from "../route";

const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/v1/config-contracts", { method: "PUT", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["change:contracts"] }); });

it("creates a contract, audited in the admin's name", async () => {
  const res = await put({ target: "sensor/*", format: "lines", fieldCount: 20 });
  expect(res.status).toBe(201);
  expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ organizationId: "o", target: "sensor/*", fieldCount: 20, createdBy: "u1" }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "config_contract.created", actorUserId: "u1" }));
});

it("refuses non-admin owners, misplaced wildcards and rules for the wrong format", async () => {
  m.owner.mockResolvedValueOnce({ userId: "u2", role: "operator" });
  expect((await put({ target: "a", format: "json" })).status).toBe(403);
  expect((await put({ target: "a*b", format: "json" })).status).toBe(422);
  expect((await put({ target: "a", format: "json", fieldCount: 3 })).status).toBe(422);
  expect(m.upsert).not.toHaveBeenCalled();
});

it("removes a contract with an audit record and lists contracts", async () => {
  m.existing.mockResolvedValueOnce({ target: "sensor/*", format: "lines", updatedAt: new Date() });
  const res = await DELETE(new NextRequest("http://localhost/api/v1/config-contracts?target=sensor/*", { method: "DELETE", headers: { authorization: "Bearer k" } }));
  expect(res.status).toBe(200);
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "config_contract.removed" }));
  expect((await GET(new NextRequest("http://localhost/api/v1/config-contracts", { headers: { authorization: "Bearer k" } }))).status).toBe(200);
});
