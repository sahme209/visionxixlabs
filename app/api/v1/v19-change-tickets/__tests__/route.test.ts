// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "api_key", apiKeyId: "key1" } })),
  read: vi.fn(async (_c?: unknown, _n?: unknown) => ({ status: 200, body: { ok: true, data: { ticket: { key: "V19-12" } } } })),
  list: vi.fn(async (_c?: unknown, _s?: unknown) => ({ status: 200, body: { ok: true, data: { tickets: [] } } })),
  raise: vi.fn(async (_c?: unknown, _r?: unknown) => ({ status: 201, body: { ok: true, data: { ticket: { key: "V19-12" }, reused: false } } })),
  withdraw: vi.fn(async (_c?: unknown, _n?: unknown, _note?: unknown) => ({ status: 200, body: { ok: true, data: { state: "cancelled" } } })),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ resolveApiKeyDeployActor: m.actor }));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findFirst: async () => ({ name: "github-actions" }) } } }));
vi.mock("@/lib/changeTickets/v19/ticketHttp", () => ({ apiReadTicket: m.read, apiListTickets: m.list, apiRaiseTicket: m.raise, apiWithdrawTicket: m.withdraw }));
import { DELETE, GET, POST } from "../route";

const url = "http://localhost/api/v1/v19-change-tickets";
const auth = { authorization: "Bearer k" };
const post = (body: unknown) => POST(new NextRequest(url, { method: "POST", headers: auth, body: JSON.stringify(body) }));
const get = (q: string) => GET(new NextRequest(`${url}?${q}`, { headers: auth }));
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["change:tickets"] });
});

describe("/api/v1/v19-change-tickets", () => {
  it("raises a ticket as the key's owner, never an admin, naming the key", async () => {
    const res = await post({ environment: "production", title: "api@3f2a91c", startsAt: "next", minutes: 30, repository: "acme/api", commit: "3f2a91c", rollbackPlan: "Redeploy the previous release" });
    expect(res.status).toBe(201);
    expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "change:tickets" }));
    const [c, r] = m.raise.mock.calls[0]!;
    expect(c).toEqual({ organizationId: "o", userId: "u1", isAdmin: false, via: 'API key "github-actions"' });
    expect(r).toMatchObject({ environment: "production", title: "api@3f2a91c", start: "next", minutes: 30, repositoryFullName: "acme/api", commitSha: "3f2a91c", changeType: "normal" });
  });
  it("refuses a key without the scope, and an owner who may not deploy", async () => {
    m.auth.mockResolvedValueOnce({ ok: false, reason: "scope_missing", httpStatus: 403, requiredScope: "change:tickets" });
    expect((await post({ environment: "production", title: "x" })).status).toBe(403);
    m.actor.mockResolvedValueOnce({ ok: false, status: 403, error: "deploy_not_permitted" });
    const res = await post({ environment: "production", title: "x" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("deploy_not_permitted");
    expect(m.raise).not.toHaveBeenCalled();
  });
  it("says what is wrong with a body before anything is raised", async () => {
    const bad = async (body: unknown) => (await (await post(body)).json()) as { error: string; detail: string };
    expect((await bad({ title: "x" })).error).toBe("environment_required");
    expect((await bad({ environment: "production" })).error).toBe("title_required");
    expect((await bad({ environment: "production", title: "x", minutes: 2 })).error).toBe("minutes_invalid");
    expect((await bad({ environment: "production", title: "x", startsAt: "tomorrow" })).error).toBe("window_invalid");
    expect((await bad({ environment: "production", title: "x", startsAt: "next", endsAt: "2099-01-01T10:00:00Z" })).error).toBe("window_invalid");
    expect((await bad({ environment: "production", title: "x", changeType: "standard" })).detail).toContain("standardChange");
    expect((await bad({ environment: "production", title: "x", approver: "me" })).detail).toBe("Unknown field: approver.");
    expect(m.raise).not.toHaveBeenCalled();
  });
  it("works out minutes from endsAt", async () => {
    const start = new Date(Date.now() + 86_400_000);
    await post({ environment: "production", title: "x", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 90 * 60_000).toISOString() });
    expect(m.raise.mock.calls[0]![1]).toMatchObject({ minutes: 90 });
  });
  it("reads one ticket by key, or the owner's open tickets on an environment", async () => {
    expect((await get("key=v19-12")).status).toBe(200);
    expect(m.read.mock.calls[0]![1]).toBe(12);
    await get("environment=production");
    expect(m.list.mock.calls[0]![1]).toBe("production");
    expect((await get("key=OPS-1")).status).toBe(422);
    expect((await get("")).status).toBe(422);
  });
  it("passes refusals through with a sentence", async () => {
    m.read.mockResolvedValueOnce({ status: 404, body: { ok: false, error: "ticket_not_found" } } as never);
    const body = await (await get("key=V19-99")).json();
    expect(body).toMatchObject({ ok: false, error: "ticket_not_found", message: "That change ticket no longer exists." });
  });
  it("withdraws by key", async () => {
    const res = await DELETE(new NextRequest(`${url}?key=V19-12&note=superseded`, { method: "DELETE", headers: auth }));
    expect(res.status).toBe(200);
    expect(m.withdraw.mock.calls[0]!.slice(1)).toEqual([12, "superseded"]);
  });
});
