import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  resolve: vi.fn(), required: vi.fn(), send: vi.fn(), unenrolled: vi.fn(), token: vi.fn(),
  db: {
    secureAuditRecord: { findMany: vi.fn() },
    orgMembership: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    auditEvent: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/db", () => ({ prisma: m.db }));
vi.mock("@/lib/iam/emailDomainPolicyServer", () => ({ checkInviteDomain: async () => ({ ok: true }) }));
vi.mock("@/lib/audit/requiredAudit", () => ({ recordRequiredAudit: m.required }));
vi.mock("@/lib/auth/emailVerification", () => ({ sendWorkspaceInvite: m.send }));
vi.mock("@/lib/workspace/workspaceNames", () => ({ readWorkspaceNames: vi.fn().mockResolvedValue(new Map([["org-1", "Acme"]])) }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: m.unenrolled }));
vi.mock("@/lib/workforce/domains/inviteLinks", () => ({ createInviteToken: m.token, ASSIGNABLE_ROLES: ["admin", "operator", "security_reviewer", "finance_viewer", "read_only"] }));

const req = (body: unknown) => new NextRequest("https://app.test/api/desktop/workspace-members/invites/resend", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const admin = { userId: "me", organizationId: "org-1", role: "admin", capabilities: ["members:manage"] };
const invite = (email: string, role: string, daysAgo = 1) => ({ occurredAt: new Date(Date.now() - daysAgo * 86_400_000), detail: { action: "team_invite_minted", email, role } });

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue(admin);
  m.db.secureAuditRecord.findMany.mockResolvedValue([invite("pat@example.test", "admin")]);
  m.db.orgMembership.findMany.mockResolvedValue([{ userId: "me" }]);
  m.db.user.findMany.mockResolvedValue([{ email: "me@example.test" }]);
  m.db.auditEvent.findMany.mockResolvedValue([]);
  m.unenrolled.mockResolvedValue(true);
  m.token.mockReturnValue("tok");
  m.required.mockResolvedValue(undefined);
  m.send.mockResolvedValue(true);
});

describe("POST /api/desktop/workspace-members/invites/resend", () => {
  it("requires a desktop session that can manage members", async () => {
    const { POST } = await import("../invites/resend/route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await POST(req({ email: "pat@example.test" }))).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "members:manage", allowApiKey: false }));
  });

  it("resends with the pending invite's own role, audits it and emails a fresh link", async () => {
    const { POST } = await import("../invites/resend/route");
    const res = await POST(req({ email: " Pat@Example.test " }));
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, data: { email: "pat@example.test", role: "admin", emailed: true } });
    expect(body.data.inviteUrl).toBeUndefined();
    expect(m.token).toHaveBeenCalledWith("org-1", "pat@example.test", "admin", "me");
    expect(m.required).toHaveBeenCalledWith(expect.objectContaining({ action: "members.invite", outcome: "success", detail: expect.objectContaining({ action: "team_invite_minted", email: "pat@example.test", role: "admin", resend: true }) }));
    expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ to: "pat@example.test", url: expect.stringMatching(/\/accept-invite\/tok$/), workspaceName: "Acme", role: "admin" }));
  });

  it("returns the link only when email isn't configured", async () => {
    const { POST } = await import("../invites/resend/route");
    m.send.mockResolvedValueOnce(false);
    const body = await (await POST(req({ email: "pat@example.test" }))).json();
    expect(body.data).toMatchObject({ emailed: false, inviteUrl: expect.stringMatching(/\/accept-invite\/tok$/) });
  });

  it("refuses an email with no pending invite: unknown, accepted, cancelled or expired", async () => {
    const { POST } = await import("../invites/resend/route");
    expect((await (await POST(req({ email: "nobody@example.test" }))).json()).error).toBe("invite_not_pending");
    m.db.user.findMany.mockResolvedValueOnce([{ email: "pat@example.test" }]);
    expect((await (await POST(req({ email: "pat@example.test" }))).json()).error).toBe("invite_not_pending");
    m.db.auditEvent.findMany.mockResolvedValueOnce([{ subjectId: "pat@example.test", createdAt: new Date() }]);
    expect((await (await POST(req({ email: "pat@example.test" }))).json()).error).toBe("invite_not_pending");
    m.db.secureAuditRecord.findMany.mockResolvedValueOnce([invite("pat@example.test", "admin", 8)]);
    expect((await (await POST(req({ email: "pat@example.test" }))).json()).error).toBe("invite_not_pending");
    expect(m.token).not.toHaveBeenCalled();
    expect(m.send).not.toHaveBeenCalled();
  });

  it("waits while the workspace is enrolled in Governance", async () => {
    const { POST } = await import("../invites/resend/route");
    m.unenrolled.mockResolvedValueOnce(false);
    const res = await POST(req({ email: "pat@example.test" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("governance_enrolled_privilege_increase");
    expect(m.token).not.toHaveBeenCalled();
  });

  it("sends nothing when the audit record can't be confirmed or invites can't be read", async () => {
    const { POST } = await import("../invites/resend/route");
    m.required.mockRejectedValueOnce(new Error("down"));
    expect((await (await POST(req({ email: "pat@example.test" }))).json()).error).toBe("audit_unconfirmed");
    m.db.secureAuditRecord.findMany.mockRejectedValueOnce(new Error("down"));
    expect((await (await POST(req({ email: "pat@example.test" }))).json()).error).toBe("invites_unavailable");
    expect(m.send).not.toHaveBeenCalled();
  });
});
