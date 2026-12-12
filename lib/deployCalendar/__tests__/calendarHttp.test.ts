import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const store = vi.hoisted(() => ({
  bookSlot: vi.fn(), cancelSlot: vi.fn(), changeSlot: vi.fn(), handOverSlot: vi.fn(), freeSlot: vi.fn(), createFeedLink: vi.fn(), listFeedLinks: vi.fn(), readCalendar: vi.fn(), revokeFeedLink: vi.fn(), savePolicy: vi.fn(), setSlotRule: vi.fn(),
}));
vi.mock("../calendarStore", () => store);

import { bookSlotResponse, cancelSlotResponse, changeSlotResponse, freeSlotResponse, handOverSlotResponse, createFeedResponse, feedListResponse, policyResponse, revokeFeedResponse, slotRuleResponse } from "../calendarHttp";

const member = { organizationId: "org_1", userId: "u1", canManage: false };
const admin = { ...member, canManage: true };

describe("deploy calendar over HTTP", () => {
  beforeEach(() => { for (const fn of Object.values(store)) fn.mockReset(); });
  it("refuses a malformed slot id without touching the store", async () => {
    const res = await cancelSlotResponse(member, { slotId: "../x" });
    expect(res.status).toBe(404);
    expect(store.cancelSlot).not.toHaveBeenCalled();
  });
  it("refuses an incomplete rules change", async () => {
    const res = await policyResponse(admin, { feeds: "off" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "calendar_policy_invalid" });
  });
  it("lists links only for owners and admins", async () => {
    expect((await feedListResponse(member)).status).toBe(403);
    store.listFeedLinks.mockResolvedValue([]);
    expect((await feedListResponse(admin)).status).toBe(200);
  });
  it("returns the new link once, with a webcal form for one-click subscribe", async () => {
    store.createFeedLink.mockResolvedValue({ ok: true, token: "v19cal_abc" });
    const body = await (await createFeedResponse(member)).json();
    expect(body.data).toEqual({ url: "https://visionxixlabs.com/api/calendar/feed/v19cal_abc", webcalUrl: "webcal://visionxixlabs.com/api/calendar/feed/v19cal_abc" });
  });
  it("stops a named link, your own link, and refuses a malformed id", async () => {
    store.revokeFeedLink.mockResolvedValue({ ok: true });
    await revokeFeedResponse(admin, { feedId: "feed_1" });
    await revokeFeedResponse(member, {});
    expect((await revokeFeedResponse(member, { feedId: "bad id" })).status).toBe(404);
    expect(store.revokeFeedLink.mock.calls.map((c) => c[0].feedId)).toEqual(["feed_1", undefined]);
  });
  it("switches the booked-slot rule for one environment, refusing a malformed request untouched", async () => {
    expect((await slotRuleResponse(admin, { environmentId: "env 1", required: true })).status).toBe(400);
    expect((await slotRuleResponse(admin, { environmentId: "env_1", required: "yes" })).status).toBe(400);
    expect(store.setSlotRule).not.toHaveBeenCalled();
    store.setSlotRule.mockResolvedValue({ ok: true, changed: true });
    const body = await (await slotRuleResponse(admin, { environmentId: "env_1", required: true })).json();
    expect(body).toEqual({ ok: true, data: { required: true, changed: true } });
    expect(store.setSlotRule).toHaveBeenCalledWith({ organizationId: "org_1", userId: "u1", canManage: true, environmentId: "env_1", required: true });
    store.setSlotRule.mockResolvedValue({ ok: false, error: "calendar_manage_required", status: 403 });
    expect((await slotRuleResponse(member, { environmentId: "env_1", required: false })).status).toBe(403);
  });
  it("answers a repeating booking with what the series did", async () => {
    const slot = { id: "s1" };
    store.bookSlot.mockResolvedValue({ ok: true, slot, check: { verdict: "clear" }, series: { id: "ser_1", every: "week", slots: [slot, { id: "s2" }], skipped: [{ startsAt: "2026-12-29T14:00:00.000Z", reason: "slot_frozen" }], beyond: 1, warned: 0 } });
    const res = await bookSlotResponse(member, { repeat: { every: "week", count: 4 } });
    expect(res.status).toBe(201);
    expect((await res.json()).data.series).toEqual({ id: "ser_1", every: "week", booked: 2, skipped: [{ startsAt: "2026-12-29T14:00:00.000Z", reason: "slot_frozen" }], beyond: 1, warned: 0 });
    store.bookSlot.mockResolvedValue({ ok: true, slot, check: { verdict: "warn" } });
    expect((await (await bookSlotResponse(member, {})).json()).data).toEqual({ slot, verdict: "warn" });
  });
  it("cancels one slot or the rest of its series", async () => {
    store.cancelSlot.mockResolvedValue({ ok: true, cancelled: 4 });
    const res = await cancelSlotResponse(member, { slotId: "s1", series: true });
    expect(await res.json()).toEqual({ ok: true, data: { cancelled: true, count: 4 } });
    await cancelSlotResponse(member, { slotId: "s1", series: "yes" });
    expect(store.cancelSlot.mock.calls.map((c) => c[0].series)).toEqual([true, false]);
  });
  it("changes, hands over and ends a slot, refusing malformed ids untouched", async () => {
    expect((await changeSlotResponse(member, { slotId: "bad id" })).status).toBe(404);
    expect((await handOverSlotResponse(member, { slotId: "s1", toUserId: "../u" })).status).toBe(404);
    expect((await freeSlotResponse(member, {})).status).toBe(404);
    expect(store.changeSlot).not.toHaveBeenCalled();
    expect(store.handOverSlot).not.toHaveBeenCalled();
    expect(store.freeSlot).not.toHaveBeenCalled();
    store.changeSlot.mockResolvedValue({ ok: true, slot: { id: "s1" }, check: null, changed: ["title"] });
    expect((await (await changeSlotResponse(member, { slotId: "s1", title: "x" })).json()).data).toEqual({ slot: { id: "s1" }, verdict: null, changed: ["title"] });
    store.handOverSlot.mockResolvedValue({ ok: false, error: "slot_person_not_found", status: 404 });
    expect(await (await handOverSlotResponse(admin, { slotId: "s1", toUserId: "u2" })).json()).toEqual({ ok: false, error: "slot_person_not_found" });
    expect(store.handOverSlot.mock.calls[0][0]).toMatchObject({ slotId: "s1", toUserId: "u2", canManage: true });
    store.freeSlot.mockResolvedValue({ ok: true, slot: { id: "s1" }, freedMs: 44.6 * 60_000 });
    expect((await (await freeSlotResponse(member, { slotId: "s1" })).json()).data).toEqual({ slot: { id: "s1" }, freedMinutes: 45 });
  });
});
