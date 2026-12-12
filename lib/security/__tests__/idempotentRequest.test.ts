// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const idem = vi.hoisted(() => ({ claim: vi.fn(), complete: vi.fn(async () => {}), release: vi.fn(async () => {}) }));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: idem.claim, completeIdempotencySlot: idem.complete, releaseIdempotencySlot: idem.release }));
import { idempotentRequest } from "../idempotentRequest";

const req = (key?: string) => new NextRequest("http://localhost/x", { method: "POST", headers: key ? { "idempotency-key": key } : {} });
const input = { organizationId: "o", routePath: "POST /x", body: { a: 1 }, headers: { "Cache-Control": "no-store" } };
const fresh = (recordId: string) => ({ decision: { kind: "no_record", message: "" }, recordId });

describe("idempotentRequest", () => {
  beforeEach(() => vi.clearAllMocks());

  it("without the header just runs, and never touches the store", async () => {
    const run = vi.fn(async () => ({ status: 201, body: { ok: true } }));
    const res = await idempotentRequest(req(), input, run);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(idem.claim).not.toHaveBeenCalled();
  });

  it("keeps 2xx as completed and 4xx as failed, so a retry replays them", async () => {
    idem.claim.mockResolvedValueOnce(fresh("s1"));
    await idempotentRequest(req("key-00001"), input, async () => ({ status: 201, body: { ok: true } }));
    expect(idem.complete).toHaveBeenLastCalledWith(expect.objectContaining({ recordId: "s1", status: "completed", responseStatus: 201 }));
    idem.claim.mockResolvedValueOnce(fresh("s2"));
    await idempotentRequest(req("key-00002"), input, async () => ({ status: 409, body: { ok: false } }));
    expect(idem.complete).toHaveBeenLastCalledWith(expect.objectContaining({ recordId: "s2", status: "failed", responseStatus: 409 }));
  });

  it("with keepSuccessOnly gives the key back on a 4xx so a later retry runs again", async () => {
    idem.claim.mockResolvedValueOnce(fresh("s9"));
    const res = await idempotentRequest(req("key-00009"), { ...input, keepSuccessOnly: true }, async () => ({ status: 409, body: { ok: false } }));
    expect(res.status).toBe(409);
    expect(idem.release).toHaveBeenCalledWith("s9");
    expect(idem.complete).not.toHaveBeenCalled();
    idem.claim.mockResolvedValueOnce(fresh("s10"));
    await idempotentRequest(req("key-00010"), { ...input, keepSuccessOnly: true }, async () => ({ status: 200, body: { ok: true } }));
    expect(idem.complete).toHaveBeenLastCalledWith(expect.objectContaining({ recordId: "s10", status: "completed" }));
  });

  it("gives the key back on 5xx and on a throw", async () => {
    idem.claim.mockResolvedValue(fresh("s3"));
    expect((await idempotentRequest(req("key-00003"), input, async () => ({ status: 503, body: { ok: false } }))).status).toBe(503);
    await expect(idempotentRequest(req("key-00003"), input, async () => { throw new Error("db"); })).rejects.toThrow("db");
    expect(idem.release).toHaveBeenCalledTimes(2);
    expect(idem.complete).not.toHaveBeenCalled();
  });

  it("replays, and refuses in-flight, mismatched and malformed keys without running", async () => {
    const run = vi.fn(async () => ({ status: 201, body: { ok: true } }));
    idem.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 200, cachedResponse: { httpStatus: 201, body: { ok: true, id: "first" } }, message: "" }, recordId: null });
    const replay = await idempotentRequest(req("key-00004"), input, run);
    expect(replay.status).toBe(201);
    expect(replay.headers.get("x-vxl-idempotent-replay")).toBe("true");
    expect(replay.headers.get("cache-control")).toBe("no-store");
    idem.claim.mockResolvedValueOnce({ decision: { kind: "in_flight", httpStatus: 409, message: "" }, recordId: null });
    expect((await idempotentRequest(req("key-00004"), input, run)).status).toBe(409);
    idem.claim.mockResolvedValueOnce({ decision: { kind: "body_mismatch", httpStatus: 422, message: "" }, recordId: null });
    expect((await idempotentRequest(req("key-00004"), input, run)).status).toBe(422);
    expect((await idempotentRequest(req("bad key!"), input, run)).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });
});
