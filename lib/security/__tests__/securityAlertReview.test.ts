/* eslint-disable @typescript-eslint/no-explicit-any -- a minimal in-memory Prisma double */
import { describe, expect, it } from "vitest";
import { createSecurityAlertService } from "../securityAlertService";

function setup(admins: string[] = ["maker", "checker"]) {
  const events: any[] = [];
  let clock = new Date("2027-01-04T10:00:00Z");
  const alerts = [{ id: "sa1", organizationId: "org", title: "Someone was made an admin", actorUserId: "maker" }, { id: "sa2", organizationId: "other", title: "x", actorUserId: "maker" }];
  let failWrite = false;
  const db: any = {
    auditEvent: {
      findMany: async ({ where }: any) => events.filter((e) => e.organizationId === where.organizationId && e.kind === where.kind && e.subjectKind === where.subjectKind && where.subjectId.in.includes(e.subjectId)),
      create: async ({ data }: any) => { if (failWrite) throw new Error("down"); events.push({ ...data }); },
    },
    securityAlert: { findFirst: async ({ where }: any) => alerts.find((a) => a.id === where.id && a.organizationId === where.organizationId) ?? null },
    orgMembership: { count: async ({ where }: any) => admins.filter((u) => u !== where.NOT.userId).length },
  };
  const svc = createSecurityAlertService(db, { notify: null, dispatch: null, clock: () => clock });
  return { svc, events, fail: () => { failWrite = true; }, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}

describe("checking security alerts", () => {
  it("records a check as one audit event and reads it back", async () => {
    const s = setup();
    const r = await s.svc.review("org", "checker", { alertId: "sa1", outcome: "acting", note: "Not planned, asking Dana" });
    expect(r).toMatchObject({ ok: true, review: { outcome: "acting", byUserId: "checker" } });
    expect(s.events).toHaveLength(1);
    expect(s.events[0]).toMatchObject({ kind: "security.alert_reviewed", subjectKind: "security_alert", subjectId: "sa1", actorUserId: "checker", detailJson: { outcome: "acting", note: "Not planned, asking Dana" } });
    expect(s.events[0].summary).toBe('Checked the security alert "Someone was made an admin": Not expected, being handled');

    s.advance(60_000);
    expect(await s.svc.review("org", "checker", { alertId: "sa1", outcome: "acting", note: "Again please" })).toMatchObject({ ok: false, error: "already_checked", status: 409 });
    expect(await s.svc.review("org", "checker", { alertId: "sa1", outcome: "resolved", note: "Role taken back" })).toMatchObject({ ok: true });
    expect((await s.svc.reviews("org", ["sa1"])).get("sa1")).toMatchObject({ outcome: "resolved" });
  });

  it("refuses another workspace's alert and the maker's own check while others can", async () => {
    const s = setup();
    expect(await s.svc.review("org", "checker", { alertId: "sa2", outcome: "expected", note: "Planned work" })).toMatchObject({ ok: false, error: "alert_not_found", status: 404 });
    expect(await s.svc.review("org", "maker", { alertId: "sa1", outcome: "expected", note: "It was me" })).toMatchObject({ ok: false, error: "own_change", status: 403 });
    expect(s.events).toHaveLength(0);
    expect(await s.svc.otherAdmins("org", "maker")).toBe(1);
  });

  it("lets the only owner or admin check their own change, and says so", async () => {
    const s = setup(["maker"]);
    const r = await s.svc.review("org", "maker", { alertId: "sa1", outcome: "expected", note: "Planned, I am alone here" });
    expect(r).toMatchObject({ ok: true, review: { soleAdmin: true } });
    expect(s.events[0].detailJson.soleAdmin).toBe(true);
  });

  it("is not best-effort: a failed write is an error, not a silent check", async () => {
    const s = setup();
    s.fail();
    await expect(s.svc.review("org", "checker", { alertId: "sa1", outcome: "expected", note: "Planned work" })).rejects.toThrow();
  });
});
