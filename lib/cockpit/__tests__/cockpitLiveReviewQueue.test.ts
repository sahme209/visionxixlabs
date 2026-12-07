/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ usePathname: () => "/control", useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("next/image", () => ({ default: "img" }));
import { CockpitShell } from "@/components/cockpit/CockpitShell";
import { REVIEW_QUEUE_REFRESH_MS } from "@/components/cockpit/useLiveReviewQueue";

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const shell = () => createElement(CockpitShell, { email: "person@example.test", workspace: "Test", currentWorkspace: "ws_a", reviewQueue: { deployApprovals: 1 } }, "Page");
const tick = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };

it("re-reads the counts every minute so the bell and tabs never go stale", async () => {
  const fetchMock = vi.fn(async () => reply({ ok: true, data: { workspaceId: "ws_a", queue: { deployApprovals: 1, unexplainedChanges: 2 } } }));
  vi.stubGlobal("fetch", fetchMock);
  render(shell());
  expect(screen.getByLabelText("Waiting for review: 1")).toBeTruthy();
  await tick(REVIEW_QUEUE_REFRESH_MS);
  expect(fetchMock).toHaveBeenCalledWith("/api/control/review-queue", { cache: "no-store" });
  expect(screen.getByLabelText("Waiting for review: 3")).toBeTruthy();
  expect(within(screen.getByRole("navigation", { name: "Cockpit sections" })).getByRole("link", { name: /Changes, 2 waiting for review/ })).toBeTruthy();
});

it("refreshes when the tab comes back into view", async () => {
  const fetchMock = vi.fn(async () => reply({ ok: true, data: { workspaceId: "ws_a", queue: { deployApprovals: 0 } } }));
  vi.stubGlobal("fetch", fetchMock);
  render(shell());
  await act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Nothing waiting for review")).toBeTruthy();
});

it("keeps the last counts and says when a refresh failed, and ignores another workspace's reply", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(reply({ ok: true, data: { workspaceId: "ws_other", queue: { deployApprovals: 9 } } }))
    .mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", fetchMock);
  render(shell());
  await tick(REVIEW_QUEUE_REFRESH_MS);
  expect(screen.getByLabelText("Waiting for review: 1")).toBeTruthy();
  await tick(REVIEW_QUEUE_REFRESH_MS);
  expect(screen.getByLabelText("Waiting for review: 1")).toBeTruthy();
  expect(within(screen.getByRole("group", { name: "Waiting for review" })).getByRole("status").textContent).toMatch(/Couldn.t refresh\. These counts are from/);
});

it("does not poll when the counts were never readable", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(createElement(CockpitShell, { email: "person@example.test", currentWorkspace: "ws_a" }, "Page"));
  await tick(REVIEW_QUEUE_REFRESH_MS * 2);
  expect(fetchMock).not.toHaveBeenCalled();
});
