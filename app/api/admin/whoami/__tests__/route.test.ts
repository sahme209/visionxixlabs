import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getServerSession, backOfficeRequestLock } = vi.hoisted(() => ({ getServerSession: vi.fn(), backOfficeRequestLock: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/backOffice/backOfficeGate.server", () => ({ backOfficeRequestLock }));

async function diagnose(access: unknown, adminEmails = " owner@example.test, reviewer@example.test ") {
  vi.resetModules();
  vi.stubEnv("ADMIN_EMAILS", adminEmails);
  backOfficeRequestLock.mockResolvedValue(access);
  getServerSession.mockResolvedValue({ user: { email: "owner@example.test", id: "u1" } });
  const { GET } = await import("../route");
  return GET(new NextRequest("https://example.test/api/admin/whoami"));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("admin identity diagnostic", () => {
  it("is an ordinary 404 for anyone the back office lock refuses, without configuration details", async () => {
    for (const reason of ["hidden", "sign_in", "step_up"]) {
      const response = await diagnose({ ok: false, reason });
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({ error: "Not found." });
    }
  });

  it("says when the caller is rate limited", async () => {
    const response = await diagnose({ ok: false, reason: "rate_limited" });
    expect(response.status).toBe(429);
  });

  it("returns the diagnostic for the unlocked owner", async () => {
    const response = await diagnose({ ok: true, email: "owner@example.test", stepUp: { method: "passkey", expiresAtMs: 1 } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      signedIn: true, email: "owner@example.test", adminListCount: 2, adminListEmpty: false,
      isAdmin: true, nextStep: "OK — admin endpoints should work.",
    });
    expect(backOfficeRequestLock).toHaveBeenCalledWith(expect.anything(), "owner@example.test", "api:/api/admin/whoami");
  });
});
