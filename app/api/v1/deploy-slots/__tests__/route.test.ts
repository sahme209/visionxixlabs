// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "api_key", apiKeyId: "key1" } })),
  env: vi.fn(async (): Promise<unknown> => ({ id: "env_prod", slug: "production" })),
  key: vi.fn(async () => ({ name: "github-actions" })),
  book: vi.fn(),
  cancel: vi.fn(),
  change: vi.fn(),
  free: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ resolveApiKeyDeployActor: m.actor }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, apiKey: { findFirst: m.key } } }));
vi.mock("@/lib/deployCalendar/calendarStore", () => ({ bookSlot: m.book, cancelSlot: m.cancel, changeSlot: m.change, freeSlot: m.free, readEnvironmentSlots: m.read }));
import { GET, POST } from "../route";
import { DELETE, PATCH } from "../[id]/route";

const slot = { id: "s1", environmentId: "env_prod", title: "api@3f2a91c", startsAt: "2099-01-01T10:00:00.000Z", endsAt: "2099-01-01T10:30:00.000Z", bookedBy: "Dana (API key github-actions)", bookedByUserId: "u1", status: "booked", createdAt: "2026-12-09T00:00:00Z" };
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/deploy-slots", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
const get = (q: string) => GET(new NextRequest(`http://localhost/api/v1/deploy-slots?${q}`, { headers: { authorization: "Bearer k" } }));
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:slots"] });
  m.book.mockResolvedValue({ ok: true, slot, check: { verdict: "clear", fit: { kind: "fits" }, overlaps: [], oneAtATime: false }, reused: false });
});

it("books as the key's owner, naming the key, with a retry returning the same slot", async () => {
  const res = await post({ environment: "production", title: "api@3f2a91c", startsAt: "2099-01-01T10:00:00Z", minutes: 30, repository: "acme/api" });
  expect(res.status).toBe(201);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "deploy:slots" }));
  const call = m.book.mock.calls[0]![0];
  expect(call).toMatchObject({ organizationId: "o", userId: "u1", reuseByTitle: true, via: { apiKeyId: "key1", apiKeyName: "github-actions" }, body: { environmentId: "env_prod", title: "api@3f2a91c", repositoryFullName: "acme/api", startsAt: "2099-01-01T10:00:00.000Z", endsAt: "2099-01-01T10:30:00.000Z" } });
  expect(call.next).toBeUndefined();
  expect((await res.json()).data).toMatchObject({ slot: { id: "s1", environment: "production", yours: true, opensAt: "2099-01-01T09:45:00.000Z" }, verdict: "clear", warnings: [], reused: false });
  m.book.mockResolvedValueOnce({ ok: true, slot, check: { verdict: "clear", fit: { kind: "fits" }, overlaps: [], oneAtATime: false }, reused: true });
  const again = await post({ environment: "production", title: "api@3f2a91c", startsAt: "2099-01-01T10:00:00Z" });
  expect(again.status).toBe(200);
  expect((await again.json()).data.reused).toBe(true);
});

it("asks the store for the next clear time", async () => {
  await post({ environment: "production", title: "api@3f2a91c", startsAt: "next", minutes: 20 });
  expect(m.book.mock.calls[0]![0].next).toEqual({ minutes: 20 });
});

it("passes the calendar's refusals through with a sentence", async () => {
  m.book.mockResolvedValueOnce({ ok: false, error: "slot_frozen", status: 409 });
  const res = await post({ environment: "production", title: "x" });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: "slot_frozen", message: expect.stringContaining("frozen") });
});

it("refuses bad bodies, unknown environments and owners who can't deploy before booking", async () => {
  expect((await post({ environment: "production", title: "x", extra: 1 })).status).toBe(422);
  m.env.mockResolvedValueOnce(null);
  expect((await post({ environment: "nope", title: "x" })).status).toBe(404);
  m.actor.mockResolvedValueOnce({ ok: false, status: 403, error: "deploy_not_permitted" });
  expect((await post({ environment: "production", title: "x" })).status).toBe(403);
  m.env.mockResolvedValueOnce(undefined);
  expect((await post({ environment: "production", title: "x" })).status).toBe(503);
  expect(m.book).not.toHaveBeenCalled();
});

it("needs a deploy:slots key", async () => {
  m.auth.mockResolvedValue({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "deploy:slots" });
  expect((await post({ environment: "production", title: "x" })).status).toBe(403);
  expect((await get("environment=production")).status).toBe(403);
});

it("reads where the owner stands, the slots ahead and clear times", async () => {
  m.read.mockResolvedValue({ environment: { id: "env_prod", slug: "production", name: "Production", changeWindowRuleJson: null, slotRequired: true }, slots: [slot], policy: { feeds: "on", feedDetail: "full", overlap: "warn" } });
  const res = await get("environment=production&minutes=15");
  expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(data.environment).toEqual({ slug: "production", name: "Production", slotRequired: true });
  expect(data.standing).toMatchObject({ slotRequired: true, mayDeployNow: false, yourNextSlot: { id: "s1" } });
  expect(data.slots[0]).toMatchObject({ id: "s1", yours: true });
  expect(data.openings.length).toBeGreaterThan(0);
  m.read.mockResolvedValueOnce("not_found");
  expect((await get("environment=production")).status).toBe(404);
  m.read.mockResolvedValueOnce(null);
  expect((await get("environment=production")).status).toBe(503);
  expect((await get("environment=Prod!")).status).toBe(422);
  expect((await get("environment=production&minutes=2")).status).toBe(422);
});

it("cancels only the owner's own slot", async () => {
  m.cancel.mockResolvedValueOnce({ ok: true });
  const del = (id: string) => DELETE(new NextRequest(`http://localhost/api/v1/deploy-slots/${id}`, { method: "DELETE", headers: { authorization: "Bearer k" } }), { params: Promise.resolve({ id }) });
  expect((await del("s1")).status).toBe(200);
  expect(m.cancel).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", canManage: false, slotId: "s1", via: { apiKeyId: "key1" } }));
  m.cancel.mockResolvedValueOnce({ ok: false, error: "slot_not_yours", status: 403 });
  expect((await del("s2")).status).toBe(403);
  expect((await del("bad id!")).status).toBe(404);
});

const patch = (id: string, body: unknown) => PATCH(new NextRequest(`http://localhost/api/v1/deploy-slots/${id}`, { method: "PATCH", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

it("changes the owner's own slot in place and says what the new time means", async () => {
  m.change.mockResolvedValueOnce({ ok: true, slot: { ...slot, endsAt: "2099-01-01T11:00:00.000Z" }, changed: ["end"], check: { verdict: "warn", fit: { kind: "fits" }, overlaps: [{ bookedBy: "Sam" }], oneAtATime: false } });
  const res = await patch("s1", { minutes: 60, note: null });
  expect(res.status).toBe(200);
  expect((await res.json()).data).toMatchObject({ slot: { id: "s1", environment: "production", endsAt: "2099-01-01T11:00:00.000Z", yours: true }, changed: ["end"], verdict: "warn", warnings: ["It overlaps Sam's slot on this environment."] });
  expect(m.change).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", canManage: false, slotId: "s1", via: { apiKeyId: "key1" }, body: { minutes: 60, note: null } }));
  m.change.mockResolvedValueOnce({ ok: false, error: "slot_frozen", status: 409 });
  const refused = await patch("s1", { startsAt: "2099-01-02T10:00:00Z" });
  expect(refused.status).toBe(409);
  expect((await refused.json()).message).toMatch(/frozen/);
});

it("ends an open slot with { end: now } and refuses a malformed change untouched", async () => {
  m.free.mockResolvedValueOnce({ ok: true, slot: { ...slot, endsAt: "2099-01-01T10:10:00.000Z" }, freedMs: 20 * 60_000 });
  const res = await patch("s1", { end: "now" });
  expect((await res.json()).data).toMatchObject({ ended: true, freedMinutes: 20, slot: { endsAt: "2099-01-01T10:10:00.000Z" } });
  expect(m.free).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", canManage: false, slotId: "s1" }));
  for (const body of [{}, { end: "later" }, { end: "now", title: "x" }, { owner: "u2" }, { minutes: 2 }, { minutes: 30, endsAt: "2099-01-01T11:00:00Z" }, { startsAt: "tomorrow" }, { title: " " }]) {
    expect((await patch("s1", body)).status).toBe(422);
  }
  expect((await patch("bad id!", { end: "now" })).status).toBe(404);
  expect(m.change).not.toHaveBeenCalled();
  expect(m.free).toHaveBeenCalledTimes(1);
});
