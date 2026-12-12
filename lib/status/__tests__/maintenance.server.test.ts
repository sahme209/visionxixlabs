import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type M = { id: string; title: string; body: string; components: string[]; status: string; scheduledFor: Date; scheduledUntil: Date; startedAt: Date | null; completedAt: Date | null; notices: string[]; createdByUserId: string };
const store = new Map<string, M>();
let n = 0;
const statusMatch = (row: M, s: unknown) => (typeof s === "string" ? row.status === s : (s as { in: string[] }).in.includes(row.status));
vi.mock("@/lib/db", () => ({
  prisma: {
    statusMaintenance: {
      create: vi.fn(async ({ data }: { data: Omit<M, "id" | "status" | "startedAt" | "completedAt"> }) => { const id = `m${++n}`; store.set(id, { ...data, id, status: "scheduled", startedAt: null, completedAt: null }); return { id }; }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => store.get(where.id) ?? null),
      findMany: vi.fn(async ({ where }: { where: { status: unknown; scheduledFor?: { lte: Date }; scheduledUntil?: { gt: Date } } }) =>
        [...store.values()].filter((r) => statusMatch(r, where.status) && (!where.scheduledFor || r.scheduledFor <= where.scheduledFor.lte) && (!where.scheduledUntil || r.scheduledUntil > where.scheduledUntil.gt)).map((r) => ({ ...r }))),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: unknown; notices?: { equals: string[] } }; data: Partial<M> }) => {
        const r = store.get(where.id);
        if (!r || !statusMatch(r, where.status) || (where.notices && JSON.stringify(r.notices) !== JSON.stringify(where.notices.equals))) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      }),
    },
  },
}));
const audits: string[] = [];
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn(async (e: { action: string }) => { audits.push(e.action); }) }));
const sent: Array<{ subject: string }> = [];
vi.mock("../subscriptions.server", () => ({
  emailActiveSubscribers: vi.fn(async (compose: (u: string) => { subject: string; text: string }) => { sent.push(compose("https://u.test")); return { sent: 1, failed: 0, skipped: 0, unread: false }; }),
  recordFanout: vi.fn(async () => undefined),
}));

const s = await import("../maintenance.server");
const now = new Date("2026-12-05T12:00:00Z");
const at = (min: number) => new Date(now.getTime() + min * 60_000);
const input = (start: number, end: number) => ({ title: "Database upgrade", body: "Writes pause briefly.", components: ["billing_plane"], scheduledFor: at(start), scheduledUntil: at(end) });

beforeEach(() => { store.clear(); audits.length = 0; sent.length = 0; delete process.env.STATUS_MAINTENANCE; });

describe("maintenance (server)", () => {
  it("runs a window end to end with each notice sent once", async () => {
    const r = await s.announceMaintenance(input(120, 180), "u1", now);
    expect(r.ok).toBe(true);
    const id = (r as { id: string }).id;
    expect(store.get(id)!.notices).toEqual(["scheduled"]);
    expect(audits).toContain("status_maintenance_scheduled");

    expect(await s.runMaintenance(at(30))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
    expect(await s.runMaintenance(at(65))).toEqual({ started: 0, completed: 0, reminders: 1, noticesFailed: 0, unread: false });
    expect(await s.runMaintenance(at(70))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
    expect(await s.runMaintenance(at(121))).toEqual({ started: 1, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
    expect(store.get(id)!.status).toBe("in_progress");
    expect(await s.runMaintenance(at(125))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
    expect(await s.runMaintenance(at(181))).toEqual({ started: 0, completed: 1, reminders: 0, noticesFailed: 0, unread: false });
    expect(store.get(id)!.status).toBe("completed");
    expect(sent.map((m) => m.subject)).toEqual([
      "[V19 status] Maintenance starts soon: Database upgrade",
      "[V19 status] Maintenance started: Database upgrade",
      "[V19 status] Maintenance complete: Database upgrade",
    ]);
    expect(audits).toEqual(expect.arrayContaining(["status_maintenance_started", "status_maintenance_completed"]));
  });

  it("refuses a bad window and skips the reminder when announced inside the last hour", async () => {
    expect(await s.announceMaintenance(input(-60, 10), "u1", now)).toEqual({ ok: false, error: "starts_in_past" });
    const r = await s.announceMaintenance(input(30, 90), "u1", now);
    expect(store.get((r as { id: string }).id)!.notices).toEqual(["scheduled", "reminder"]);
    expect((await s.runMaintenance(at(40))).reminders).toBe(0);
  });

  it("never starts a window twice when two runs overlap", async () => {
    const r = await s.announceMaintenance(input(10, 60), "u1", now);
    const [a, b] = await Promise.all([s.runMaintenance(at(20)), s.runMaintenance(at(20))]);
    expect(a.started + b.started).toBe(1);
    expect(store.get((r as { id: string }).id)!.notices.filter((x) => x === "started")).toHaveLength(1);
  });

  it("cancels only an open window and then leaves it alone", async () => {
    const r = await s.announceMaintenance(input(10, 60), "u1", now);
    const id = (r as { id: string }).id;
    expect(await s.cancelMaintenance(id, "u1", now)).toBe(true);
    expect(await s.cancelMaintenance(id, "u1", now)).toBe(false);
    expect(await s.runMaintenance(at(20))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
    expect(audits).toContain("status_maintenance_cancelled");
  });

  it("reports active windows for the autopilot and honours STATUS_MAINTENANCE=off", async () => {
    await s.announceMaintenance(input(0, 60), "u1", now);
    expect((await s.activeMaintenance(at(5))).map((m) => m.components)).toEqual([["billing_plane"]]);
    process.env.STATUS_MAINTENANCE = "off";
    expect(await s.runMaintenance(at(5))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
  });

  it("records a failed window read and says so instead of reporting a quiet run", async () => {
    const db = (await import("@/lib/db")).prisma.statusMaintenance.findMany as unknown as { mockRejectedValueOnce: (e: unknown) => void };
    db.mockRejectedValueOnce(new Error("db down"));
    expect(await s.runMaintenance(at(5))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: true });
    expect(audits).toEqual(["status_maintenance_unread"]);
  });

  it("asks for the earliest windows first, so a backlog never hides the one due now", async () => {
    const db = (await import("@/lib/db")).prisma.statusMaintenance.findMany as unknown as { mock: { calls: Array<[{ orderBy?: unknown }]> } };
    await s.runMaintenance(at(5));
    expect(db.mock.calls.at(-1)![0].orderBy).toEqual({ scheduledFor: "asc" });
  });

  it("starts the window but records a notice it could not send, and never sends it twice", async () => {
    const r = await s.announceMaintenance(input(10, 60), "u1", now);
    const id = (r as { id: string }).id;
    const find = (await import("@/lib/db")).prisma.statusMaintenance.findUnique as unknown as { mockRejectedValueOnce: (e: unknown) => void };
    find.mockRejectedValueOnce(new Error("db blip"));
    audits.length = 0;
    expect(await s.runMaintenance(at(20))).toEqual({ started: 1, completed: 0, reminders: 0, noticesFailed: 1, unread: false });
    expect(store.get(id)!.status).toBe("in_progress");
    expect(audits).toEqual(["status_maintenance_started", "status_maintenance_notice_failed"]);
    expect(sent).toHaveLength(0);
    expect(await s.runMaintenance(at(25))).toEqual({ started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false });
    expect(sent).toHaveLength(0);
  });
});
