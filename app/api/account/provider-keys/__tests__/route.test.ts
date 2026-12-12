import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ context: vi.fn(), admin: vi.fn(), origin: vi.fn(), list: vi.fn(), save: vi.fn(), remove: vi.fn(), audit: vi.fn(), health: vi.fn(), check: vi.fn() }));
vi.mock("@/lib/ai/byokKeyCheck", () => ({ checkProviderKey: m.check }));
vi.mock("@/lib/ai/workspaceByokHealth", () => ({ readAnthropicByokHealthFacts: m.health }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.context }));
vi.mock("@/lib/auth/platformAdmin", () => ({ isAdminOrOwner: m.admin }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.origin }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/ai/workspaceByok", () => ({ listWorkspaceProviderKeys: m.list, saveWorkspaceProviderKey: m.save, deleteWorkspaceProviderKey: m.remove }));

const KEY = "sk-ant-api03-" + "z".repeat(40) + "ABCD";
const actor = { isAuthenticated: true, organizationId: "org", userId: "owner", email: "o@example.test", roles: ["owner"] };
beforeEach(() => { vi.clearAllMocks(); m.check.mockResolvedValue("accepted"); m.context.mockResolvedValue(actor); m.admin.mockReturnValue(true); m.origin.mockReturnValue(true); });
const put = (body: unknown) => new NextRequest("https://example.test/api/account/provider-keys", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

it("lists key metadata for an owner without caching", async () => {
  m.list.mockResolvedValue([{ provider: "anthropic", lastFour: "ABCD", createdBy: "owner", updatedAt: "2026-11-29T00:00:00.000Z" }]);
  const { GET } = await import("../route");
  const res = await GET();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect((await res.json()).data).toMatchObject({ feeRate: 0.1, providers: ["anthropic", "openai"] });
});

it("refuses non-owners and cross-origin writes", async () => {
  const { GET, PUT } = await import("../route");
  m.admin.mockReturnValue(false);
  expect((await GET()).status).toBe(403);
  m.admin.mockReturnValue(true); m.origin.mockReturnValue(false);
  expect((await PUT(put({ provider: "anthropic", key: KEY }))).status).toBe(403);
  expect(m.save).not.toHaveBeenCalled();
});

it("rejects an unsupported provider or a malformed key before storing", async () => {
  const { PUT } = await import("../route");
  expect((await PUT(put({ provider: "vercel_gateway", key: KEY }))).status).toBe(422);
  expect((await PUT(put({ provider: "openai", key: KEY }))).status).toBe(422);
  expect((await PUT(put({ provider: "anthropic", key: "nope" }))).status).toBe(422);
  expect(m.save).not.toHaveBeenCalled();
});

it("stores a key, never echoes it, and keeps it out of the audit record", async () => {
  m.save.mockResolvedValue({ provider: "anthropic", lastFour: "ABCD", createdBy: "owner", updatedAt: "2026-11-29T00:00:00.000Z" });
  const { PUT } = await import("../route");
  const res = await PUT(put({ provider: "anthropic", key: KEY }));
  expect(res.status).toBe(200);
  expect(JSON.stringify(await res.json())).not.toContain(KEY);
  expect(m.save).toHaveBeenCalledWith({ organizationId: "org", provider: "anthropic", key: KEY, actorId: "owner" });
  expect(m.audit).toHaveBeenCalledOnce();
  expect(JSON.stringify(m.audit.mock.calls)).not.toContain(KEY);
});

it("redacts storage errors", async () => {
  m.save.mockRejectedValue(new Error(KEY));
  const { PUT } = await import("../route");
  const res = await PUT(put({ provider: "anthropic", key: KEY }));
  expect(res.status).toBe(503);
  expect(JSON.stringify(await res.json())).not.toContain(KEY);
});

it("removes a key and audits only a real removal", async () => {
  const { DELETE } = await import("../route");
  m.remove.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const del = () => new NextRequest("https://example.test/api/account/provider-keys?provider=openai", { method: "DELETE" });
  expect((await (await DELETE(del())).json()).data).toEqual({ removed: true });
  expect((await (await DELETE(del())).json()).data).toEqual({ removed: false });
  expect(m.audit).toHaveBeenCalledOnce();
});

it("adds Anthropic key health, and still lists keys when health can't be read", async () => {
  m.list.mockResolvedValue([{ provider: "anthropic", lastFour: "ABCD", createdBy: "owner", updatedAt: "2026-11-29T00:00:00.000Z" }]);
  m.health.mockResolvedValue({ keyUpdatedAt: "2026-11-29T00:00:00.000Z", lastUsedAt: "2026-11-30T00:00:00.000Z", lastRejection: null, steps30d: 2, providerListCents30d: 30, v19FeeCents30d: 3 });
  const { GET } = await import("../route");
  expect((await (await GET()).json()).data.health).toEqual({ anthropic: { status: "working", lastUsedAt: "2026-11-30T00:00:00.000Z", steps30d: 2, providerListCents30d: 30, v19FeeCents30d: 3 } });
  m.health.mockRejectedValue(new Error("db"));
  const res = await GET();
  expect(res.status).toBe(200);
  expect((await res.json()).data).toMatchObject({ keys: [{ provider: "anthropic" }], health: { anthropic: null } });
});

it("refuses a key the provider rejects without storing it, and saves when the check can't run", async () => {
  const { PUT } = await import("../route");
  m.check.mockResolvedValue("rejected");
  const res = await PUT(put({ provider: "anthropic", key: KEY }));
  expect(res.status).toBe(422);
  expect((await res.json()).error).toBe("key_rejected_by_provider");
  expect(m.save).not.toHaveBeenCalled();
  m.check.mockResolvedValue("unknown");
  m.save.mockResolvedValue({ provider: "anthropic", lastFour: "ABCD", createdBy: "owner", updatedAt: "2026-11-29T00:00:00.000Z" });
  const ok = await PUT(put({ provider: "anthropic", key: KEY }));
  expect((await ok.json()).data.check).toBe("unknown");
  expect(m.save).toHaveBeenCalledOnce();
});
