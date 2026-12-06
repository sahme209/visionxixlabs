import { describe, expect, it } from "vitest";
import { checkSignOut, EVERYONE, sessionSignedOutByAdmin } from "../workspaceSignOut";
import { createWorkspaceSignOutService } from "../workspaceSignOutService";

const T = new Date("2026-12-06T10:00:00Z");
const before = T.getTime() / 1000 - 60;
const after = T.getTime() / 1000 + 60;

describe("sessionSignedOutByAdmin", () => {
  it("ends a session that began before the person's sign-out, not one that began after", () => {
    const rows = [{ userId: "u1", notBefore: T }];
    expect(sessionSignedOutByAdmin(before, "u1", rows)).toBe(true);
    expect(sessionSignedOutByAdmin(after, "u1", rows)).toBe(false);
    expect(sessionSignedOutByAdmin(before, "u2", rows)).toBe(false);
  });
  it("applies an everyone sign-out to all but the person who did it", () => {
    const rows = [{ userId: EVERYONE, notBefore: T, exemptUserId: "owner" }];
    expect(sessionSignedOutByAdmin(before, "u1", rows)).toBe(true);
    expect(sessionSignedOutByAdmin(before, "owner", rows)).toBe(false);
  });
  it("treats a session without a readable start time as started before", () => {
    const rows = [{ userId: "u1", notBefore: T }];
    for (const v of [undefined, null, "123", NaN, 0, -1]) expect(sessionSignedOutByAdmin(v, "u1", rows)).toBe(true);
    expect(sessionSignedOutByAdmin(undefined, "u1", [])).toBe(false);
  });
});

describe("checkSignOut", () => {
  const owner = { actorRole: "owner", actorUserId: "o" };
  const admin = { actorRole: "admin", actorUserId: "a" };
  it("lets owners and admins sign out members, not other roles", () => {
    expect(checkSignOut({ ...admin, target: { userId: "m", role: "member" } })).toEqual({ ok: true });
    expect(checkSignOut({ actorRole: "member", actorUserId: "x", target: { userId: "m", role: "member" } })).toEqual({ ok: false, error: "workspace_admin_required" });
    expect(checkSignOut({ actorRole: undefined, actorUserId: "x", target: { userId: "m", role: "member" } })).toEqual({ ok: false, error: "workspace_admin_required" });
  });
  it("keeps owners and everyone-sign-out to owners, and refuses yourself and unknown members", () => {
    expect(checkSignOut({ ...admin, target: { userId: "o2", role: "owner" } })).toEqual({ ok: false, error: "owner_required_for_owner" });
    expect(checkSignOut({ ...owner, target: { userId: "o2", role: "owner" } })).toEqual({ ok: true });
    expect(checkSignOut({ ...admin, target: "everyone" })).toEqual({ ok: false, error: "owner_required_for_everyone" });
    expect(checkSignOut({ ...owner, target: "everyone" })).toEqual({ ok: true });
    expect(checkSignOut({ ...owner, target: { userId: "o", role: "owner" } })).toEqual({ ok: false, error: "cannot_sign_out_yourself" });
    expect(checkSignOut({ ...owner, target: null })).toEqual({ ok: false, error: "member_not_found" });
  });
});

function fakeDb(opts: { auditFails?: boolean; members?: Record<string, string> } = {}) {
  const calls: Record<string, unknown[]> = { upsert: [], revoke: [], audit: [] };
  const signOuts: Array<{ organizationId: string; userId: string; notBefore: Date; exemptUserId: string | null }> = [];
  const members = opts.members ?? { o: "owner", a: "admin", m: "member" };
  return {
    calls, signOuts,
    db: {
      orgMembership: { findUnique: async ({ where }: any) => members[where.userId_organizationId.userId] ? { userId: where.userId_organizationId.userId, role: members[where.userId_organizationId.userId] } : null },
      user: { findUnique: async ({ where }: any) => ({ email: `${where.id}@example.com` }) },
      workspaceSignOut: {
        upsert: async (args: any) => { calls.upsert.push(args); signOuts.push({ organizationId: args.create.organizationId, userId: args.create.userId, notBefore: args.create.notBefore, exemptUserId: args.create.exemptUserId }); },
        findMany: async ({ where }: any) => signOuts.filter((r) => r.organizationId === where.organizationId && where.userId.in.includes(r.userId)),
      },
      desktopSessionRecord: { updateMany: async (args: any) => { calls.revoke.push(args); return { count: 2 }; } },
      auditEvent: { create: async (args: any) => { if (opts.auditFails) throw new Error("down"); calls.audit.push(args); return { id: "e1" }; } },
    },
  };
}

describe("workspace sign-out service", () => {
  it("signs a member out, ends their desktop sessions and audits it", async () => {
    const f = fakeDb();
    const svc = createWorkspaceSignOutService(f.db, { clock: () => T });
    const r = await svc.signOut("org", { userId: "a", role: "admin" }, { userId: "m" });
    expect(r).toEqual({ ok: true, desktopSessionsEnded: 2 });
    expect((f.calls.revoke[0] as any).where).toEqual({ organizationId: "org", revokedAt: null, userId: "m" });
    expect((f.calls.revoke[0] as any).data).toEqual({ revokedAt: T, revokeReason: "admin_signed_out" });
    expect(JSON.stringify(f.calls.audit[0])).toContain("workspace.member_signed_out");
    expect(await svc.isSignedOut("org", "m", before)).toBe(true);
    expect(await svc.isSignedOut("org", "m", after)).toBe(false);
    expect(await svc.isSignedOut("other-org", "m", before)).toBe(false);
  });
  it("signs everyone but the owner out", async () => {
    const f = fakeDb();
    const svc = createWorkspaceSignOutService(f.db, { clock: () => T });
    expect((await svc.signOut("org", { userId: "o", role: "owner" }, "everyone")).ok).toBe(true);
    expect((f.calls.revoke[0] as any).where).toEqual({ organizationId: "org", revokedAt: null, userId: { not: "o" } });
    expect(JSON.stringify(f.calls.audit[0])).toContain("workspace.everyone_signed_out");
    expect(await svc.isSignedOut("org", "m", before)).toBe(true);
    expect(await svc.isSignedOut("org", "o", before)).toBe(false);
  });
  it("changes nothing when refused", async () => {
    const f = fakeDb();
    const svc = createWorkspaceSignOutService(f.db, { clock: () => T });
    expect(await svc.signOut("org", { userId: "a", role: "admin" }, { userId: "o" })).toEqual({ ok: false, error: "owner_required_for_owner", status: 403 });
    expect(await svc.signOut("org", { userId: "a", role: "admin" }, "everyone")).toEqual({ ok: false, error: "owner_required_for_everyone", status: 403 });
    expect(await svc.signOut("org", { userId: "a", role: "admin" }, { userId: "gone" })).toEqual({ ok: false, error: "member_not_found", status: 404 });
    expect(f.calls.upsert).toHaveLength(0);
    expect(f.calls.revoke).toHaveLength(0);
  });
  it("reports an unconfirmed audit entry without undoing the sign-out", async () => {
    const f = fakeDb({ auditFails: true });
    const svc = createWorkspaceSignOutService(f.db, { clock: () => T });
    expect(await svc.signOut("org", { userId: "a", role: "admin" }, { userId: "m" })).toEqual({ ok: false, error: "audit_unconfirmed", status: 500 });
    expect(await svc.isSignedOut("org", "m", before)).toBe(true);
  });
  it("doesn't lock anyone out when the table can't be read", async () => {
    const svc = createWorkspaceSignOutService({ workspaceSignOut: { findMany: async () => { throw new Error("missing"); } } });
    expect(await svc.isSignedOut("org", "m", before)).toBe(false);
  });
});
