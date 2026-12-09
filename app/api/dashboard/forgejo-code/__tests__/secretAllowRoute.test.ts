import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["admin"], displayName: "Sam" })),
  allow: vi.fn(async (): Promise<unknown> => ({ ok: true })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/integrations/forgejo/forgejoCode", () => ({ allowSecretFromV19: m.allow }));

import { POST } from "../secret-allow/route";

const req = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/dashboard/forgejo-code/secret-allow", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const FP = "ab".repeat(8);

beforeEach(() => vi.clearAllMocks());

describe("secret allow route", () => {
  it("records an owner's or admin's allowance with the cleaned reason", async () => {
    const res = await POST(req({ repository: "acme/api", number: 7, fingerprint: FP, reason: " fixture key,  never valid " }));
    expect(res.status).toBe(200);
    expect(m.allow).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", repository: "acme/api", number: 7, fingerprint: FP, reason: "fixture key, never valid" });
  });

  it("refuses anyone else", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: true, organizationId: "o", userId: "u2", roles: ["operator"], displayName: "Lee" });
    const res = await POST(req({ repository: "acme/api", number: 7, fingerprint: FP, reason: "fixture key, never valid" }));
    expect(res.status).toBe(403);
    expect(m.allow).not.toHaveBeenCalled();
  });

  it("refuses a short reason or a bad fingerprint", async () => {
    expect(await (await POST(req({ repository: "acme/api", number: 7, fingerprint: FP, reason: "ok" }))).json()).toEqual({ ok: false, error: "reason_too_short" });
    expect((await POST(req({ repository: "acme/api", number: 7, fingerprint: "nope", reason: "fixture key, never valid" }))).status).toBe(400);
  });

  it("maps refusals to statuses", async () => {
    m.allow.mockResolvedValueOnce({ ok: false, error: "finding_not_found" });
    expect((await POST(req({ repository: "acme/api", number: 7, fingerprint: FP, reason: "fixture key, never valid" }))).status).toBe(404);
    m.allow.mockResolvedValueOnce({ ok: false, error: "secrets_unverifiable" });
    expect((await POST(req({ repository: "acme/api", number: 7, fingerprint: FP, reason: "fixture key, never valid" }))).status).toBe(503);
  });
});
