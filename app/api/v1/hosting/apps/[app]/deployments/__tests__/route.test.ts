import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@/lib/changes/apiAuth", () => ({ changeApiAuth: m.auth, noStore: { "Cache-Control": "private, no-store" } }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ hasExplicitDeployScope: () => true, resolveApiKeyDeployActor: m.actor }));
vi.mock("@/lib/hosting/hostingUploadsStore", () => ({ createUploadDeployment: m.create }));
const idem = vi.hoisted(() => ({ claim: vi.fn(), complete: vi.fn(async () => {}), release: vi.fn(async () => {}) }));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: idem.claim, completeIdempotencySlot: idem.complete, releaseIdempotencySlot: idem.release }));

import { POST } from "../route";

const params = { params: Promise.resolve({ app: "web" }) };
const upload = (bytes: string, key?: string) => POST(new NextRequest("http://localhost/api/v1/hosting/apps/web/deployments", {
  method: "POST",
  headers: { authorization: "Bearer k", "content-type": "application/gzip", ...(key ? { "idempotency-key": key } : {}) },
  body: bytes,
}), params);

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "org1", apiKeyId: "key1", scopes: ["deploy:request"] });
  m.actor.mockResolvedValue({ ok: true, actor: { userId: "u1" } });
  m.create.mockResolvedValue({ ok: true, deployment: { id: "ro1", status: "pending" } });
});

describe("POST /api/v1/hosting/apps/{app}/deployments", () => {
  it("builds once per Idempotency-Key and replays the first answer", async () => {
    idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot1" });
    const first = await upload("folder-bytes", "ci-run-77");
    expect(first.status).toBe(202);
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(idem.complete).toHaveBeenCalledWith(expect.objectContaining({ recordId: "slot1", status: "completed", responseStatus: 202 }));

    idem.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 202, cachedResponse: { httpStatus: 202, body: { ok: true, data: { id: "ro1" } } }, message: "" }, recordId: null });
    const replay = await upload("folder-bytes", "ci-run-77");
    expect(replay.status).toBe(202);
    expect(replay.headers.get("x-vxl-idempotent-replay")).toBe("true");
    expect(await replay.json()).toEqual({ ok: true, data: { id: "ro1" } });
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it("hashes the folder bytes, so another folder under the same key doesn't match", async () => {
    idem.claim.mockResolvedValue({ decision: { kind: "no_record", message: "" }, recordId: "s" });
    await upload("folder-a", "k-12345678");
    await upload("folder-b", "k-12345678");
    const [a, b] = idem.claim.mock.calls.map((c) => (c[0] as { requestBodyHash: string }).requestBodyHash);
    expect(a).not.toBe(b);
  });

  it("gives the key back when hosting is unavailable, so a retry builds", async () => {
    idem.claim.mockResolvedValueOnce({ decision: { kind: "no_record", message: "" }, recordId: "slot2" });
    m.create.mockResolvedValueOnce({ ok: false, error: "hosting_unavailable" });
    const res = await upload("folder-bytes", "ci-run-78");
    expect(res.status).toBe(503);
    expect(idem.release).toHaveBeenCalledWith("slot2");
    expect(idem.complete).not.toHaveBeenCalled();
  });

  it("runs as before without the header", async () => {
    const res = await upload("folder-bytes");
    expect(res.status).toBe(202);
    expect(idem.claim).not.toHaveBeenCalled();
    m.create.mockResolvedValueOnce({ ok: false, error: "app_not_found" });
    expect((await upload("folder-bytes")).status).toBe(404);
  });
});
