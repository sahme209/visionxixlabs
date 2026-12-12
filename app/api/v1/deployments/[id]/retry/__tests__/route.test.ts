// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { userId: "u1" } })),
  control: vi.fn(),
  claim: vi.fn(async (): Promise<unknown> => ({ decision: { kind: "no_record", message: "" }, recordId: "slot1" })),
  complete: vi.fn(async () => {}),
  release: vi.fn(async () => {}),
}));
vi.mock("@/lib/changes/apiAuth", async (orig) => ({ ...(await orig<typeof import("@/lib/changes/apiAuth")>()), changeApiAuth: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ hasExplicitDeployScope: () => true, resolveApiKeyDeployActor: m.actor, createApiKeyGithubWriteGuard: vi.fn() }));
vi.mock("@/lib/releaseops/deploymentRunControl", () => ({ controlDeploymentRun: m.control }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: m.claim, completeIdempotencySlot: m.complete, releaseIdempotencySlot: m.release }));
import { POST } from "../route";

const ctx = { params: Promise.resolve({ id: "dep_9" }) };
const send = (key?: string) => POST(new NextRequest("http://localhost/api/v1/deployments/dep_9/retry", { method: "POST", headers: { authorization: "Bearer k", ...(key ? { "idempotency-key": key } : {}) } }), ctx);
const queued = { ok: true, data: { id: "dep_9", action: "retry", status: "queued" } };
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ organizationId: "o", apiKeyId: "key1", scopes: ["deploy:request"] }); });

it("without a key behaves as before and keeps no-store", async () => {
  m.control.mockResolvedValueOnce(NextResponse.json(queued));
  const res = await send();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(queued);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(m.claim).not.toHaveBeenCalled();
});

it("with a key, a timed-out retry sent again gets the first answer and starts nothing twice", async () => {
  m.control.mockResolvedValueOnce(NextResponse.json(queued));
  expect(await (await send("ci-run-7-retry")).json()).toEqual(queued);
  expect(m.complete).toHaveBeenCalledWith(expect.objectContaining({ recordId: "slot1", status: "completed", responseBody: queued }));
  m.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 200, cachedResponse: { httpStatus: 200, body: queued }, message: "" }, recordId: null });
  const again = await send("ci-run-7-retry");
  expect(again.headers.get("x-vxl-idempotent-replay")).toBe("true");
  expect(await again.json()).toEqual(queued);
  expect(m.control).toHaveBeenCalledTimes(1);
});

it("with a key, a refusal (change window closed) gives the key back so the same retry can run later", async () => {
  m.control.mockResolvedValueOnce(NextResponse.json({ ok: false, error: "change_window_closed" }, { status: 409 }));
  const res = await send("ci-run-7-retry");
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: "change_window_closed" });
  expect(m.release).toHaveBeenCalledWith("slot1");
  expect(m.complete).not.toHaveBeenCalled();
});
