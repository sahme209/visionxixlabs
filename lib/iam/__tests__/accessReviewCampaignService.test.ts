/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
import { describe, expect, it, vi } from "vitest";
import { createAccessReviewCampaignService } from "../accessReviewCampaignService";
import { certificationDigest } from "../accessReviewCampaign";

const ORG = "org_1";
const now = new Date("2026-12-05T10:00:00Z");

function fakeDb(members: Array<{ userId: string; role: string }>) {
  const memberships = members.map((m) => ({ ...m, organizationId: ORG, acceptedAt: new Date("2026-01-01"), customRoleId: m.role === "operator" ? "cr1" : null }));
  const campaigns: any[] = [];
  const items: any[] = [];
  const grants: any[] = [{ organizationId: ORG, userId: "op", status: "active" }];
  const audits: any[] = [];
  const pick = (rows: any[], where: any) => rows.filter((r) => Object.entries(where).every(([k, v]: [string, any]) => (v && typeof v === "object" ? ("in" in v ? v.in.includes(r[k]) : "not" in v ? r[k] !== v.not : true) : r[k] === v)));
  const db: any = {
    orgMembership: {
      findUnique: async ({ where }: any) => memberships.find((m) => m.userId === where.userId_organizationId.userId) ?? null,
      findMany: async ({ where }: any) => pick(memberships, where),
      deleteMany: async ({ where }: any) => { const hit = pick(memberships, where); hit.forEach((h) => memberships.splice(memberships.indexOf(h), 1)); return { count: hit.length }; },
      updateMany: async ({ where, data }: any) => { const hit = pick(memberships, where); hit.forEach((h) => Object.assign(h, data)); return { count: hit.length }; },
    },
    accessReviewCampaign: {
      findFirst: async ({ where }: any) => pick(campaigns, where)[0] ?? null,
      findMany: async ({ where }: any) => pick(campaigns, where),
      create: async ({ data }: any) => { const c = { id: `c${campaigns.length + 1}`, status: "open", completedAt: null, completedByUserId: null, digest: null, signature: null, signingKeyId: null, ...data }; campaigns.push(c); return c; },
      updateMany: async ({ where, data }: any) => { const hit = pick(campaigns, where); hit.forEach((c) => Object.assign(c, data)); return { count: hit.length }; },
      update: async ({ where, data }: any) => Object.assign(campaigns.find((c) => c.id === where.id), data),
    },
    accessReviewItem: {
      createMany: async ({ data }: any) => { data.forEach((d: any) => items.push({ id: `i${items.length + 1}`, decision: "pending", newRole: null, decidedByUserId: null, decidedAt: null, note: null, appliedAt: null, applyResult: null, ...d })); return { count: data.length }; },
      findMany: async ({ where }: any) => pick(items, where),
      findFirst: async ({ where }: any) => pick(items, where)[0] ?? null,
      update: async ({ where, data }: any) => Object.assign(items.find((i) => i.id === where.id), data),
    },
    privilegedAccessGrant: { updateMany: async ({ where, data }: any) => { const hit = grants.filter((g) => g.userId === where.userId && where.status.in.includes(g.status)); hit.forEach((g) => Object.assign(g, data)); return { count: hit.length }; } },
    auditEvent: { create: async ({ data }: any) => { audits.push(data); return data; } },
  };
  db.$transaction = async (fn: any) => fn(db);
  return { db, memberships, items, grants, audits };
}

const snapshot = async (organizationId: string, at: Date, unusedDays: number) => {
  void organizationId; void unusedDays;
  const row = (userId: string, role: string, recommendation: "keep" | "revoke" | "investigate") => ({ userId, email: `${userId}@example.test`, name: null, role, customRoleId: null, grantedAt: "2026-01-01T00:00:00.000Z", lastActivityAt: null, grantedAgeDays: 300, lastUsedAgeDays: null, recommendation, reason: "r" });
  return { generatedAt: at.toISOString(), unusedRevokeDays: 90, totals: { keep: 2, revoke: 1, investigate: 0 }, truncated: false, members: [row("owner", "owner", "keep"), row("admin", "admin", "keep"), row("op", "operator", "revoke")] };
};

describe("access review campaign service", () => {
  function setup() {
    const f = fakeDb([{ userId: "owner", role: "owner" }, { userId: "admin", role: "admin" }, { userId: "op", role: "operator" }]);
    const sign = vi.fn(async () => ({ jws: "h.p.s", keyId: "k1" }));
    const dispatch = vi.fn(async () => undefined);
    const onRemoved = vi.fn(async () => undefined);
    const svc = createAccessReviewCampaignService(f.db, { snapshot, sign, dispatch, onRemoved, clock: () => now });
    return { ...f, svc, sign, dispatch, onRemoved };
  }

  it("snapshots members, enforces reviewer rules, applies decisions and signs the report", async () => {
    const s = setup();
    expect(await s.svc.create(ORG, "op", { name: "Q4 review" })).toMatchObject({ error: "workspace_admin_required" });
    const c: any = await s.svc.create(ORG, "admin", { name: "Q4 review" });
    expect(c).toMatchObject({ ok: true, value: { progress: { total: 3, pending: 3 } } });
    expect(await s.svc.create(ORG, "owner", { name: "Second review" })).toMatchObject({ error: "campaign_already_open" });
    const id = c.value.id;
    const [iOwner, iAdmin, iOp] = s.items;
    expect(await s.svc.decide(ORG, id, iAdmin.id, "admin", { decision: "keep" })).toMatchObject({ error: "self_review_refused" });
    expect(await s.svc.decide(ORG, id, iOwner.id, "admin", { decision: "keep" })).toMatchObject({ error: "owner_decision_requires_owner" });
    expect(await s.svc.complete(ORG, id, "admin")).toMatchObject({ error: "decisions_pending" });
    await s.svc.decide(ORG, id, iOwner.id, "owner", { decision: "keep" }).then((r) => expect(r).toMatchObject({ error: "self_review_refused" }));
    expect(await s.svc.decide(ORG, id, iAdmin.id, "owner", { decision: "change", newRole: "operator", note: "No longer runs the platform" })).toMatchObject({ ok: true });
    expect(await s.svc.decide(ORG, id, iOp.id, "admin", { decision: "revoke", note: "Left the company" })).toMatchObject({ ok: true });
    // The owner can't review themselves; another owner would. Simulate a second owner deciding.
    s.memberships.push({ userId: "owner2", role: "owner", organizationId: ORG, acceptedAt: new Date(), customRoleId: null });
    expect(await s.svc.decide(ORG, id, iOwner.id, "owner2", { decision: "keep" })).toMatchObject({ ok: true });
    const done: any = await s.svc.complete(ORG, id, "owner");
    expect(done).toMatchObject({ ok: true, value: { signature: { jws: "h.p.s" } } });
    expect(s.memberships.find((m) => m.userId === "op")).toBeUndefined();
    expect(s.memberships.find((m) => m.userId === "admin")?.role).toBe("operator");
    expect(s.grants[0]).toMatchObject({ status: "revoked", endReason: "access review" });
    expect(s.onRemoved).toHaveBeenCalledWith(ORG, ["op"], "owner");
    expect(s.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "access.review_completed", data: expect.objectContaining({ revoked: 1, changed: 1, kept: 1, signed: true }) }));
    expect(done.value.digest).toBe(certificationDigest(done.value.report));
    const report: any = await s.svc.report(ORG, id);
    expect(report).toMatchObject({ ok: true, value: { digest: done.value.digest, matches: true } });
    expect(await s.svc.complete(ORG, id, "owner")).toMatchObject({ error: "campaign_not_open" });
    expect(s.audits.map((a) => a.kind)).toContain("access_review.completed");
  });

  it("refuses to complete a review that would leave no owner", async () => {
    const s = setup();
    const c: any = await s.svc.create(ORG, "admin", { name: "Q4 review" });
    s.memberships.push({ userId: "owner2", role: "owner", organizationId: ORG, acceptedAt: new Date(), customRoleId: null });
    const [iOwner, iAdmin, iOp] = s.items;
    await s.svc.decide(ORG, c.value.id, iOwner.id, "owner2", { decision: "revoke", note: "test removal" });
    await s.svc.decide(ORG, c.value.id, iAdmin.id, "owner2", { decision: "keep" });
    await s.svc.decide(ORG, c.value.id, iOp.id, "admin", { decision: "keep" });
    s.memberships.splice(s.memberships.findIndex((m) => m.userId === "owner2"), 1);
    expect(await s.svc.complete(ORG, c.value.id, "admin")).toMatchObject({ error: "would_remove_last_owner" });
    expect(s.memberships.find((m) => m.userId === "owner")).toBeDefined();
  });
});
