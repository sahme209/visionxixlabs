// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "operator" })),
  start: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, data: { id: "run1", status: "awaiting_approval", requiredApprovals: 1 } })),
  list: vi.fn(async (): Promise<unknown[]> => [{ id: "run1", status: "awaiting_approval" }]),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/releaseops/runbookRuns", () => ({ startRunbookRun: m.start, listRunbookRuns: m.list }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const idem = vi.hoisted(() => ({ claim: vi.fn(), complete: vi.fn(async () => {}), release: vi.fn(async () => {}) }));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: idem.claim, completeIdempotencySlot: idem.complete, releaseIdempotencySlot: idem.release }));
import { GET, POST } from "../route";

const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/runbooks/runs", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
const good = { key: "db-failover", environment: "production", reason: "Primary database unreachable (INC-42)", source: "pagerduty:INC-42" };
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["runbook:request"] }); });

it("asks for the run as the key's owner, marked as coming from the key and its source", async () => {
  const res = await post(good);
  expect(res.status).toBe(201);
  expect((await res.json()).data).toEqual({ id: "run1", status: "awaiting_approval", requiredApprovals: 1 });
  expect(m.start).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", roles: ["operator"], key: "db-failover", environment: "production", reason: good.reason, changeTicket: null, via: { apiKeyId: "key1", source: "pagerduty:INC-42" } });
});

it("refuses bad payloads, missing owners and passes gate refusals through", async () => {
  expect((await post({ ...good, reason: "short" })).status).toBe(422);
  expect((await post({ ...good, extra: 1 })).status).toBe(422);
  expect((await post({ ...good, source: "<script>" })).status).toBe(422);
  expect((await post({ ...good, key: "../x" })).status).toBe(422);
  expect(m.start).not.toHaveBeenCalled();
  m.owner.mockResolvedValueOnce(null);
  expect((await post(good)).status).toBe(403);
  m.owner.mockResolvedValueOnce(undefined);
  expect((await post(good)).status).toBe(503);
  m.start.mockResolvedValueOnce({ ok: false, error: "change_window_closed", status: 409 });
  const refused = await post(good);
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toBe("change_window_closed");
  m.start.mockRejectedValueOnce(new Error("db down"));
  expect((await post(good)).status).toBe(503);
});

it("asks authentication for the runbook:request scope, and stops when it refuses", async () => {
  await post(good);
  expect(m.auth.mock.calls[0][0]).toMatchObject({ requiredScope: "runbook:request", route: "POST /api/v1/runbooks/runs" });
  m.auth.mockResolvedValue({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "runbook:request" });
  m.start.mockClear();
  expect((await post(good)).status).toBe(403);
  expect((await GET(new NextRequest("http://localhost/api/v1/runbooks/runs", { headers: { authorization: "Bearer k" } }))).status).toBe(403);
  expect(m.start).not.toHaveBeenCalled();
  expect(m.list).not.toHaveBeenCalled();
});

it("lists runs", async () => {
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["runbook:*"] });
  const res = await GET(new NextRequest("http://localhost/api/v1/runbooks/runs", { headers: { authorization: "Bearer k" } }));
  expect(res.status).toBe(200);
  expect((await res.json()).data).toHaveLength(1);
});

it("a retried alert webhook with the same Idempotency-Key gets the first answer, not a second run", async () => {
  const keyed = () => POST(new NextRequest("http://localhost/api/v1/runbooks/runs", { method: "POST", headers: { authorization: "Bearer k", "idempotency-key": "pagerduty:INC-42" }, body: JSON.stringify(good) }));
  idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot1" });
  expect((await keyed()).status).toBe(201);
  expect(idem.complete).toHaveBeenCalledWith(expect.objectContaining({ recordId: "slot1", status: "completed", responseStatus: 201 }));
  idem.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 200, cachedResponse: { httpStatus: 201, body: { ok: true, data: { id: "run1" } } }, message: "" }, recordId: null });
  const replay = await keyed();
  expect(replay.status).toBe(201);
  expect(replay.headers.get("x-vxl-idempotent-replay")).toBe("true");
  expect(m.start).toHaveBeenCalledTimes(1);
  // An unreadable key owner (503) gives the key back for the next retry.
  idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot2" });
  m.owner.mockResolvedValueOnce(undefined);
  expect((await keyed()).status).toBe(503);
  expect(idem.release).toHaveBeenCalledWith("slot2");
});
