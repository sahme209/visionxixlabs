import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  findPairing: vi.fn(),
  findUser: vi.fn(),
  createUser: vi.fn(),
  createVerificationToken: vi.fn(),
  issueVerificationToken: vi.fn(),
  sendVerificationEmail: vi.fn(),
  upsertMembership: vi.fn(),
  createAudit: vi.fn(),
  rateLimit: vi.fn(() => true),
  hash: vi.fn(async () => "hashed-password"),
  findProfile: vi.fn(async () => null),
  createProfile: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    desktopPairingChallengeRecord: { findUnique: mocks.findPairing },
    user: { findUnique: mocks.findUser, create: mocks.createUser },
    emailVerificationToken: { create: mocks.createVerificationToken },
    orgMembership: { upsert: mocks.upsertMembership },
    auditLog: { create: mocks.createAudit },
    workspaceProfile: { findUnique: mocks.findProfile, create: mocks.createProfile },
  },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => ({})) }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: mocks.rateLimit }));
vi.mock("bcryptjs", () => ({ hash: mocks.hash }));
vi.mock("@/lib/auth/emailVerification", () => ({
  issueEmailVerificationToken: mocks.issueVerificationToken,
  sendEmailVerification: mocks.sendVerificationEmail,
  emailVerificationDeliverable: () => Boolean(process.env.RESEND_API_KEY?.startsWith("re_")),
}));

function request(body: object, cookie?: string) {
  return new NextRequest("https://visionxixlabs.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.8", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

const validBody = {
  email: " New.User@Example.test ",
  password: "twelve-char-password",
  name: "New Operator",
  desktopChallenge: "pairing-123",
  acceptedTerms: true,
  workspaceUse: "personal",
};

describe("desktop-initiated signup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DATABASE_URL", "postgresql://test.invalid/axiom");
    vi.stubEnv("RESEND_API_KEY", "re_test_verification");
    mocks.rateLimit.mockReturnValue(true);
    mocks.findPairing.mockResolvedValue({ status: "pending", consumedAt: null, expiresAt: new Date("2030-01-01T00:00:00.000Z") });
    mocks.findUser.mockResolvedValue(null);
    mocks.createUser.mockResolvedValue({ id: "user-1", email: "new.user@example.test", name: "New Operator" });
    mocks.issueVerificationToken.mockReturnValue({ token: "opaque-token", tokenHash: "hashed-token", expiresAt: new Date("2030-01-02T00:00:00.000Z") });
    mocks.createVerificationToken.mockResolvedValue({});
    mocks.sendVerificationEmail.mockResolvedValue(true);
    mocks.upsertMembership.mockResolvedValue({});
  });

  it("requires explicit terms acceptance before database access", async () => {
    const { POST } = await import("../../app/api/auth/signup/route");
    const response = await POST(request({ ...validBody, acceptedTerms: false }));
    expect(response.status).toBe(400);
    expect(mocks.findPairing).not.toHaveBeenCalled();
  });

  it("rejects an expired or unknown desktop pairing request", async () => {
    mocks.findPairing.mockResolvedValue(null);
    const { POST } = await import("../../app/api/auth/signup/route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(400);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it("creates an identity without granting a free plan", async () => {
    const { POST } = await import("../../app/api/auth/signup/route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(200);
    expect(mocks.createUser).toHaveBeenCalledWith({
      data: {
        email: "new.user@example.test",
        passwordHash: "hashed-password",
        name: "New Operator",
      },
    });
    expect(mocks.createVerificationToken).toHaveBeenCalledWith({
      data: { userId: "user-1", tokenHash: "hashed-token", expiresAt: new Date("2030-01-02T00:00:00.000Z") },
    });
    expect(mocks.sendVerificationEmail).toHaveBeenCalledWith({ to: "new.user@example.test", token: "opaque-token" });
    expect(JSON.stringify(mocks.createUser.mock.calls)).not.toContain("starter");
  });

  it("passes only the pairing destination matching its validated desktop request into proof mail", async () => {
    const { POST } = await import("../../app/api/auth/signup/route");
    await POST(request({ ...validBody, callbackUrl: "/desktop/connect?challenge=pairing-123&intent=sign_up" }));
    expect(mocks.sendVerificationEmail).toHaveBeenCalledWith({ to: "new.user@example.test", token: "opaque-token", callbackUrl: "/desktop/connect?challenge=pairing-123&intent=sign_up" });
  });
  it.each(["https://evil.test", "/desktop/connect?challenge=other-device"])("drops invalid or mismatched proof destinations %s without bypassing challenge validation", async (callbackUrl) => {
    const { POST } = await import("../../app/api/auth/signup/route");
    await POST(request({ ...validBody, callbackUrl }));
    expect(mocks.findPairing).toHaveBeenCalledWith({ where: { id: "pairing-123" } });
    expect(mocks.sendVerificationEmail).toHaveBeenCalledWith({ to: "new.user@example.test", token: "opaque-token" });
  });

  it("still returns the created identity when workspace membership bootstrap fails (self-heals on next sign-in)", async () => {
    mocks.upsertMembership.mockRejectedValue(new Error("unique constraint race"));
    const { POST } = await import("../../app/api/auth/signup/route");
    const response = await POST(request(validBody));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.id).toBe("user-1");
  });

  it("rate-limits repeated account creation attempts", async () => {
    mocks.rateLimit.mockReturnValue(false);
    const { POST } = await import("../../app/api/auth/signup/route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(429);
    expect(mocks.findPairing).not.toHaveBeenCalled();
  });

  it("doesn't count a form that fails validation against the sign-up limit", async () => {
    const { POST } = await import("../../app/api/auth/signup/route");
    for (const bad of [{ ...validBody, workspaceUse: undefined }, { ...validBody, password: "short" }, { ...validBody, workspaceUse: "company", companyName: "A".repeat(81) }]) {
      const response = await POST(request(bad));
      expect(response.status).toBe(400);
    }
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    const ok = await POST(request(validBody));
    expect(ok.status).toBe(200);
    expect(mocks.rateLimit).toHaveBeenCalledTimes(1);
  });

  it("lets an invitation create an account for the invited email only, with no desktop request", async () => {
    vi.stubEnv("INVITE_LINK_SECRET", "x".repeat(48));
    const { createInviteToken } = await import("@/lib/workforce/domains/inviteLinks");
    const token = createInviteToken("org-1", "new.user@example.test", "operator", "admin-1");
    const { POST } = await import("../../app/api/auth/signup/route");
    const wrong = await POST(request({ ...validBody, desktopChallenge: undefined, inviteToken: token, email: "someone@example.test" }));
    expect(wrong.status).toBe(400);
    const ok = await POST(request({ ...validBody, desktopChallenge: undefined, inviteToken: token }));
    expect(ok.status).toBe(200);
    expect(mocks.findPairing).not.toHaveBeenCalled();
    expect(mocks.sendVerificationEmail).toHaveBeenCalledWith(expect.objectContaining({ callbackUrl: `/accept-invite/${token}` }));
  });

  it("records the first-touch channel when the visitor allowed measurement", async () => {
    const { encodeFirstTouch } = await import("@/lib/growth/firstTouch");
    const cookie = `v19_first_touch=${encodeFirstTouch({ source: "news.ycombinator.com", medium: null, campaign: null, landing: "/change-safety", channel: "hacker_news", at: "2026-12-01" })}`;
    const { POST } = await import("../../app/api/auth/signup/route");
    const response = await POST(request(validBody, cookie));
    expect(response.status).toBe(200);
    expect(mocks.createAudit).toHaveBeenCalledWith({ data: { action: "signup.source", actor: "system", metadata: expect.objectContaining({ userId: "user-1", channel: "hacker_news", landing: "/change-safety" }) } });
  });

  it("records nothing without a valid first-touch cookie, and a failed record never blocks sign-up", async () => {
    const { POST } = await import("../../app/api/auth/signup/route");
    expect((await POST(request(validBody, "v19_first_touch=garbage"))).status).toBe(200);
    expect(mocks.createAudit).not.toHaveBeenCalled();
    const { encodeFirstTouch } = await import("@/lib/growth/firstTouch");
    mocks.createAudit.mockRejectedValueOnce(new Error("db down"));
    mocks.findUser.mockResolvedValue(null);
    const cookie = `v19_first_touch=${encodeFirstTouch({ source: "direct", medium: null, campaign: null, landing: "/", channel: "direct", at: "2026-12-01" })}`;
    expect((await POST(request(validBody, cookie))).status).toBe(200);
  });

  it("asks who the account is for and refuses a company without a usable name", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    const missing = await POST(request({ ...validBody, workspaceUse: undefined }));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toMatch(/company or for personal use/);
    const unnamed = await POST(request({ ...validBody, workspaceUse: "company", companyName: " " }));
    expect(unnamed.status).toBe(400);
    expect((await unnamed.json()).error).toMatch(/company name/);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it("names a company workspace after the company, and a personal one \"Personal workspace\"", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    expect((await POST(request({ ...validBody, workspaceUse: "company", companyName: "  Quarry   Pay  " }))).status).toBe(200);
    expect(mocks.createProfile).toHaveBeenLastCalledWith({ data: expect.objectContaining({ name: "Quarry Pay", updatedBy: "user-1" }) });
    expect((await POST(request(validBody))).status).toBe(200);
    expect(mocks.createProfile).toHaveBeenLastCalledWith({ data: expect.objectContaining({ name: "Personal workspace" }) });
  });

  it("never overwrites a name the workspace already has", async () => {
    mocks.findProfile.mockResolvedValueOnce({ name: "Existing Co" } as never);
    const { POST } = await import("@/app/api/auth/signup/route");
    expect((await POST(request({ ...validBody, workspaceUse: "company", companyName: "Other" }))).status).toBe(200);
    expect(mocks.createProfile).not.toHaveBeenCalled();
  });
});
