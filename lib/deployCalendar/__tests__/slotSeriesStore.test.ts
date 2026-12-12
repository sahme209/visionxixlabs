/** Deploy calendar round 6: booking a series, changing a slot, handing it over and ending it early (storage). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  env: vi.fn(), slotFirst: vi.fn(), slotMany: vi.fn(), slotCreate: vi.fn(), slotUpdate: vi.fn(), slotUpdateMany: vi.fn(),
  policy: vi.fn(), user: vi.fn(), member: vi.fn(), ticket: vi.fn(), raw: vi.fn(), audit: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const prisma: Record<string, unknown> = {
    environment: { findFirst: db.env }, deploySlot: { findFirst: db.slotFirst, findMany: db.slotMany, create: db.slotCreate, update: db.slotUpdate, updateMany: db.slotUpdateMany },
    deployCalendarPolicy: { findUnique: db.policy }, user: { findUnique: db.user }, orgMembership: { findFirst: db.member }, v19ChangeTicket: { findFirst: db.ticket },
    $queryRaw: db.raw,
  };
  prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
  return { prisma };
});
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: db.audit }));
import { bookSlot, cancelSlot, changeSlot, freeSlot, handOverSlot } from "../calendarStore";

const NOW = new Date("2026-12-12T10:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({ id: "s1", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", ref: null, note: null, startsAt: new Date("2026-12-15T14:00:00Z"), endsAt: new Date("2026-12-15T14:30:00Z"), bookedByLabel: "Dana Park", bookedByUserId: "u1", status: "booked", cancelledAt: null, cancelledByLabel: null, createdAt: new Date("2026-12-12T09:00:00Z"), seriesId: null, ...over });
const who = { organizationId: "org", userId: "u1", canManage: false, now: NOW };
// Closed on Tuesday 29 December (a freeze), open otherwise.
const FREEZE = { weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri"], utcWindows: [{ start: "00:00", end: "23:59" }], freezes: [{ startUtc: "2026-12-29T00:00:00Z", endUtc: "2026-12-30T00:00:00Z", reason: "Year-end freeze" }] };
let n = 0;

beforeEach(() => {
  vi.clearAllMocks(); n = 0;
  db.raw.mockResolvedValue([{ locked: 1 }]);
  db.env.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: null, laneMode: "off" });
  db.policy.mockResolvedValue(null);
  db.user.mockImplementation(async ({ where }: { where: { id: string } }) => ({ name: where.id === "u1" ? "Dana Park" : where.id === "u2" ? "Sam Ortiz" : "Ada Admin", email: null }));
  db.slotMany.mockResolvedValue([]);
  db.slotCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row({ ...data, id: `new_${++n}` }));
  db.slotUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row(data));
  db.slotUpdateMany.mockResolvedValue({ count: 1 });
  db.ticket.mockResolvedValue(null);
  db.member.mockResolvedValue({ userId: "u2" });
  db.audit.mockResolvedValue(undefined);
});

describe("booking a repeating slot", () => {
  const body = (repeat: unknown) => ({ environmentId: "env_prod", title: "ledger train", startsAt: "2026-12-15T14:00:00Z", endsAt: "2026-12-15T14:30:00Z", repeat });
  it("books every occurrence under one series id and audits the train once", async () => {
    const r = await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: body({ every: "week", count: 3, timeZone: "UTC" }) });
    expect(r).toMatchObject({ ok: true, series: { every: "week", skipped: [], beyond: 0 } });
    if (!r.ok || !r.series) throw new Error("expected a series");
    expect(r.series.slots.map((s) => s.startsAt)).toEqual(["2026-12-15T14:00:00.000Z", "2026-12-22T14:00:00.000Z", "2026-12-29T14:00:00.000Z"]);
    const ids = db.slotCreate.mock.calls.map((c) => c[0].data.seriesId);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^ser_/);
    expect(db.audit).toHaveBeenCalledTimes(1);
    expect(db.audit.mock.calls[0][1]).toMatchObject({ kind: "deploy_calendar.series_booked", summary: expect.stringContaining("every week") });
  });
  it("leaves out an occurrence the gate would refuse and says which, keeping the others", async () => {
    db.env.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: FREEZE, laneMode: "off" });
    const r = await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: body({ every: "week", count: 4, timeZone: "UTC" }) });
    if (!r.ok || !r.series) throw new Error("expected a series");
    expect(r.series.slots.map((s) => s.startsAt)).toEqual(["2026-12-15T14:00:00.000Z", "2026-12-22T14:00:00.000Z", "2027-01-05T14:00:00.000Z"]);
    expect(r.series.skipped).toEqual([{ startsAt: "2026-12-29T14:00:00.000Z", reason: "slot_frozen" }]);
  });
  it("books nothing when the first slot is refused or the repeat is malformed", async () => {
    expect(await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: body({ every: "week", count: 99 }) })).toEqual({ ok: false, error: "slot_repeat_invalid", status: 400 });
    db.env.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: FREEZE, laneMode: "off" });
    const r = await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: { ...body({ every: "week", count: 2, timeZone: "UTC" }), startsAt: "2026-12-29T14:00:00Z", endsAt: "2026-12-29T14:30:00Z" } });
    expect(r).toEqual({ ok: false, error: "slot_frozen", status: 409 });
    expect(db.slotCreate).not.toHaveBeenCalled();
  });
  it("a single booking carries no series", async () => {
    const r = await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: body(undefined) });
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.series).toBeUndefined();
    expect(db.slotCreate.mock.calls[0][0].data.seriesId).toBeNull();
    expect(db.audit.mock.calls[0][1].kind).toBe("deploy_calendar.slot_booked");
  });
});

describe("cancelling the rest of a series", () => {
  it("cancels this slot and the later ones of the train that haven't started, only the caller's own", async () => {
    db.slotFirst.mockResolvedValue(row({ seriesId: "ser_1" }));
    db.slotUpdateMany.mockResolvedValue({ count: 5 });
    expect(await cancelSlot({ ...who, slotId: "s1", series: true })).toEqual({ ok: true, cancelled: 5 });
    const where = db.slotUpdateMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ organizationId: "org", seriesId: "ser_1", status: "booked", bookedByUserId: "u1" });
    expect(where.OR).toEqual([{ id: "s1" }, { startsAt: { gt: NOW, gte: new Date("2026-12-15T14:00:00Z") } }]);
    expect(db.audit.mock.calls[0][1].kind).toBe("deploy_calendar.series_cancelled");
  });
  it("cancels just the one slot when it isn't part of a series", async () => {
    db.slotFirst.mockResolvedValue(row());
    expect(await cancelSlot({ ...who, slotId: "s1", series: true })).toEqual({ ok: true, cancelled: 1 });
    expect(db.slotUpdateMany.mock.calls[0][0].where).toEqual({ id: "s1", organizationId: "org", status: "booked" });
  });
});

describe("changing a slot in place", () => {
  it("moves it under the environment's lock, leaving itself out of the overlap check, and keeps its id", async () => {
    db.slotFirst.mockResolvedValue(row());
    db.slotMany.mockResolvedValue([row()]);
    db.policy.mockResolvedValue({ feeds: "on", feedDetail: "full", overlap: "refuse" });
    const r = await changeSlot({ ...who, slotId: "s1", body: { startsAt: "2026-12-15T14:15:00Z", endsAt: "2026-12-15T14:45:00Z" } });
    expect(r).toMatchObject({ ok: true, changed: ["start", "end"], check: { verdict: "clear" } });
    expect(db.raw).toHaveBeenCalledTimes(1);
    expect(db.slotUpdate.mock.calls[0][0]).toMatchObject({ where: { id: "s1" }, data: { startsAt: new Date("2026-12-15T14:15:00Z"), endsAt: new Date("2026-12-15T14:45:00Z"), title: "ledger v9" } });
    expect(db.audit.mock.calls[0][1]).toMatchObject({ kind: "deploy_calendar.slot_changed", detailJson: { before: { startsAt: "2026-12-15T14:00:00.000Z" }, changed: ["start", "end"] } });
  });
  it("refuses a new time the gate would refuse or that overlaps another slot under the refuse rule, changing nothing", async () => {
    db.slotFirst.mockResolvedValue(row());
    db.env.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: FREEZE, laneMode: "off" });
    expect(await changeSlot({ ...who, slotId: "s1", body: { startsAt: "2026-12-29T14:00:00Z", endsAt: "2026-12-29T14:30:00Z" } })).toEqual({ ok: false, error: "slot_frozen", status: 409 });
    db.env.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: null, laneMode: "off" });
    db.policy.mockResolvedValue({ feeds: "on", feedDetail: "full", overlap: "refuse" });
    db.slotMany.mockResolvedValue([row({ id: "other", startsAt: new Date("2026-12-16T14:00:00Z"), endsAt: new Date("2026-12-16T15:00:00Z") })]);
    expect(await changeSlot({ ...who, slotId: "s1", body: { startsAt: "2026-12-16T14:30:00Z", endsAt: "2026-12-16T15:00:00Z" } })).toEqual({ ok: false, error: "slot_overlaps", status: 409 });
    expect(db.slotUpdate).not.toHaveBeenCalled();
    expect(db.audit).not.toHaveBeenCalled();
  });
  it("changes what a slot is for without checking the gate again", async () => {
    db.slotFirst.mockResolvedValue(row());
    const r = await changeSlot({ ...who, slotId: "s1", body: { title: "ledger v10" } });
    expect(r).toMatchObject({ ok: true, changed: ["title"], check: null });
    expect(db.slotMany).not.toHaveBeenCalled();
  });
  it("is for the person who has the slot or an owner or admin, never a ticket's slot or one that is over", async () => {
    db.slotFirst.mockResolvedValue(row({ bookedByUserId: "u9" }));
    expect(await changeSlot({ ...who, slotId: "s1", body: { title: "x" } })).toMatchObject({ error: "slot_not_yours", status: 403 });
    expect(await changeSlot({ ...who, canManage: true, slotId: "s1", body: { title: "x" } })).toMatchObject({ ok: true });
    db.slotFirst.mockResolvedValue(row());
    db.ticket.mockResolvedValueOnce({ id: "t1" });
    expect(await changeSlot({ ...who, slotId: "s1", body: { title: "x" } })).toMatchObject({ error: "slot_in_ticket", status: 409 });
    db.slotFirst.mockResolvedValue(row({ startsAt: new Date("2026-12-12T09:00:00Z"), endsAt: new Date("2026-12-12T09:30:00Z") }));
    expect(await changeSlot({ ...who, slotId: "s1", body: { title: "x" } })).toMatchObject({ error: "slot_already_over" });
    db.slotFirst.mockResolvedValue(null);
    expect(await changeSlot({ ...who, slotId: "s1", body: { title: "x" } })).toMatchObject({ error: "slot_not_found", status: 404 });
  });
  it("answers unavailable when storage fails", async () => {
    db.slotFirst.mockRejectedValue(new Error("down"));
    expect(await changeSlot({ ...who, slotId: "s1", body: { title: "x" } })).toEqual({ ok: false, error: "deploy_calendar_unavailable", status: 503 });
  });
});

describe("handing a slot to a teammate", () => {
  it("makes it theirs and records who handed it over", async () => {
    db.slotFirst.mockResolvedValue(row());
    const r = await handOverSlot({ ...who, slotId: "s1", toUserId: "u2" });
    expect(r).toMatchObject({ ok: true, slot: { bookedBy: "Sam Ortiz", bookedByUserId: "u2" } });
    expect(db.slotUpdateMany.mock.calls[0][0]).toMatchObject({ where: { id: "s1", bookedByUserId: "u1" }, data: { bookedByUserId: "u2", bookedByLabel: "Sam Ortiz" } });
    expect(db.audit.mock.calls[0][1]).toMatchObject({ kind: "deploy_calendar.slot_handed_over", summary: "Dana Park handed their deploy slot to Sam Ortiz: ledger v9, 2026-12-15T14:00:00.000Z to 2026-12-15T14:30:00.000Z", detailJson: { fromUserId: "u1", toUserId: "u2" } });
  });
  it("refuses someone outside the workspace, the same person, a stranger's slot and a ticket's slot", async () => {
    db.slotFirst.mockResolvedValue(row());
    db.member.mockResolvedValueOnce(null);
    expect(await handOverSlot({ ...who, slotId: "s1", toUserId: "u7" })).toMatchObject({ error: "slot_person_not_found", status: 404 });
    expect(await handOverSlot({ ...who, slotId: "s1", toUserId: "u1" })).toMatchObject({ error: "slot_same_person" });
    db.ticket.mockResolvedValueOnce({ id: "t1" });
    expect(await handOverSlot({ ...who, slotId: "s1", toUserId: "u2" })).toMatchObject({ error: "slot_in_ticket" });
    db.slotFirst.mockResolvedValue(row({ bookedByUserId: "u9" }));
    expect(await handOverSlot({ ...who, slotId: "s1", toUserId: "u2" })).toMatchObject({ error: "slot_not_yours", status: 403 });
    expect(db.slotUpdateMany).not.toHaveBeenCalled();
  });
  it("answers not found when the slot changed hands in between", async () => {
    db.slotFirst.mockResolvedValue(row());
    db.slotUpdateMany.mockResolvedValue({ count: 0 });
    expect(await handOverSlot({ ...who, slotId: "s1", toUserId: "u2" })).toMatchObject({ error: "slot_not_found" });
    expect(db.audit).not.toHaveBeenCalled();
  });
});

describe("ending an open slot early", () => {
  const open = () => row({ startsAt: new Date("2026-12-12T09:45:00Z"), endsAt: new Date("2026-12-12T10:45:00Z") });
  it("ends it now and says how much time went back", async () => {
    db.slotFirst.mockResolvedValue(open());
    const r = await freeSlot({ ...who, slotId: "s1" });
    expect(r).toMatchObject({ ok: true, freedMs: 45 * 60_000, slot: { endsAt: NOW.toISOString(), status: "booked" } });
    expect(db.slotUpdateMany.mock.calls[0][0].data).toEqual({ endsAt: NOW });
    expect(db.audit.mock.calls[0][1]).toMatchObject({ kind: "deploy_calendar.slot_freed", summary: "Dana Park ended their deploy slot early: ledger v9 (45 min given back)" });
  });
  it("is only for a slot that is open now", async () => {
    db.slotFirst.mockResolvedValue(row());
    expect(await freeSlot({ ...who, slotId: "s1" })).toMatchObject({ error: "slot_not_open", status: 409 });
    db.slotFirst.mockResolvedValue(row({ startsAt: new Date("2026-12-12T09:00:00Z"), endsAt: new Date("2026-12-12T09:30:00Z") }));
    expect(await freeSlot({ ...who, slotId: "s1" })).toMatchObject({ error: "slot_already_over" });
    db.slotFirst.mockResolvedValue({ ...open(), bookedByUserId: "u9" });
    expect(await freeSlot({ ...who, slotId: "s1" })).toMatchObject({ error: "slot_not_yours" });
    expect(db.slotUpdateMany).not.toHaveBeenCalled();
  });
});
