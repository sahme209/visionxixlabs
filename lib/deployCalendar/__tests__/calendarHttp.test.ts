import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const store = vi.hoisted(() => ({
  bookSlot: vi.fn(), cancelSlot: vi.fn(), createFeedLink: vi.fn(), listFeedLinks: vi.fn(), readCalendar: vi.fn(), revokeFeedLink: vi.fn(), savePolicy: vi.fn(),
}));
vi.mock("../calendarStore", () => store);

import { cancelSlotResponse, createFeedResponse, feedListResponse, policyResponse, revokeFeedResponse } from "../calendarHttp";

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
});
