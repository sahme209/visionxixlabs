// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(), sameOrigin: vi.fn(() => true), authorized: vi.fn(async () => true), audit: vi.fn(async () => true),
  findFirst: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })), calls: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/axiom/workspaceAuthority", () => ({ authorizedForOrganization: m.authorized }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/security/keySourcesFacts", () => ({ readKeySourceCalls: m.calls }));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findFirst: m.findFirst, updateMany: m.updateMany }, agentGatewayRequest: { updateMany: vi.fn(async () => ({ count: 0 })) } } }));
import { PATCH } from "../route";

const params = { params: Promise.resolve({ id: "k1" }) };
const patch = (body: unknown) => new NextRequest("http://localhost/api/control/api-keys/k1", { method: "PATCH", body: JSON.stringify(body) });
const recent = new Date(Date.now() - 86_400_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", sessionUserId: "u" });
  m.findFirst.mockResolvedValue({ id: "k1", name: "CI", allowedCidrs: [], expiresAt: null });
  m.calls.mockResolvedValue(new Map([["k1", [{ ip: "203.0.113.4", count: 30, firstAt: recent, lastAt: recent }, { ip: "198.51.100.7", count: 2, firstAt: recent, lastAt: recent }]]]));
});

it("saves a list that covers every recent caller and records it", async () => {
  const r = await PATCH(patch({ allowedIps: ["203.0.113.4", "198.51.100.7"] }), params);
  expect(r.status).toBe(200);
  expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "k1", organizationId: "o", allowedCidrs: { equals: [] } }), data: { allowedCidrs: ["203.0.113.4/32", "198.51.100.7/32"] } }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "api_key.allow_list_changed" }));
});

it("refuses a list that shuts out a recent caller unless confirmed", async () => {
  const r = await PATCH(patch({ allowedIps: ["203.0.113.4"] }), params);
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ error: "would_block_recent_caller", blocked: ["198.51.100.7"] });
  expect(m.updateMany).not.toHaveBeenCalled();
  expect((await PATCH(patch({ allowedIps: ["203.0.113.4"], confirm: true }), params)).status).toBe(200);
});

it("can't pass the check when call records can't be read", async () => {
  m.calls.mockResolvedValue(null);
  const r = await PATCH(patch({ allowedIps: ["203.0.113.4"] }), params);
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ blocked: null });
});

it("removing a list is its own audit kind (a security alert) and needs no check", async () => {
  m.findFirst.mockResolvedValue({ id: "k1", name: "CI", allowedCidrs: ["203.0.113.4/32"], expiresAt: null });
  expect((await PATCH(patch({ allowedIps: [] }), params)).status).toBe(200);
  expect(m.calls).not.toHaveBeenCalled();
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "api_key.allow_list_removed" }));
});

it("refuses other workspaces' keys, non-admins, cross-origin requests and bad addresses", async () => {
  m.findFirst.mockResolvedValue(null);
  expect((await PATCH(patch({ allowedIps: [] }), params)).status).toBe(404);
  m.authorized.mockResolvedValueOnce(false);
  expect((await PATCH(patch({ allowedIps: [] }), params)).status).toBe(403);
  m.sameOrigin.mockReturnValueOnce(false);
  expect((await PATCH(patch({ allowedIps: [] }), params)).status).toBe(403);
  expect((await PATCH(patch({ allowedIps: ["nope"] }), params)).status).toBe(400);
});

it("says when someone else changed the list meanwhile", async () => {
  m.updateMany.mockResolvedValueOnce({ count: 0 });
  const r = await PATCH(patch({ allowedIps: ["203.0.113.4", "198.51.100.7"] }), params);
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ error: "changed_meanwhile" });
});
