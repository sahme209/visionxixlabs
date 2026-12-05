/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
import { describe, expect, it, vi } from "vitest";
import { createPrivilegedAccessService, readElevatedRole } from "../privilegedAccessService";

const ORG = "org_1";
function fakeDb(roles: Record<string, string>) {
  const grants: any[] = [];
  let policy: any = null;
  const audits: any[] = [];
  const matches = (g: any, where: any) => Object.entries(where).every(([k, v]: [string, any]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(g[k]);
      if ("gt" in v) return g[k] && g[k] > v.gt;
      return false;
    }
    return v === null ? g[k] === null || g[k] === undefined : g[k] === v;
  });
  const db = {
    orgMembership: { findUnique: async ({ where }: any) => (roles[where.userId_organizationId.userId] ? { role: roles[where.userId_organizationId.userId], acceptedAt: new Date() } : null) },
    privilegedAccessPolicy: { findUnique: async () => policy, upsert: async ({ create }: any) => { policy = { ...create }; return policy; } },
    privilegedAccessGrant: {
      findMany: async ({ where }: any) => grants.filter((g) => matches(g, where)),
      findFirst: async ({ where }: any) => grants.find((g) => matches(g, where)) ?? null,
      create: async ({ data }: any) => { const g = { id: `g${grants.length + 1}`, ticket: null, decidedByUserId: null, decidedAt: null, decisionNote: null, activatedAt: null, expiresAt: null, endedAt: null, endReason: null, reviewedByUserId: null, reviewedAt: null, reviewNote: null, ...data }; grants.push(g); return g; },
      updateMany: async ({ where, data }: any) => { const hit = grants.filter((g) => matches(g, where)); hit.forEach((g) => Object.assign(g, data)); return { count: hit.length }; },
    },
    user: { findMany: async () => [] },
    auditEvent: { create: async ({ data }: any) => { audits.push(data); return data; } },
  };
  return { db, grants, audits };
}

describe("privileged access service", () => {
  const t0 = new Date("2026-12-05T10:00:00Z");
  function setup() {
    const f = fakeDb({ owner: "owner", admin: "admin", op: "operator", ro: "read_only" });
    let now = t0;
    const dispatch = vi.fn(async () => undefined);
    const svc = createPrivilegedAccessService(f.db, dispatch, () => now);
    return { ...f, svc, dispatch, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
  }

  it("runs request → approve → active → expiry without touching the membership", async () => {
    const s = setup();
    expect(await s.svc.request(ORG, "ro", { role: "operator", minutes: 60, reason: "Deploy hotfix for checkout" })).toMatchObject({ ok: false, error: "privileged_access_disabled" });
    expect(await s.svc.setPolicy(ORG, "op", { enabled: true })).toMatchObject({ ok: false, error: "workspace_admin_required" });
    expect(await s.svc.setPolicy(ORG, "admin", { enabled: true, maxMinutes: 120 })).toMatchObject({ ok: true });
    const r = await s.svc.request(ORG, "ro", { role: "operator", minutes: 60, reason: "Deploy hotfix for checkout" });
    expect(r).toMatchObject({ ok: true, value: { status: "pending" } });
    expect(await s.svc.request(ORG, "ro", { role: "operator", minutes: 60, reason: "Deploy hotfix for checkout" })).toMatchObject({ error: "request_already_open" });
    const id = (r as any).value.id;
    expect(await s.svc.decide(ORG, id, "ro", { approve: true })).toMatchObject({ error: "self_approval_refused" });
    expect(await s.svc.decide(ORG, id, "op", { approve: true })).toMatchObject({ error: "approver_not_admin" });
    expect(await s.svc.decide(ORG, id, "admin", { approve: true })).toMatchObject({ ok: true, value: { status: "active", minutesLeft: 60 } });
    expect(await s.svc.decide(ORG, id, "owner", { approve: false })).toMatchObject({ error: "not_pending" });
    expect(await readElevatedRole(s.db, ORG, "ro", "read_only", new Date(t0.getTime() + 30 * 60_000))).toBe("operator");
    expect(await readElevatedRole(s.db, ORG, "ro", "read_only", new Date(t0.getTime() + 61 * 60_000))).toBe("read_only");
    s.advance(61 * 60_000);
    expect((await s.svc.list(ORG))[0].status).toBe("expired");
    expect(s.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "access.elevation_requested" }));
    expect(s.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "access.elevation_activated" }));
    expect(s.audits.map((a) => a.kind)).toEqual(["privileged_access.policy_updated", "privileged_access.requested", "privileged_access.approved"]);
  });

  it("only an owner approves admin, and approvals can't exceed the policy", async () => {
    const s = setup();
    await s.svc.setPolicy(ORG, "owner", { enabled: true, maxMinutes: 60, allowedRoles: ["admin", "operator"] });
    const r: any = await s.svc.request(ORG, "op", { role: "admin", minutes: 60, reason: "Rotate the org webhook secret" });
    expect(await s.svc.decide(ORG, r.value.id, "admin", { approve: true })).toMatchObject({ error: "approver_not_admin" });
    expect(await s.svc.decide(ORG, r.value.id, "owner", { approve: true, minutes: 90 })).toMatchObject({ error: "invalid_duration" });
    expect(await s.svc.decide(ORG, r.value.id, "owner", { approve: true, minutes: 30 })).toMatchObject({ ok: true, value: { minutes: 30 } });
  });

  it("break-glass starts at once, can't be reviewed by its user, and leaves the review queue once reviewed", async () => {
    const s = setup();
    await s.svc.setPolicy(ORG, "owner", { enabled: true, breakGlass: true });
    const r: any = await s.svc.request(ORG, "ro", { role: "security_reviewer", minutes: 30, reason: "Incident: inspect audit", breakGlass: true });
    expect(r).toMatchObject({ ok: true, value: { status: "active", breakGlass: true, needsReview: true } });
    expect(s.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "access.break_glass" }));
    expect(await s.svc.review(ORG, r.value.id, "op", "looked fine")).toMatchObject({ error: "workspace_admin_required" });
    expect(await s.svc.review(ORG, r.value.id, "ro", "looked fine")).toMatchObject({ error: "workspace_admin_required" });
    expect(await s.svc.review(ORG, r.value.id, "admin", "ok")).toMatchObject({ error: "reason_required" });
    expect(await s.svc.review(ORG, r.value.id, "admin", "Checked audit: only read the incident log")).toMatchObject({ ok: true });
    expect(await s.svc.review(ORG, r.value.id, "owner", "again please")).toMatchObject({ error: "not_reviewable" });
    expect((await s.svc.list(ORG))[0].needsReview).toBe(false);
  });

  it("lets the person end their access early and an admin revoke someone else's", async () => {
    const s = setup();
    await s.svc.setPolicy(ORG, "owner", { enabled: true });
    const a: any = await s.svc.request(ORG, "ro", { role: "operator", minutes: 60, reason: "Deploy hotfix for checkout" });
    await s.svc.decide(ORG, a.value.id, "admin", { approve: true });
    expect(await s.svc.revoke(ORG, a.value.id, "op")).toMatchObject({ error: "workspace_admin_required" });
    expect(await s.svc.revoke(ORG, a.value.id, "ro")).toMatchObject({ ok: true });
    expect(await s.svc.revoke(ORG, a.value.id, "admin")).toMatchObject({ error: "not_active" });
    expect(await readElevatedRole(s.db, ORG, "ro", "read_only", t0)).toBe("read_only");
  });

  it("falls back to the membership role when the grant lookup fails", async () => {
    const broken = { privilegedAccessGrant: { findFirst: async () => { throw new Error("relation does not exist"); } } };
    expect(await readElevatedRole(broken, ORG, "u", "operator")).toBe("operator");
  });
});
