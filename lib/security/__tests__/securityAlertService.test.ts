/* eslint-disable @typescript-eslint/no-explicit-any -- a minimal in-memory Prisma double */
import { describe, expect, it, vi } from "vitest";
import { createSecurityAlertService } from "../securityAlertService";

function setup(now = new Date("2027-01-04T10:00:00Z")) {
  let clock = now;
  const events: any[] = [];
  const records: any[] = [];
  const alerts: any[] = [];
  let setting: any = null;
  let n = 0;
  const matches = (row: any, where: any) => Object.entries(where).every(([k, v]: [string, any]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(row[k]);
      if ("gte" in v) return row[k] >= v.gte;
    }
    if (v instanceof Date) return row[k] instanceof Date && row[k].getTime() === v.getTime();
    return row[k] === v;
  });
  const db: any = {
    auditEvent: {
      findMany: async ({ where }: any) => events.filter((e) => matches(e, where)),
      create: async ({ data }: any) => { events.push({ id: `ae${++n}`, createdAt: clock, outcome: "ok", ...data }); },
    },
    secureAuditRecord: { findMany: async ({ where }: any) => records.filter((r) => matches(r, where)) },
    securityAlert: {
      createMany: async ({ data }: any) => { let c = 0; for (const d of data) if (!alerts.some((a) => a.sourceKey === d.sourceKey)) { alerts.push({ id: `sa${++n}`, notifiedAt: null, createdAt: clock, ...d }); c++; } return { count: c }; },
      findMany: async ({ where }: any) => alerts.filter((a) => matches(a, where)).map((a) => ({ ...a })),
      updateMany: async ({ where, data }: any) => { let c = 0; for (const a of alerts) if (matches(a, where)) { Object.assign(a, data); c++; } return { count: c }; },
    },
    securityAlertSetting: {
      findUnique: async () => setting && { ...setting },
      upsert: async ({ create, update }: any) => { setting = { ...(setting ?? create), ...update }; return setting; },
    },
  };
  const notify = vi.fn(async () => undefined);
  const dispatch = vi.fn(async () => undefined);
  const svc = createSecurityAlertService(db, { notify, dispatch, clock: () => clock });
  const addEvent = (kind: string, summary: string, at = clock, extra: any = {}) => events.push({ id: `ae${++n}`, organizationId: "org", kind, summary, actorUserId: "u1", createdAt: at, outcome: "ok", detailJson: null, ...extra });
  return { svc, events, records, alerts, notify, dispatch, addEvent, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}

describe("security alert service", () => {
  it("records each sensitive change once and sends one digest per workspace", async () => {
    const s = setup();
    s.addEvent("workspace.member_role_changed", "Changed workspace role from member to owner");
    s.addEvent("identity.sso_enforcement_removed", "Company sign-in is no longer required");
    s.addEvent("release.transition", "ordinary");
    s.addEvent("member.removed", "Member removed", undefined, { organizationId: "other" });
    s.records.push({ id: "r1", organizationId: "org", action: "workforce.api_key_created", entityRef: "api_key:k1", outcome: "success", actorUserId: null, createdAt: new Date("2027-01-04T09:59:00Z"), occurredAt: new Date("2027-01-04T09:59:00Z"), detail: { name: "CI", scopes: ["deploy:write"], createdBy: "ops@acme.test" } });

    const r = await s.svc.run();
    expect(r).toEqual({ found: 4, recorded: 4, workspacesNotified: 2, alertsSent: 4 });
    expect(s.notify).toHaveBeenCalledTimes(2);
    const orgDigest = (s.notify.mock.calls as any[]).find((c) => c[0].organizationId === "org")[0];
    expect(orgDigest.alerts.map((a: any) => a.kind).sort()).toEqual(["api_key_created", "made_owner", "sso_not_required"]);
    expect(orgDigest.alerts.find((a: any) => a.kind === "api_key_created").summary).toBe('Made API key "CI" for ops@acme.test with deploy:write');
    expect(s.dispatch).toHaveBeenCalledTimes(4);
    expect(s.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "security.alert_raised", data: expect.objectContaining({ kind: "made_owner", severity: "high" }) }));

    s.advance(5 * 60_000);
    expect(await s.svc.run()).toEqual({ found: 4, recorded: 0, workspacesNotified: 0, alertsSent: 0 });
    expect(s.notify).toHaveBeenCalledTimes(2);
  });

  it("looks back 30 minutes so a missed run still alerts, but not further", async () => {
    const s = setup();
    s.addEvent("audit_stream.disabled", "Switched off", new Date("2027-01-04T09:40:00Z"));
    s.addEvent("audit_stream.removed", "Removed", new Date("2027-01-04T09:20:00Z"));
    expect(await s.svc.run()).toMatchObject({ recorded: 1, alertsSent: 1 });
  });

  it("keeps the webhook and the list when an owner switches emails off, and emails that it was switched off", async () => {
    const s = setup();
    expect(await s.svc.setEmailEnabled("org", "u2", false, false)).toMatchObject({ ok: false, status: 403 });
    expect(await s.svc.setEmailEnabled("org", "u1", true, "no")).toMatchObject({ ok: false, status: 400 });
    expect(await s.svc.setEmailEnabled("org", "u1", true, false)).toEqual({ ok: true, emailEnabled: false });
    expect(s.events.at(-1)).toMatchObject({ kind: "security.alert_settings_updated", actorUserId: "u1", detailJson: { emailEnabled: false, before: true } });
    expect(await s.svc.emailEnabled("org")).toBe(false);

    await s.svc.run();
    expect(s.notify).toHaveBeenCalledTimes(1);
    expect((s.notify.mock.calls as any[])[0][0].alerts[0]).toMatchObject({ kind: "alert_emails_off", severity: "high" });

    s.advance(5 * 60_000);
    s.addEvent("privileged_access.break_glass", "Break-glass owner access for 30 minutes");
    await s.svc.run();
    expect(s.notify).toHaveBeenCalledTimes(1);
    expect(s.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: "break_glass" }) }));
    expect((await s.svc.list("org")).map((a) => a.kind).sort()).toEqual(["alert_emails_off", "break_glass"]);
  });

  it("doesn't audit a save that changes nothing", async () => {
    const s = setup();
    await s.svc.setEmailEnabled("org", "u1", true, true);
    expect(s.events).toHaveLength(0);
  });

  it("never emails alerts that waited more than a day to send", async () => {
    const s = setup();
    s.alerts.push({ id: "old", organizationId: "org", sourceKey: "audit_event:x", kind: "member_removed", severity: "medium", title: "t", summary: "s", actorUserId: null, occurredAt: new Date("2027-01-02T10:00:00Z"), notifiedAt: null, createdAt: new Date("2027-01-02T10:00:00Z") });
    expect(await s.svc.run()).toMatchObject({ alertsSent: 0 });
    expect(s.notify).not.toHaveBeenCalled();
  });

  it("one workspace failing to send doesn't stop the others", async () => {
    const s = setup();
    s.addEvent("member.removed", "Member removed");
    s.addEvent("member.removed", "Member removed", undefined, { organizationId: "b" });
    s.dispatch.mockImplementationOnce(async () => { throw new Error("down"); });
    s.notify.mockImplementationOnce(async () => { throw new Error("down"); });
    const r = await s.svc.run();
    expect(r.alertsSent).toBe(2);
    expect(s.notify).toHaveBeenCalledTimes(2);
  });
});
