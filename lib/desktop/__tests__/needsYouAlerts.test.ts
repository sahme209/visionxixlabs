/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {act, cleanup, render} from "@testing-library/react";

const m = vi.hoisted(() => ({notify: vi.fn()}));
vi.mock("../../../desktop/src/lib/notifications", () => ({notifyResult: m.notify}));

import {alertsFor, readNeedsYouAlertsEnabled, useNeedsYouAlerts, writeNeedsYouAlertsEnabled} from "../../../desktop/src/lib/needsYouAlerts";
import type {NeedsYouCounts} from "../../../desktop/src/lib/needsYouCounts";
import type {NavigationIntent} from "../../../desktop/src/lib/navigationIntent";

let background = true;
beforeEach(() => {
  background = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => !background);
  m.notify.mockResolvedValue("requested");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); m.notify.mockReset(); try { localStorage.clear(); } catch { /* jsdom */ } });

function Probe({counts, onOpen}: {counts: NeedsYouCounts; onOpen: (intent: NavigationIntent) => void}) {
  useNeedsYouAlerts(counts, "ws:u1", onOpen);
  return null;
}
const approval = {id: "approval:a1", kind: "approval" as const, title: "Approve a deploy of acme/app"};
const failed = {id: "run:r1", kind: "failed_run" as const, title: "Deploy of acme/app@main failed"};

it("treats the first read as a baseline and alerts only for new approvals and failed deploys", async () => {
  const onOpen = vi.fn();
  const view = render(createElement(Probe, {counts: {approvals: 1, failedRuns: 0, items: [approval]}, onOpen}));
  expect(m.notify).not.toHaveBeenCalled();
  await act(async () => { view.rerender(createElement(Probe, {counts: {approvals: 1, failedRuns: 1, items: [approval, failed]}, onOpen})); });
  expect(m.notify).toHaveBeenCalledExactlyOnceWith({title: "Deploy failed", body: "Deploy of acme/app@main failed"});
  // Returning to the app opens what the alert was about.
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({view: "deployment-requests", filter: "failed_runs"});
});

it("stays quiet while the app is in front, and when switched off", async () => {
  const onOpen = vi.fn();
  const view = render(createElement(Probe, {counts: {approvals: 0, items: []}, onOpen}));
  background = false;
  await act(async () => { view.rerender(createElement(Probe, {counts: {approvals: 1, items: [approval]}, onOpen})); });
  expect(m.notify).not.toHaveBeenCalled();
  background = true;
  writeNeedsYouAlertsEnabled(false);
  expect(readNeedsYouAlertsEnabled()).toBe(false);
  await act(async () => { view.rerender(createElement(Probe, {counts: {approvals: 2, items: [approval, {...approval, id: "approval:a2"}]}, onOpen})); });
  expect(m.notify).not.toHaveBeenCalled();
});

it("waits for a successful read before taking the baseline", async () => {
  const view = render(createElement(Probe, {counts: {items: []}, onOpen: vi.fn()}));
  await act(async () => { view.rerender(createElement(Probe, {counts: {approvals: 1, items: [approval]}, onOpen: vi.fn()})); });
  expect(m.notify).not.toHaveBeenCalled();
});

it("groups several new items into one banner per kind and never alerts for tickets", () => {
  const alerts = alertsFor([approval, {...approval, id: "approval:a2", title: "Second"}, {id: "ticket:i1", kind: "ticket", title: "Checkout down"}]);
  expect(alerts).toEqual([{title: "2 approvals waiting on you", body: "Approve a deploy of acme/app · Second", intent: {view: "deployment-requests", filter: "approvals_waiting"}}]);
});

it("alerts for a production change nobody approved and opens the Changes tab on To review", () => {
  const alerts = alertsFor([{id: "change:c1", kind: "change", title: "ana changed sg-1 in prod"}]);
  expect(alerts).toEqual([{title: "Production change nobody approved", body: "ana changed sg-1 in prod", intent: {view: "changes", filter: "review"}}]);
});

it("alerts first, and urgently, when a live release looks unhealthy, and opens Deployments", () => {
  const watch = {id: "watch:svc1:e9", kind: "watch" as const, title: "Checkout in Production is failing", detail: "3 of 4 check runs failed"};
  const alerts = alertsFor([approval, watch]);
  expect(alerts[0]).toEqual({title: "A live release looks unhealthy", body: "Checkout in Production is failing · 3 of 4 check runs failed", intent: {view: "deployment-requests", filter: "runs"}, urgent: true});
  expect(alerts[1].title).toBe("Approval waiting on you");
});

it("a production guard gap alerts from the background and opens On-call or Deploy by what is missing", async () => {
  const { guardIntent } = await import("../../../desktop/src/lib/needsYouAlerts");
  const gap = {id: "guard:p1:someone_on_call", kind: "guard" as const, title: "Production guard is holding every deploy to Production", detail: "No on-call rotation has anyone on it."};
  const [alert] = alertsFor([gap]);
  expect(alert).toEqual({title: "Production guard is holding deploys", body: `${gap.title} · ${gap.detail}`, intent: {view: "tickets", filter: "on_call"}});
  expect(guardIntent("guard:p1:watched+someone_on_call")).toEqual({view: "deployment-requests", filter: "deploy"});
});

it("an on-call coverage gap alerts once and opens On-call", () => {
  const item = {id: "coverage:nobody:2030-01-04T12:00:00Z:1", kind: "coverage" as const, title: "A critical or high page would reach nobody in 2 days", detail: "line"};
  expect(alertsFor([item])).toEqual([{title: "On-call has a gap ahead", body: item.title, intent: {view: "tickets", filter: "on_call"}}]);
});
