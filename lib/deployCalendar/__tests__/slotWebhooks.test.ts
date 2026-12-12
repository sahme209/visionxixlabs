/** deploy_slot.booked | changed | cancelled go out after the change is saved, and never fail it. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  env: vi.fn(), slotFirst: vi.fn(), slotMany: vi.fn(), slotCreate: vi.fn(), slotUpdate: vi.fn(), slotUpdateMany: vi.fn(),
  policy: vi.fn(), user: vi.fn(), member: vi.fn(), ticket: vi.fn(), raw: vi.fn(), audit: vi.fn(), dispatch: vi.fn(),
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
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: db.dispatch }));
import { bookSlot, cancelSlot, changeSlot, freeSlot, handOverSlot } from "../calendarStore";

const NOW = new Date("2026-12-12T10:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({ id: "s1", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", ref: null, note: "secret-ish note", startsAt: new Date("2026-12-15T14:00:00Z"), endsAt: new Date("2026-12-15T14:30:00Z"), bookedByLabel: "Dana Park", bookedByUserId: "u1", status: "booked", cancelledAt: null, cancelledByLabel: null, createdAt: NOW, seriesId: null, ...over });
const who = { organizationId: "org", userId: "u1", canManage: false, now: NOW };
const sent = () => db.dispatch.mock.calls.map((c) => c[0]);
let n = 0;

beforeEach(() => {
  vi.clearAllMocks(); n = 0;
  db.raw.mockResolvedValue([{ locked: 1 }]);
  db.env.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: null, laneMode: "off" });
  db.policy.mockResolvedValue(null);
  db.user.mockImplementation(async ({ where }: { where: { id: string } }) => ({ name: where.id === "u1" ? "Dana Park" : "Sam Ortiz", email: null }));
  db.slotMany.mockResolvedValue([]);
  db.slotFirst.mockResolvedValue(row());
  db.slotCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row({ ...data, id: `new_${++n}` }));
  db.slotUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row(data));
  db.slotUpdateMany.mockResolvedValue({ count: 1 });
  db.ticket.mockResolvedValue(null);
  db.member.mockResolvedValue({ userId: "u2" });
  db.audit.mockResolvedValue(undefined);
  db.dispatch.mockResolvedValue({});
});

describe("deploy_slot webhooks", () => {
  const body = { environmentId: "env_prod", title: "ledger v9", startsAt: "2026-12-15T14:00:00Z", endsAt: "2026-12-15T14:30:00Z" };
  it("booked: one event with the slot and the verdict, never the note", async () => {
    db.slotFirst.mockResolvedValue(null);
    await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: { ...body, note: "secret-ish note" } });
    expect(sent()).toEqual([{ organizationId: "org", eventKind: "deploy_slot.booked", data: expect.objectContaining({ slotId: "new_1", environment: "Production", title: "ledger v9", verdict: "clear", series: null }) }]);
    expect(JSON.stringify(sent())).not.toContain("secret-ish");
  });
  it("booked, repeating: one event for the first slot that says how many were made", async () => {
    db.slotFirst.mockResolvedValue(null);
    await bookSlot({ organizationId: "org", userId: "u1", now: NOW, body: { ...body, repeat: { every: "week", count: 3, timeZone: "UTC" } } });
    expect(sent()).toHaveLength(1);
    expect(sent()[0].data).toMatchObject({ slotId: "new_1", series: { every: "week", slots: 3, skipped: 0 } });
  });
  it("changed: names what changed", async () => {
    await changeSlot({ ...who, slotId: "s1", body: { title: "ledger v10" } });
    expect(sent()[0]).toMatchObject({ eventKind: "deploy_slot.changed", data: { slotId: "s1", title: "ledger v10", changed: ["title"], changedBy: "Dana Park" } });
  });
  it("handed over and ended early are changes too", async () => {
    await handOverSlot({ ...who, slotId: "s1", toUserId: "u2" });
    expect(sent()[0]).toMatchObject({ eventKind: "deploy_slot.changed", data: { changed: ["bookedBy"], bookedBy: "Sam Ortiz" } });
    db.dispatch.mockClear();
    db.slotFirst.mockResolvedValue(row({ startsAt: new Date("2026-12-12T09:50:00Z"), endsAt: new Date("2026-12-12T10:20:00Z") }));
    await freeSlot({ ...who, slotId: "s1" });
    expect(sent()[0]).toMatchObject({ eventKind: "deploy_slot.changed", data: { changed: ["endsAt"], endedEarly: true, endsAt: NOW.toISOString() } });
  });
  it("cancelled: says who and how many", async () => {
    await cancelSlot({ ...who, slotId: "s1" });
    expect(sent()[0]).toMatchObject({ eventKind: "deploy_slot.cancelled", data: { slotId: "s1", cancelledBy: "Dana Park", cancelled: 1 } });
  });
  it("a refused change sends nothing, and a webhook outage never fails a saved one", async () => {
    await changeSlot({ ...who, userId: "someone-else", slotId: "s1", body: { title: "x" } });
    expect(db.dispatch).not.toHaveBeenCalled();
    db.dispatch.mockRejectedValue(new Error("down"));
    expect(await cancelSlot({ ...who, slotId: "s1" })).toEqual({ ok: true, cancelled: 1 });
  });
});
