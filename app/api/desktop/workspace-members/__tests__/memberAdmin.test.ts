import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  resolve: vi.fn(), audit: vi.fn(), required: vi.fn(), event: vi.fn(), revoke: vi.fn(),
  db: {
    orgMembership: { findUnique: vi.fn(), deleteMany: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    workspaceCustomRole: { findFirst: vi.fn(), findMany: vi.fn() },
    secureAuditRecord: { findMany: vi.fn() },
    auditEvent: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/db", () => ({ prisma: m.db }));
vi.mock("@/lib/audit/requiredAudit", () => ({ recordRequiredAudit: m.required }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.event }));
vi.mock("@/lib/security/revokeMemberApiKeys", () => ({ revokeApiKeysMadeBy: m.revoke }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: vi.fn().mockResolvedValue(true) }));

const req = (path: string, body: unknown) => new NextRequest(`https://app.test/api/desktop/workspace-members${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const admin = { userId: "me", organizationId: "org-1", role: "admin", capabilities: ["members:manage"] };

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue(admin);
  m.db.orgMembership.findUnique.mockResolvedValue({ id: "mem-1", role: "operator", acceptedAt: new Date(0) });
  m.db.orgMembership.deleteMany.mockResolvedValue({ count: 1 });
  m.db.user.findUnique.mockResolvedValue({ email: "Op@Example.test" });
  m.revoke.mockResolvedValue(2);
});

describe("POST /api/desktop/workspace-members/remove", () => {
  it("requires members:manage", async () => {
    const { POST } = await import("../remove/route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await POST(req("/remove", { userId: "op" }))).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "members:manage", allowApiKey: false }));
    expect(m.db.orgMembership.deleteMany).not.toHaveBeenCalled();
  });
  it("refuses yourself and owners", async () => {
    const { POST } = await import("../remove/route");
    expect(await (await POST(req("/remove", { userId: "me" }))).json()).toMatchObject({ error: "cannot_remove_self" });
    m.db.orgMembership.findUnique.mockResolvedValueOnce({ id: "mem-o", role: "owner", acceptedAt: new Date(0) });
    expect(await (await POST(req("/remove", { userId: "own" }))).json()).toMatchObject({ error: "owner_cannot_be_removed" });
    expect(m.db.orgMembership.deleteMany).not.toHaveBeenCalled();
  });
  it("removes with a guarded delete, audits, revokes keys and voids invites", async () => {
    const { POST } = await import("../remove/route");
    const res = await POST(req("/remove", { userId: "op" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, data: { userId: "op", removed: true, auditRecorded: true, keysRevoked: 2 } });
    expect(m.db.orgMembership.deleteMany).toHaveBeenCalledWith({ where: expect.objectContaining({ id: "mem-1", organizationId: "org-1", userId: "op", role: "operator", NOT: [{ userId: "me" }, { role: "owner" }] }) });
    expect(m.required).toHaveBeenCalledWith(expect.objectContaining({ action: "members.remove", entityRef: "membership:mem-1" }));
    expect(m.event).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "member.removed", subjectId: "op@example.test" }));
  });
  it("refuses when the member changed in between", async () => {
    const { POST } = await import("../remove/route");
    m.db.orgMembership.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await (await POST(req("/remove", { userId: "op" }))).json()).toMatchObject({ error: "member_changed" });
    expect(m.required).not.toHaveBeenCalled();
  });
});

describe("POST /api/desktop/workspace-members/invites/cancel", () => {
  it("records invite.revoked for the email", async () => {
    const { POST } = await import("../invites/cancel/route");
    expect((await POST(req("/invites/cancel", { email: "x" }))).status).toBe(400);
    const res = await POST(req("/invites/cancel", { email: " New@Example.test " }));
    expect(await res.json()).toMatchObject({ ok: true, data: { email: "new@example.test" } });
    expect(m.event).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: "org-1", kind: "invite.revoked", subjectId: "new@example.test", actorUserId: "me" }));
  });
  it("does not claim cancellation when it can't be recorded", async () => {
    const { POST } = await import("../invites/cancel/route");
    m.event.mockRejectedValueOnce(new Error("down"));
    expect(await (await POST(req("/invites/cancel", { email: "a@b.test" }))).json()).toMatchObject({ ok: false, error: "audit_unconfirmed" });
  });
});

describe("POST /api/desktop/workspace-members/custom-role", () => {
  it("assigns a workspace custom role to an operator and clears it with null", async () => {
    const { POST } = await import("../custom-role/route");
    m.db.workspaceCustomRole.findFirst.mockResolvedValue({ id: "cr1" });
    expect(await (await POST(req("/custom-role", { userId: "op", customRoleId: "cr1" }))).json()).toMatchObject({ ok: true, data: { customRoleId: "cr1" } });
    expect(m.db.workspaceCustomRole.findFirst).toHaveBeenCalledWith({ where: { id: "cr1", organizationId: "org-1" }, select: { id: true } });
    expect(m.db.orgMembership.update).toHaveBeenCalledWith({ where: { userId_organizationId: { userId: "op", organizationId: "org-1" } }, data: { customRoleId: "cr1" } });
    expect(await (await POST(req("/custom-role", { userId: "op", customRoleId: null }))).json()).toMatchObject({ ok: true, data: { customRoleId: null } });
  });
  it("never narrows an owner or admin and refuses another workspace's role", async () => {
    const { POST } = await import("../custom-role/route");
    m.db.orgMembership.findUnique.mockResolvedValueOnce({ role: "admin", acceptedAt: new Date(0) });
    expect(await (await POST(req("/custom-role", { userId: "adm", customRoleId: "cr1" }))).json()).toMatchObject({ error: "role_not_assignable_to_owner_or_admin" });
    m.db.workspaceCustomRole.findFirst.mockResolvedValueOnce(null);
    expect(await (await POST(req("/custom-role", { userId: "op", customRoleId: "other" }))).json()).toMatchObject({ error: "role_not_found" });
    expect(m.db.orgMembership.update).not.toHaveBeenCalled();
  });
});

describe("GET /api/desktop/workspace-members", () => {
  it("includes custom roles and, for managers, pending invites", async () => {
    const { GET } = await import("../route");
    m.db.orgMembership.findMany.mockResolvedValue([{ userId: "op", role: "operator", acceptedAt: new Date(0), updatedAt: new Date(0), customRoleId: "cr1" }]);
    m.db.user.findMany.mockResolvedValue([{ id: "op", email: "op@example.test", name: "Op" }]);
    m.db.workspaceCustomRole.findMany.mockResolvedValue([{ id: "cr1", name: "Narrow", description: "" }]);
    m.db.secureAuditRecord.findMany.mockResolvedValue([{ occurredAt: new Date(Date.now() - 86_400_000), detail: { email: "new@example.test", role: "operator" } }]);
    m.db.auditEvent.findMany.mockResolvedValue([]);
    const body = await (await GET(new NextRequest("https://app.test/api/desktop/workspace-members"))).json();
    expect(body.data.members[0]).toMatchObject({ userId: "op", customRoleId: "cr1" });
    expect(body.data.customRoles).toEqual([{ id: "cr1", name: "Narrow", description: "" }]);
    expect(body.data.pendingInvites).toEqual([expect.objectContaining({ email: "new@example.test", role: "operator" })]);
    m.resolve.mockResolvedValueOnce({ ...admin, capabilities: ["workspace:read"] });
    const reader = await (await GET(new NextRequest("https://app.test/api/desktop/workspace-members"))).json();
    expect(reader.data.pendingInvites).toEqual([]);
  });
});
