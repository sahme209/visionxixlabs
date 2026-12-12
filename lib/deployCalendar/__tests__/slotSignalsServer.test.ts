/** Slot signals, the sweep: each slot is said once, record first, and a failed read is never "missed". */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  slotMany: vi.fn(), auditMany: vi.fn(), envMany: vi.fn(), member: vi.fn(), user: vi.fn(), audit: vi.fn(), dispatch: vi.fn(), deploys: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: class {} }));
vi.mock("@/lib/email/resendSend", () => ({ resendSendOptions: () => ({}) }));
vi.mock("@/lib/db", () => ({
  prisma: { deploySlot: { findMany: db.slotMany }, auditEvent: { findMany: db.auditMany }, environment: { findMany: db.envMany }, orgMembership: { findFirst: db.member }, user: { findFirst: db.user } },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: db.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: db.dispatch }));
vi.mock("../calendarStore", async () => {
  const toSlot = (r: Record<string, unknown>) => ({ ...r, startsAt: (r.startsAt as Date).toISOString(), endsAt: (r.endsAt as Date).toISOString(), createdAt: (r.createdAt as Date).toISOString(), bookedBy: r.bookedByLabel, status: r.status === "cancelled" ? "cancelled" : "booked", cancelledAt: null, cancelledBy: null });
  return { toSlot, deploysSince: db.deploys };
});
import { sweepSlotSignals } from "../slotSignalsServer";

const NOW = new Date("2026-12-12T10:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({ id: "s1", organizationId: "org", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", ref: null, note: null, startsAt: new Date("2026-12-12T10:10:00Z"), endsAt: new Date("2026-12-12T10:40:00Z"), bookedByLabel: "Dana Park", bookedByUserId: "u1", status: "booked", cancelledAt: null, cancelledByLabel: null, createdAt: new Date("2026-12-11T09:00:00Z"), seriesId: null, ...over });
const send = vi.fn();
/** First deploySlot read = slots open now; second = slots just past their grace; third = the workspace's day. */
const slots = (opening: unknown[], ended: unknown[] = [], day: unknown[] = ended) => db.slotMany.mockResolvedValueOnce(opening).mockResolvedValueOnce(ended).mockResolvedValueOnce(day);

beforeEach(() => {
  vi.clearAllMocks();
  db.slotMany.mockReset(); db.auditMany.mockReset(); db.dispatch.mockReset(); send.mockReset(); db.audit.mockReset(); db.member.mockReset();
  db.slotMany.mockResolvedValue([]);
  db.auditMany.mockResolvedValue([]);
  db.envMany.mockResolvedValue([{ id: "env_prod", name: "Production", tags: [] }]);
  db.member.mockResolvedValue({ userId: "u1" });
  db.user.mockResolvedValue({ email: "dana@example.test" });
  db.audit.mockResolvedValue(true);
  db.dispatch.mockResolvedValue({});
  db.deploys.mockResolvedValue([]);
  send.mockResolvedValue(true);
});
afterEach(() => { delete process.env.V19_SLOT_SIGNALS; });

describe("a slot opens", () => {
  it("records it, sends the webhook and emails the holder once", async () => {
    slots([row()]);
    const r = await sweepSlotSignals(NOW, undefined, send);
    expect(r).toEqual({ opening: 1, emailed: 1, missed: 0 });
    expect(db.audit.mock.calls[0][1]).toMatchObject({ organizationId: "org", kind: "deploy_calendar.slot_opening", subjectKind: "deploy_slot", subjectId: "s1" });
    expect(db.dispatch).toHaveBeenCalledWith({ organizationId: "org", eventKind: "deploy_slot.opening", data: expect.objectContaining({ slotId: "s1", environment: "Production" }) });
    expect(send).toHaveBeenCalledWith("dana@example.test", expect.objectContaining({ subject: "Your deploy slot on Production is open" }));
    expect(db.audit.mock.invocationCallOrder[0]).toBeLessThan(db.dispatch.mock.invocationCallOrder[0]);
  });
  it("says nothing again for a slot already announced", async () => {
    slots([row()]);
    db.auditMany.mockResolvedValueOnce([{ subjectId: "s1" }]);
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 0, emailed: 0, missed: 0 });
    expect(db.dispatch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it("sends nothing when the record can't be written", async () => {
    slots([row()]);
    db.audit.mockRejectedValue(new Error("down"));
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 0, emailed: 0, missed: 0 });
    expect(db.dispatch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it("sends the webhook but no email for a pipeline's slot, a just-booked slot, or someone who left", async () => {
    slots([row({ id: "a", bookedByLabel: "Dana Park (API key ci)" }), row({ id: "b", createdAt: new Date("2026-12-12T09:50:00Z") }), row({ id: "c", bookedByUserId: "gone" })]);
    db.member.mockImplementation(async ({ where }: { where: { userId: string } }) => (where.userId === "gone" ? null : { userId: where.userId }));
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 3, emailed: 0, missed: 0 });
    expect(db.dispatch).toHaveBeenCalledTimes(3);
    expect(send).not.toHaveBeenCalled();
  });
  it("a webhook or mail outage never stops the next slot", async () => {
    slots([row({ id: "a" }), row({ id: "b" })]);
    db.dispatch.mockRejectedValueOnce(new Error("down"));
    send.mockRejectedValueOnce(new Error("down"));
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 2, emailed: 1, missed: 0 });
  });
  it("tells the holder the environment needs a slot when the rule is on", async () => {
    slots([row()]);
    db.envMany.mockResolvedValue([{ id: "env_prod", name: "Production", tags: ["slot-gate:on"] }]);
    await sweepSlotSignals(NOW, undefined, send);
    expect(send.mock.calls[0][1].text).toContain("Production needs a booked slot");
  });
});

describe("a slot passes with no deploy", () => {
  const ended = row({ startsAt: new Date("2026-12-12T06:00:00Z"), endsAt: new Date("2026-12-12T06:30:00Z") });
  it("records it and sends deploy_slot.missed once, with no email", async () => {
    slots([], [ended]);
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 0, emailed: 0, missed: 1 });
    expect(db.audit.mock.calls[0][1]).toMatchObject({ kind: "deploy_calendar.slot_missed", subjectId: "s1", summary: expect.stringContaining("no deploy went out") });
    expect(db.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deploy_slot.missed" }));
    expect(send).not.toHaveBeenCalled();
  });
  it("is quiet when a deploy went out in it", async () => {
    slots([], [ended]);
    db.deploys.mockResolvedValue([{ id: "d1", environmentId: "env_prod", at: "2026-12-12T06:20:00.000Z", startedAt: "2026-12-12T06:10:00.000Z", repositoryFullName: "acme/ledger" }]);
    expect((await sweepSlotSignals(NOW, undefined, send)).missed).toBe(0);
    expect(db.dispatch).not.toHaveBeenCalled();
  });
  it("never calls a slot missed when deploys couldn't be read", async () => {
    slots([], [ended]);
    db.deploys.mockResolvedValue(null);
    expect((await sweepSlotSignals(NOW, undefined, send)).missed).toBe(0);
    expect(db.audit).not.toHaveBeenCalled();
  });
  it("doesn't repeat a missed slot it already reported", async () => {
    slots([], [ended]);
    db.auditMany.mockResolvedValueOnce([{ subjectId: "s1" }]);
    expect((await sweepSlotSignals(NOW, undefined, send)).missed).toBe(0);
    expect(db.deploys).not.toHaveBeenCalled();
  });
});

describe("switches and outages", () => {
  it("does nothing when V19_SLOT_SIGNALS is off", async () => {
    process.env.V19_SLOT_SIGNALS = "off";
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 0, emailed: 0, missed: 0 });
    expect(db.slotMany).not.toHaveBeenCalled();
  });
  it("answers zeros when the slots can't be read", async () => {
    db.slotMany.mockRejectedValue(new Error("no table"));
    expect(await sweepSlotSignals(NOW, undefined, send)).toEqual({ opening: 0, emailed: 0, missed: 0 });
  });
});
