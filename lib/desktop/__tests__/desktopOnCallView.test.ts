/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";

const m = vi.hoisted(() => ({read: vi.fn(), ack: vi.fn(), cover: vi.fn(), release: vi.fn(), escalate: vi.fn(), reassign: vi.fn()}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: {getOnCall: m.read, acknowledgeOnCallPage: m.ack, coverOnCallShift: m.cover, releaseOnCallCover: m.release, escalateOnCallPage: m.escalate, reassignOnCallPage: m.reassign}}));
vi.mock("../../../desktop/src/lib/cockpitLinks", () => ({openCockpitPage: vi.fn()}));

import {OnCallView} from "../../../desktop/src/views/OnCallView";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const now = new Date();
const iso = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
const page = {
  id: "pg1", status: "triggered", stepIndex: 0, triggeredAt: iso(-0.05), nextEscalationAt: iso(0.1), currentUserIds: ["ana"], acknowledgedByUserId: null, acknowledgedAt: null, resolvedAt: null, canAcknowledge: true,
  incident: {id: "inc1", title: "Deployment to Production failed", severity: "high", status: "open", summary: null, externalUrl: null},
  cause: {label: "Deploy of acme/api@main (abc123def456) to Production by Ben"}, events: [],
  nextStep: {at: iso(0.1), userId: "ben", scheduleName: null},
};
const data = {
  canManage: false, me: "ana", pagingEnabled: true, now: now.toISOString(),
  members: [{id: "ana", name: "Ana Lee", email: "a@x.test"}, {id: "ben", name: "Ben Ode", email: "b@x.test"}],
  schedules: [
    {id: "s1", name: "Platform", timeZone: "UTC", shiftHours: 24, participantUserIds: ["ana", "ben"], canCover: true,
      now: {userId: "ana", source: "rotation", from: iso(-2), until: iso(22)}, rotation: {userId: "ana", from: iso(-2), until: iso(22)},
      next: [{userId: "ben", from: iso(22), until: iso(46)}], overrides: []},
    {id: "s2", name: "Database", timeZone: "UTC", shiftHours: 24, participantUserIds: ["ana", "ben"], canCover: true,
      now: {userId: "ben", source: "rotation", from: iso(-2), until: iso(22)}, rotation: {userId: "ben", from: iso(-2), until: iso(22)},
      next: [{userId: "ana", from: iso(22), until: iso(46)}], overrides: []},
  ],
  policies: [{id: "p1", name: "Prod", severities: ["high"], repeatTimes: 0, steps: []}],
  pages: [page], myPages: [page],
};

it("puts the page paging you first, with the cause, who it moves to and when, and acknowledges at once", async () => {
  m.read.mockResolvedValue({ok: true, data});
  let resolveAck: (v: unknown) => void = () => undefined;
  m.ack.mockReturnValue(new Promise(r => { resolveAck = r; }));
  render(createElement(OnCallView, {active: true, revision: 1}));
  const hero = await screen.findByRole("article", {name: "Deployment to Production failed"});
  expect(hero.textContent).toContain("You're being paged");
  expect(hero.textContent).toContain("Caused by: Deploy of acme/api@main (abc123def456) to Production by Ben");
  expect(hero.textContent).toMatch(/Moves to Ben Ode in \d:\d\d if nobody acknowledges/);
  expect(screen.getByRole("status").textContent).toMatch(/Live · updated/);
  fireEvent.click(screen.getByRole("button", {name: "Acknowledge"}));
  expect(m.ack).toHaveBeenCalledWith("pg1");
  // Shown as acknowledged before the server answers: the paging card is gone.
  await waitFor(() => expect(screen.queryByRole("article", {name: "Deployment to Production failed"})).toBeNull());
  resolveAck({ok: true, data: {}});
});

it("lets the person paged send it on now or hand it to someone by name", async () => {
  m.read.mockResolvedValue({ok: true, data: {...data, pages: [{...page, canEscalate: true, canReassign: true}], myPages: [{...page, canEscalate: true, canReassign: true}]}});
  m.escalate.mockResolvedValue({ok: true, data: {userIds: ["ben"]}});
  m.reassign.mockResolvedValue({ok: true, data: {}});
  render(createElement(OnCallView, {active: true, revision: 1}));
  const pass = await screen.findByRole("group", {name: "Can't take it?"});
  fireEvent.click(screen.getByRole("button", {name: "Escalate now"}));
  await waitFor(() => expect(m.escalate).toHaveBeenCalledWith("pg1"));
  expect(await screen.findByText(/Sent on to Ben Ode\. It still pages you until someone acknowledges\./)).toBeTruthy();
  // You can't hand a page to yourself: the list has everyone else.
  const select = screen.getByRole("combobox", {name: "Hand this page to someone"}) as HTMLSelectElement;
  expect([...select.options].map(o => o.textContent)).toEqual(["Hand to…", "Ben Ode"]);
  fireEvent.change(select, {target: {value: "ben"}});
  await waitFor(() => expect(m.reassign).toHaveBeenCalledWith("pg1", "ben"));
  expect(pass).toBeTruthy();
});

it("hides Escalate now on the last step", async () => {
  m.read.mockResolvedValue({ok: true, data: {...data, pages: [{...page, canEscalate: false, canReassign: true}], myPages: [{...page, canEscalate: false, canReassign: true}]}});
  render(createElement(OnCallView, {active: true, revision: 1}));
  await screen.findByRole("group", {name: "Can't take it?"});
  expect(screen.queryByRole("button", {name: "Escalate now"})).toBeNull();
});

it("draws each schedule as a strip and lets you cover someone else's shift in one click", async () => {
  m.read.mockResolvedValue({ok: true, data: {...data, pages: [], myPages: []}});
  m.cover.mockResolvedValue({ok: true, data: {id: "o1", replacedUserId: "ben", emailed: true}});
  render(createElement(OnCallView, {active: true, revision: 1}));
  const db = await screen.findByRole("article", {name: "Database on-call schedule"});
  expect(db.querySelector('[role="img"]')?.getAttribute("aria-label")).toMatch(/^Next 3 days: Ben Ode from .+; Ana Lee from /);
  // You can't cover the schedule you already hold.
  const platform = screen.getByRole("article", {name: "Platform on-call schedule"});
  expect(platform.querySelector('[aria-label="Cover Platform yourself"]')).toBeNull();
  fireEvent.click(screen.getByRole("group", {name: "Cover Database yourself"}).querySelector("button")!);
  await waitFor(() => expect(m.cover).toHaveBeenCalledWith("s2", expect.any(String)));
  expect(await screen.findByText(/You're on call for Database for the next 1 h\. Ben Ode won't be paged until then and was told by email\./)).toBeTruthy();
});
