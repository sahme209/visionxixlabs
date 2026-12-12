/** @vitest-environment jsdom */
import { createElement } from "react";
// .ts on purpose: the root Vitest include only collects .test.ts files.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ calendar: vi.fn(), book: vi.fn(), cancel: vi.fn(), change: vi.fn(), hand: vi.fn(), free: vi.fn(), feed: vi.fn(), stop: vi.fn(), open: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { deployCalendar: m.calendar, bookDeploySlot: m.book, cancelDeploySlot: m.cancel, changeDeploySlot: m.change, handOverDeploySlot: m.hand, freeDeploySlot: m.free, createDeployCalendarFeed: m.feed, stopDeployCalendarFeed: m.stop } }));
vi.mock("../../../desktop/src/lib/notifications", () => ({ openExternal: m.open }));
vi.mock("../../../desktop/src/components/OpenWater", () => ({ OpenWaterPanel: ({ slots }: { slots: unknown[] }) => createElement("div", { "data-testid": "open-water", "data-slots": slots.length }) }));

import { DeployCalendar } from "../../../desktop/src/components/DeployCalendar";

const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const data = (over: Record<string, unknown> = {}) => ({
  environments: [
    { id: "env_prod", name: "Production", changeWindowRuleJson: { freezes: [{ startUtc: iso(now - 3_600_000), endUtc: iso(now + 30 * 86_400_000), reason: "Year-end freeze" }] } },
    { id: "env_stg", name: "Staging", changeWindowRuleJson: null },
  ],
  slots: [
    { id: "s_mine", environmentId: "env_stg", title: "api v2", startsAt: iso(now + 2 * 3_600_000), endsAt: iso(now + 3 * 3_600_000), bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: iso(now) },
    { id: "s_frozen", environmentId: "env_prod", title: "card-portal", startsAt: iso(now + 86_400_000), endsAt: iso(now + 86_400_000 + 3_600_000), bookedBy: "Sam Lee", bookedByUserId: "u2", status: "booked", createdAt: iso(now) },
  ],
  deploys: [], policy: { feeds: "on", feedDetail: "full", overlap: "warn" }, myFeed: null, me: "Dana Park", meId: "u1", readAt: iso(now), canManage: false, ...over,
});

describe("Deployments → Calendar", () => {
  beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); m.calendar.mockResolvedValue({ ok: true, data: data() }); });
  afterEach(cleanup);

  it("re-checks booked slots: a slot a freeze now covers says the gate would refuse it, and only your own slot can be cancelled", async () => {
    render(createElement(DeployCalendar));
    expect(await screen.findByText("2 slots booked ahead. 1 now falls where the gate would refuse the deploy.")).toBeTruthy();
    const frozen = screen.getByText("card-portal").closest("li")!;
    expect(within(frozen).getByText("Gate would refuse")).toBeTruthy();
    expect(within(frozen).getByText(/Production is frozen then: Year-end freeze/)).toBeTruthy();
    expect(within(frozen).queryByRole("button")).toBeNull();
    const mine = screen.getByText("api v2").closest("li")!;
    m.cancel.mockResolvedValue({ ok: true, data: { cancelled: true, count: 1 } });
    fireEvent.click(within(mine).getByRole("button", { name: "Cancel my slot" }));
    await waitFor(() => expect(m.cancel).toHaveBeenCalledWith("s_mine", false));
    expect(await screen.findByText("Cancelled api v2. It stays on the record as cancelled.")).toBeTruthy();
    expect(screen.getByTestId("open-water").getAttribute("data-slots")).toBe("2");
  });

  it("checks a new slot as you type and won't book inside a freeze", async () => {
    render(createElement(DeployCalendar));
    fireEvent.click(await screen.findByRole("button", { name: "Book a slot" }));
    const form = screen.getByRole("form", { name: "Book a deploy slot" });
    fireEvent.change(within(form).getByLabelText(/What you're deploying/), { target: { value: "hotfix" } });
    expect(within(form).getByText(/Production is frozen then: Year-end freeze/)).toBeTruthy();
    expect((within(form).getByRole("button", { name: "Book slot" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Environment"), { target: { value: "env_stg" } });
    expect(within(form).getByText("Inside Staging's change window the whole time.")).toBeTruthy();
    m.book.mockResolvedValue({ ok: true, data: { verdict: "clear", slot: { id: "s_new", environmentId: "env_stg", title: "hotfix", startsAt: iso(now + 3_600_000), endsAt: iso(now + 7_200_000), bookedBy: "Dana Park", status: "booked", createdAt: iso(now) } } });
    fireEvent.click(within(form).getByRole("button", { name: "Book slot" }));
    await waitFor(() => expect(m.book).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "env_stg", title: "hotfix" })));
    expect(await screen.findByText(/^Booked hotfix on Staging/)).toBeTruthy();
  });

  it("shows the subscription link once, opens it in the calendar app, and explains when subscriptions are off", async () => {
    m.feed.mockResolvedValue({ ok: true, data: { url: "https://visionxixlabs.com/api/calendar/feed/v19cal_x", webcalUrl: "webcal://visionxixlabs.com/api/calendar/feed/v19cal_x" } });
    render(createElement(DeployCalendar));
    fireEvent.click(await screen.findByRole("button", { name: "Make my calendar link" }));
    expect(await screen.findByText("https://visionxixlabs.com/api/calendar/feed/v19cal_x")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open in my calendar app" }));
    expect(m.open).toHaveBeenCalledWith("webcal://visionxixlabs.com/api/calendar/feed/v19cal_x");
    cleanup();
    m.calendar.mockResolvedValue({ ok: true, data: data({ policy: { feeds: "off", feedDetail: "full", overlap: "warn" } }) });
    render(createElement(DeployCalendar));
    expect(await screen.findByText(/Calendar subscriptions are turned off for this workspace/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make my calendar link" })).toBeNull();
  });
});

describe("Deployments → Calendar: moving a refused slot", () => {
  beforeEach(() => { m.calendar.mockReset(); m.calendar.mockResolvedValue({ ok: true, data: data() }); });
  afterEach(cleanup);
  it("offers one click to the end of the freeze, after which the slot can be booked", async () => {
    render(createElement(DeployCalendar));
    fireEvent.click(await screen.findByRole("button", { name: "Book a slot" }));
    const form = screen.getByRole("form", { name: "Book a deploy slot" });
    fireEvent.change(within(form).getByLabelText(/What you're deploying/), { target: { value: "hotfix" } });
    fireEvent.click(within(form).getByRole("button", { name: /^Move to / }));
    expect(within(form).getByText("Inside Production's change window the whole time.")).toBeTruthy();
    expect((within(form).getByRole("button", { name: "Book slot" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Deployments → Calendar: right now, clear times and moving", () => {
  beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); });
  afterEach(cleanup);

  it("puts your open slot first with Deploy now, which opens Deploy on that environment", async () => {
    const open = data({ slots: [{ id: "s_open", environmentId: "env_stg", title: "api v2", startsAt: iso(now - 10 * 60_000), endsAt: iso(now + 50 * 60_000), bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: iso(now) }] });
    m.calendar.mockResolvedValue({ ok: true, data: open });
    const onDeploy = vi.fn();
    render(createElement(DeployCalendar, { onDeploy }));
    const item = (await screen.findByText(/Your slot for api v2 on Staging is open for/)).closest("li")!;
    expect(item.getAttribute("data-tone")).toBe("running");
    expect(within(item).getByText("You")).toBeTruthy();
    fireEvent.click(within(item).getByRole("button", { name: "Deploy now" }));
    expect(onDeploy).toHaveBeenCalledWith("env_stg");
  });

  it("offers clear times as one-tap choices that fill the start", async () => {
    m.calendar.mockResolvedValue({ ok: true, data: data() });
    render(createElement(DeployCalendar));
    fireEvent.click(await screen.findByRole("button", { name: "Book a slot" }));
    const form = screen.getByRole("form", { name: "Book a deploy slot" });
    expect(within(form).getByText(/No clear time on Production/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Environment"), { target: { value: "env_stg" } });
    const chips = within(within(form).getByRole("group")).getAllByRole("button");
    expect(chips.length).toBe(4);
    fireEvent.click(chips[1]);
    expect(chips[1].getAttribute("aria-pressed")).toBe("true");
    expect(within(form).getByText("Inside Staging's change window the whole time.")).toBeTruthy();
  });

  it("moves your slot the gate now refuses in place: the slot itself changes, nothing is booked or cancelled", async () => {
    const shortFreeze = { freezes: [{ startUtc: iso(now - 3_600_000), endUtc: iso(now + 2 * 86_400_000), reason: "Year-end freeze" }] };
    const refused = data({
      environments: [{ id: "env_prod", name: "Production", changeWindowRuleJson: shortFreeze }, { id: "env_stg", name: "Staging", changeWindowRuleJson: null }],
      slots: [{ id: "s_frozen", environmentId: "env_prod", title: "card-portal", repositoryFullName: "acme/card-portal", startsAt: iso(now + 86_400_000), endsAt: iso(now + 86_400_000 + 3_600_000), bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: iso(now) }],
    });
    m.calendar.mockResolvedValue({ ok: true, data: refused });
    render(createElement(DeployCalendar));
    const item = (await screen.findByText(/Your slot for card-portal on Production in .* falls where the gate would refuse/)).closest("li")!;
    fireEvent.click(within(item).getByRole("button", { name: "Find a new time" }));
    const form = screen.getByRole("form", { name: "Find a new time for card-portal" });
    expect((within(form).getByLabelText(/What you're deploying/) as HTMLInputElement).value).toBe("card-portal");
    expect((within(form).getByLabelText("Environment") as HTMLSelectElement).disabled).toBe(true);
    expect(within(form).queryByLabelText("Repeats")).toBeNull();
    fireEvent.click(within(within(form).getByRole("group")).getAllByRole("button")[0]);
    m.change.mockResolvedValue({ ok: true, data: { verdict: "clear", changed: ["start", "end"], slot: { id: "s_frozen", environmentId: "env_prod", title: "card-portal", startsAt: iso(now + 3 * 86_400_000), endsAt: iso(now + 3 * 86_400_000 + 3_600_000), bookedBy: "Dana Park", status: "booked", createdAt: iso(now) } } });
    fireEvent.click(within(form).getByRole("button", { name: "Move to this time" }));
    await waitFor(() => expect(m.change).toHaveBeenCalledTimes(1));
    const sent = m.change.mock.calls[0][0];
    expect(sent).toMatchObject({ slotId: "s_frozen", title: "card-portal", repositoryFullName: "acme/card-portal" });
    expect(Date.parse(sent.startsAt)).toBeGreaterThanOrEqual(now + 2 * 86_400_000);
    expect(Date.parse(sent.endsAt) - Date.parse(sent.startsAt)).toBe(3_600_000);
    expect(m.book).not.toHaveBeenCalled();
    expect(m.cancel).not.toHaveBeenCalled();
    expect(await screen.findByText(/^card-portal on Production is now /)).toBeTruthy();
  });
});

describe("Deployments → Calendar: release trains and slots that keep up with the plan", () => {
  beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); m.calendar.mockResolvedValue({ ok: true, data: data({ members: [{ id: "u2", label: "Sam Lee" }, { id: "u3", label: "Ada Admin" }] }) }); });
  afterEach(cleanup);

  it("books a repeating slot, saying first how many it will make", async () => {
    render(createElement(DeployCalendar));
    fireEvent.click(await screen.findByRole("button", { name: "Book a slot" }));
    const form = screen.getByRole("form", { name: "Book a deploy slot" });
    fireEvent.change(within(form).getByLabelText("Environment"), { target: { value: "env_stg" } });
    fireEvent.change(within(form).getByLabelText(/What you're deploying/), { target: { value: "ledger train" } });
    expect(within(form).queryByLabelText("How many slots")).toBeNull();
    fireEvent.change(within(form).getByLabelText("Repeats"), { target: { value: "week" } });
    fireEvent.change(within(form).getByLabelText("How many slots"), { target: { value: "3" } });
    expect(within(form).getByTestId("dc-train").textContent).toMatch(/^3 slots, every week at this time, the last on /);
    m.book.mockResolvedValue({ ok: true, data: { verdict: "clear", slot: { id: "s_new", environmentId: "env_stg", title: "ledger train", startsAt: iso(now + 3_600_000), endsAt: iso(now + 7_200_000), bookedBy: "Dana Park", status: "booked", createdAt: iso(now) }, series: { id: "ser_1", every: "week", booked: 2, skipped: [{ startsAt: iso(now + 8 * 86_400_000), reason: "slot_frozen" }], beyond: 0, warned: 0 } } });
    fireEvent.click(within(form).getByRole("button", { name: "Book 3 slots" }));
    await waitFor(() => expect(m.book).toHaveBeenCalledTimes(1));
    expect(m.book.mock.calls[0][0].repeat).toMatchObject({ every: "week", count: 3 });
    expect(typeof m.book.mock.calls[0][0].repeat.timeZone).toBe("string");
    expect(await screen.findByText(/2 slots booked, every week\. 1 left out because the environment is closed or frozen then\./)).toBeTruthy();
  });

  it("a single booking sends no repeat", async () => {
    render(createElement(DeployCalendar));
    fireEvent.click(await screen.findByRole("button", { name: "Book a slot" }));
    const form = screen.getByRole("form", { name: "Book a deploy slot" });
    fireEvent.change(within(form).getByLabelText("Environment"), { target: { value: "env_stg" } });
    fireEvent.change(within(form).getByLabelText(/What you're deploying/), { target: { value: "hotfix" } });
    m.book.mockResolvedValue({ ok: true, data: { verdict: "clear", slot: { id: "s_new", environmentId: "env_stg", title: "hotfix", startsAt: iso(now + 3_600_000), endsAt: iso(now + 7_200_000), bookedBy: "Dana Park", status: "booked", createdAt: iso(now) } } });
    fireEvent.click(within(form).getByRole("button", { name: "Book slot" }));
    await waitFor(() => expect(m.book).toHaveBeenCalledTimes(1));
    expect("repeat" in m.book.mock.calls[0][0]).toBe(false);
  });

  it("changes what your slot is for without moving it", async () => {
    render(createElement(DeployCalendar));
    const mine = (await screen.findByText("api v2")).closest("li")!;
    fireEvent.click(within(mine).getByRole("button", { name: "Change" }));
    const form = screen.getByRole("form", { name: "Change api v2" });
    fireEvent.change(within(form).getByLabelText(/What you're deploying/), { target: { value: "api v3" } });
    m.change.mockResolvedValue({ ok: true, data: { verdict: null, changed: ["title"], slot: { id: "s_mine", environmentId: "env_stg", title: "api v3", startsAt: iso(now + 2 * 3_600_000), endsAt: iso(now + 3 * 3_600_000), bookedBy: "Dana Park", status: "booked", createdAt: iso(now) } } });
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(m.change).toHaveBeenCalledWith(expect.objectContaining({ slotId: "s_mine", title: "api v3" })));
    expect(await screen.findByText("Changed api v3 on Staging.")).toBeTruthy();
  });

  it("hands your slot to a teammate you pick", async () => {
    render(createElement(DeployCalendar));
    const mine = (await screen.findByText("api v2")).closest("li")!;
    fireEvent.click(within(mine).getByRole("button", { name: "Hand over" }));
    fireEvent.change(within(mine).getByLabelText("Who will deploy in this slot"), { target: { value: "u3" } });
    m.hand.mockResolvedValue({ ok: true, data: { slot: { id: "s_mine", title: "api v2", bookedBy: "Ada Admin", bookedByUserId: "u3" } } });
    fireEvent.click(within(mine).getByRole("button", { name: "Hand over the slot" }));
    await waitFor(() => expect(m.hand).toHaveBeenCalledWith("s_mine", "u3"));
    expect(await screen.findByText("api v2 is now Ada Admin's slot.")).toBeTruthy();
  });

  it("ends an open slot early, and offers to cancel the rest of a train", async () => {
    m.calendar.mockResolvedValue({ ok: true, data: data({ slots: [
      { id: "s_open", environmentId: "env_stg", title: "api v2", startsAt: iso(now - 600_000), endsAt: iso(now + 3_000_000), bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: iso(now), seriesId: "ser_1" },
      { id: "s_next", environmentId: "env_stg", title: "api v2", startsAt: iso(now + 7 * 86_400_000), endsAt: iso(now + 7 * 86_400_000 + 3_600_000), bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: iso(now), seriesId: "ser_1" },
    ] }) });
    render(createElement(DeployCalendar));
    const [open, next] = (await screen.findAllByText("api v2")).map((el) => el.closest("li")!).filter((li) => li.className.includes("dc-slot"));
    expect(within(open).queryByRole("button", { name: "Cancel my slot" })).toBeNull();
    expect(within(open).getByText("Repeats")).toBeTruthy();
    m.free.mockResolvedValue({ ok: true, data: { slot: { id: "s_open" }, freedMinutes: 50 } });
    fireEvent.click(within(open).getByRole("button", { name: "Done, end it now" }));
    await waitFor(() => expect(m.free).toHaveBeenCalledWith("s_open"));
    expect(await screen.findByText("Ended api v2 now, 50 min given back.")).toBeTruthy();
    expect(within(next).queryByRole("button", { name: "Done, end it now" })).toBeNull();
    m.cancel.mockResolvedValue({ ok: true, data: { cancelled: true, count: 4 } });
    fireEvent.click(within(next).getByRole("button", { name: "Cancel this and the later ones" }));
    await waitFor(() => expect(m.cancel).toHaveBeenCalledWith("s_next", true));
    expect(await screen.findByText("Cancelled 4 slots of api v2. They stay on the record as cancelled.")).toBeTruthy();
  });
});
