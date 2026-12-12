// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "operator" })),
  flip: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, value: { id: "flip1", status: "awaiting_approval" } })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/flags/v19/flagStore", () => ({ requestFlip: m.flip }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const idem = vi.hoisted(() => ({ claim: vi.fn(), complete: vi.fn(async () => {}), release: vi.fn(async () => {}) }));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: idem.claim, completeIdempotencySlot: idem.complete, releaseIdempotencySlot: idem.release }));
import { POST } from "../route";

const good = { flagKey: "new-checkout", environment: "production", enabled: true, reason: "Turn on for launch" };
const post = (body: unknown, key?: string) =>
  POST(new NextRequest("http://localhost/api/v1/flags/flips", { method: "POST", headers: { authorization: "Bearer k", ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["flags:flip"] }); });

it("asks for the flip as the key's owner", async () => {
  const res = await post(good);
  expect(res.status).toBe(201);
  expect((await res.json()).data).toEqual({ id: "flip1", status: "awaiting_approval" });
  expect(m.flip).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", userId: "u1" }), expect.objectContaining({ flagKey: "new-checkout", enabled: true }));
  expect(idem.claim).not.toHaveBeenCalled();
});

it("a retried flip with the same Idempotency-Key gets the first answer, not a second change", async () => {
  idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot1" });
  expect((await post(good, "flip-retry-0001-abcdef")).status).toBe(201);
  expect(idem.complete).toHaveBeenCalledWith(expect.objectContaining({ recordId: "slot1", status: "completed", responseStatus: 201 }));
  idem.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 200, cachedResponse: { httpStatus: 201, body: { ok: true, data: { id: "flip1" } } }, message: "" }, recordId: null });
  const again = await post(good, "flip-retry-0001-abcdef");
  expect(again.status).toBe(201);
  expect(again.headers.get("X-VXL-Idempotent-Replay")).toBe("true");
  expect(m.flip).toHaveBeenCalledTimes(1);
});

it("a refusal gives the key back so a later retry runs again", async () => {
  idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot2" });
  m.flip.mockResolvedValueOnce({ ok: false, error: "change_window_closed", status: 409 });
  const res = await post(good, "flip-retry-0002-abcdef");
  expect(res.status).toBe(409);
  expect(idem.release).toHaveBeenCalledWith("slot2");
});
