/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
import { describe, expect, it, vi } from "vitest";
import { createAccessReviewScheduleService } from "../accessReviewScheduleService";
import { createAccessReviewCampaignService } from "../accessReviewCampaignService";
import { SCHEDULER_ACTOR } from "../accessReviewSchedule";

const ORG = "org_1";

function fakeDb(roles: Record<string, string> = { owner: "owner", admin: "admin", op: "operator" }) {
  const schedules: any[] = [];
  const campaigns: any[] = [];
  const items: any[] = [];
  const audits: any[] = [];
  const match = (r: any, where: any) => Object.entries(where).every(([k, v]: [string, any]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("lte" in v) return r[k] && r[k].getTime() <= v.lte.getTime();
      if ("lt" in v) return r[k] && r[k].getTime() < v.lt.getTime();
      if ("in" in v) return v.in.includes(r[k]);
      return true;
    }
    if (v instanceof Date) return r[k] instanceof Date && r[k].getTime() === v.getTime();
    return r[k] === v;
  });
  const db: any = {
    orgMembership: { findUnique: async ({ where }: any) => (roles[where.userId_organizationId.userId] ? { role: roles[where.userId_organizationId.userId], acceptedAt: new Date("2026-01-01") } : null) },
    accessReviewSchedule: {
      findUnique: async ({ where }: any) => schedules.find((s) => s.organizationId === where.organizationId) ?? null,
      findMany: async ({ where }: any) => schedules.filter((s) => match(s, where)).map((x) => ({ ...x })),
      upsert: async ({ where, create, update }: any) => {
        const s = schedules.find((x) => x.organizationId === where.organizationId);
        if (s) return Object.assign(s, update, { updatedAt: new Date() });
        const n = { id: `s${schedules.length + 1}`, lastRunAt: null, lastStatus: null, lastCampaignId: null, updatedAt: new Date(), ...create }; schedules.push(n); return n;
      },
      updateMany: async ({ where, data }: any) => { const hit = schedules.filter((s) => match(s, where)); hit.forEach((s) => Object.assign(s, data)); return { count: hit.length }; },
      update: async ({ where, data }: any) => Object.assign(schedules.find((s) => s.id === where.id), data),
    },
    accessReviewCampaign: {
      findFirst: async ({ where }: any) => campaigns.find((c) => match(c, where)) ?? null,
      findMany: async ({ where }: any) => campaigns.filter((c) => match(c, where)).map((x) => ({ ...x })),
      create: async ({ data }: any) => { const c = { id: `c${campaigns.length + 1}`, status: "open", remindedAt: null, ...data }; campaigns.push(c); return c; },
      updateMany: async ({ where, data }: any) => { const hit = campaigns.filter((c) => match(c, where)); hit.forEach((c) => Object.assign(c, data)); return { count: hit.length }; },
    },
    accessReviewItem: {
      createMany: async ({ data }: any) => { data.forEach((d: any) => items.push({ decision: "pending", ...d })); return { count: data.length }; },
      findMany: async ({ where }: any) => items.filter((i) => i.campaignId === where.campaignId),
    },
    auditEvent: { create: async ({ data }: any) => { audits.push(data); return data; } },
  };
  db.$transaction = async (fn: any) => fn(db);
  return { db, schedules, campaigns, items, audits };
}

const snapshot = async (_o: string, at: Date) => ({
  generatedAt: at.toISOString(), unusedRevokeDays: 90, totals: { keep: 1, revoke: 1, investigate: 0 }, truncated: false,
  members: [
    { userId: "owner", email: "owner@example.test", name: null, role: "owner", customRoleId: null, grantedAt: "2026-01-01T00:00:00.000Z", lastActivityAt: null, grantedAgeDays: 1, lastUsedAgeDays: null, recommendation: "keep" as const, reason: "r" },
    { userId: "op", email: "op@example.test", name: null, role: "operator", customRoleId: null, grantedAt: "2026-01-01T00:00:00.000Z", lastActivityAt: null, grantedAgeDays: 1, lastUsedAgeDays: null, recommendation: "revoke" as const, reason: "r" },
  ],
});

function setup(start = "2026-12-05T10:00:00Z") {
  const f = fakeDb();
  let now = new Date(start);
  const clock = () => now;
  const campaignDispatch = vi.fn(async () => undefined);
  const reviews = createAccessReviewCampaignService(f.db, { snapshot, sign: null, dispatch: campaignDispatch, clock });
  const dispatch = vi.fn(async () => undefined);
  const remind = vi.fn(async () => undefined);
  const openScheduled = vi.fn((o: string, i: any) => reviews.openScheduled(o, i));
  const svc = createAccessReviewScheduleService(f.db, { openScheduled, dispatch, remind, clock });
  return { ...f, svc, reviews, dispatch, remind, campaignDispatch, openScheduled, setNow: (iso: string) => { now = new Date(iso); } };
}

describe("recurring access review schedule", () => {
  it("only owners and admins set it; it plans the next review at the start of the next period", async () => {
    const s = setup();
    expect(await s.svc.set(ORG, "op", { cadence: "quarterly" })).toMatchObject({ ok: false, error: "workspace_admin_required", status: 403 });
    expect(await s.svc.set(ORG, "admin", { cadence: "weekly" })).toMatchObject({ ok: false, error: "invalid_cadence", status: 400 });
    const r = await s.svc.set(ORG, "admin", { cadence: "quarterly", dueDays: 21 });
    expect(r).toMatchObject({ ok: true, value: { enabled: true, cadence: "quarterly", dueDays: 21, nextRunAt: "2027-01-01T14:00:00.000Z" } });
    expect(s.audits.at(-1)).toMatchObject({ kind: "access_review.schedule_updated", actorUserId: "admin" });
  });

  it("keeps the planned date when only due days change, and recomputes on a cadence change; off clears it", async () => {
    const s = setup();
    await s.svc.set(ORG, "owner", { cadence: "quarterly" });
    s.setNow("2026-12-20T10:00:00Z");
    expect((await s.svc.set(ORG, "owner", { cadence: "quarterly", dueDays: 10 }) as any).value.nextRunAt).toBe("2027-01-01T14:00:00.000Z");
    expect((await s.svc.set(ORG, "owner", { cadence: "annual" }) as any).value.nextRunAt).toBe("2027-01-01T14:00:00.000Z");
    expect((await s.svc.set(ORG, "owner", { cadence: "annual", enabled: false }) as any).value).toMatchObject({ enabled: false, nextRunAt: null });
  });

  it("opens the review when due, as the scheduler, with a due date, and moves to the next period", async () => {
    const s = setup();
    await s.svc.set(ORG, "owner", { cadence: "quarterly", dueDays: 14 });
    expect(await s.svc.runDue()).toEqual({ opened: 0, skipped: 0, failed: 0, reminded: 0 });
    s.setNow("2027-01-01T14:05:00Z");
    expect(await s.svc.runDue()).toEqual({ opened: 1, skipped: 0, failed: 0, reminded: 0 });
    expect(s.campaigns[0]).toMatchObject({ name: "2027 Q1 access review", createdByUserId: SCHEDULER_ACTOR, scheduleId: "s1", unusedDays: 90 });
    expect(s.campaigns[0].dueAt.toISOString()).toBe("2027-01-15T14:05:00.000Z");
    expect(s.items).toHaveLength(2);
    expect(s.schedules[0]).toMatchObject({ lastStatus: "opened", lastCampaignId: "c1" });
    expect(s.schedules[0].nextRunAt.toISOString()).toBe("2027-04-01T14:00:00.000Z");
    expect(s.campaignDispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "access.review_started", data: expect.objectContaining({ scheduled: true, members: 2 }) }));
    // A second run in the same hour does nothing.
    expect(await s.svc.runDue()).toEqual({ opened: 0, skipped: 0, failed: 0, reminded: 0 });
    expect(s.campaigns).toHaveLength(1);
  });

  it("two overlapping runs open the period once", async () => {
    const s = setup();
    await s.svc.set(ORG, "owner", { cadence: "monthly" });
    s.setNow("2027-01-01T14:00:00Z");
    const [a, b] = await Promise.all([s.svc.runDue(), s.svc.runDue()]);
    expect(a.opened + b.opened).toBe(1);
    expect(s.campaigns).toHaveLength(1);
  });

  it("doesn't stack a review on top of one that's still open, and records the skip", async () => {
    const s = setup();
    await s.svc.set(ORG, "owner", { cadence: "monthly", dueDays: 10 });
    await s.reviews.create(ORG, "owner", { name: "Manual review" });
    s.setNow("2027-01-01T14:00:00Z");
    expect(await s.svc.runDue()).toMatchObject({ opened: 0, skipped: 1 });
    expect(s.campaigns).toHaveLength(1);
    expect(s.schedules[0].lastStatus).toBe("skipped_open_review");
    expect(s.audits.some((a) => a.kind === "access_review.schedule_skipped" && a.actorUserId === SCHEDULER_ACTOR)).toBe(true);
    expect(s.schedules[0].nextRunAt.toISOString()).toBe("2027-02-01T14:00:00.000Z");
  });

  it("retries a failed opening hourly for a day, then waits for the next period", async () => {
    const s = setup();
    await s.svc.set(ORG, "owner", { cadence: "quarterly" });
    s.openScheduled.mockRejectedValueOnce(new Error("db down"));
    s.setNow("2027-01-01T14:00:00Z");
    expect(await s.svc.runDue()).toMatchObject({ failed: 1 });
    expect(s.schedules[0].nextRunAt.toISOString()).toBe("2027-01-01T15:00:00.000Z");
    s.setNow("2027-01-01T15:00:00Z");
    expect(await s.svc.runDue()).toMatchObject({ opened: 1 });
    expect(s.schedules[0].nextRunAt.toISOString()).toBe("2027-04-01T14:00:00.000Z");

    const t = setup();
    await t.svc.set(ORG, "owner", { cadence: "quarterly" });
    t.openScheduled.mockRejectedValue(new Error("still down"));
    t.setNow("2027-01-02T15:00:00Z");
    expect(await t.svc.runDue()).toMatchObject({ failed: 1 });
    expect(t.schedules[0].nextRunAt.toISOString()).toBe("2027-04-01T14:00:00.000Z");
  });

  it("reminds once about an overdue review: audit, webhook and email", async () => {
    const s = setup();
    await s.reviews.create(ORG, "owner", { name: "Q4 review", dueAt: "2026-12-10T00:00:00.000Z" });
    expect(await s.svc.runDue()).toMatchObject({ reminded: 0 });
    s.setNow("2026-12-10T01:00:00Z");
    expect(await s.svc.runDue()).toMatchObject({ reminded: 1 });
    expect(s.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "access.review_overdue", data: expect.objectContaining({ campaignId: "c1", pending: 2, total: 2 }) }));
    expect(s.remind).toHaveBeenCalledWith(expect.objectContaining({ campaignId: "c1", pending: 2, total: 2 }));
    expect(s.audits.some((a) => a.kind === "access_review.overdue")).toBe(true);
    s.setNow("2026-12-11T01:00:00Z");
    expect(await s.svc.runDue()).toMatchObject({ reminded: 0 });
    expect(s.remind).toHaveBeenCalledOnce();
  });

  it("a webhook or email outage never stops the run", async () => {
    const s = setup();
    s.dispatch.mockRejectedValue(new Error("hook down"));
    s.remind.mockRejectedValue(new Error("mail down"));
    await s.reviews.create(ORG, "owner", { name: "Q4 review", dueAt: "2026-12-10T00:00:00.000Z" });
    s.setNow("2026-12-10T01:00:00Z");
    expect(await s.svc.runDue()).toMatchObject({ reminded: 1 });
  });
});
