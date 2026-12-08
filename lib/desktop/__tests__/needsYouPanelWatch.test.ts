/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, expect, it, vi} from "vitest";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";

const m = vi.hoisted(() => ({open: vi.fn()}));
vi.mock("../../../desktop/src/lib/cockpitLinks", () => ({openCockpitPage: m.open}));

import {NeedsYouPanel} from "../../../desktop/src/components/deploy/NeedsYouPanel";
import type {WatchAttention} from "../../../desktop/src/lib/desktopClient";

const NOW = Date.parse("2030-01-02T12:00:00Z");
const service = (over: Partial<WatchAttention> = {}): WatchAttention => ({serviceId: "svc1", service: "Checkout", environment: "Production", repositoryFullName: "acme/app", verdict: "failing",
  reasons: ["3 of 4 check runs failed"], release: {executionId: "e9", commitSha: "abcdef1234567890", liveSince: "2030-01-02T11:00:00Z"}, previous: {commitSha: "1234567aaaa"}, outcome: null, checkedAt: "2030-01-02T12:00:00Z", ...over});
const base = {executions: [], onOpenRun: vi.fn(), now: NOW};
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("puts an unhealthy live release in Needs you with its reason and a two-step roll back", async () => {
  const onRollBack = vi.fn().mockResolvedValue({ok: true, outcome: "rollback_waiting_approval", detail: "deploy_approval_required"});
  render(createElement(NeedsYouPanel, {...base, watch: [service()], onRollBack}));
  expect(screen.getByRole("heading", {name: /Needs you 1/})).toBeTruthy();
  expect(screen.getByText("Checkout in Production is failing")).toBeTruthy();
  expect(screen.getByText("3 of 4 check runs failed · went live 1 hour ago")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "Roll Checkout back to 1234567"}));
  expect(onRollBack).not.toHaveBeenCalled();
  screen.getByRole("button", {name: "Not now"});
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Yes, roll back"})); });
  expect(onRollBack).toHaveBeenCalledExactlyOnceWith("svc1");
  expect(screen.getByRole("status").textContent).toBe("Rollback asked for. It waits for an approval, like any deploy.");
  expect(screen.queryByRole("button", {name: /Roll Checkout back/})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Look closer in Watch ↗"}));
  expect(m.open).toHaveBeenCalledExactlyOnceWith("/control/watch#watch-svc1");
});

it("says a refusal plainly, shows a rollback already under way, and offers no roll back without deploy rights or an earlier release", async () => {
  const onRollBack = vi.fn().mockResolvedValue({ok: false, error: "already_rolling_back"});
  const view = render(createElement(NeedsYouPanel, {...base, watch: [service()], onRollBack}));
  fireEvent.click(screen.getByRole("button", {name: /Roll Checkout back/}));
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Yes, roll back"})); });
  expect(screen.getByRole("status").textContent).toBe("A rollback of this release is already under way");
  view.rerender(createElement(NeedsYouPanel, {...base, watch: [service({serviceId: "svc2", outcome: "rollback_started"})], onRollBack}));
  expect(screen.getByText("Rollback started")).toBeTruthy();
  view.rerender(createElement(NeedsYouPanel, {...base, watch: [service({serviceId: "svc3", verdict: "degraded"}), service({serviceId: "svc4", service: "Search", previous: null})]}));
  expect(screen.getByText("Checkout in Production is degraded")).toBeTruthy();
  expect(screen.queryByRole("button", {name: /Roll .* back/})).toBeNull();
  expect(screen.getAllByRole("button", {name: "Look closer in Watch ↗"})).toHaveLength(2);
});

it("stays hidden when nothing needs you", () => {
  const view = render(createElement(NeedsYouPanel, {...base, watch: []}));
  expect(view.container.innerHTML).toBe("");
});
