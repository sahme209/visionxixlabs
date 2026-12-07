/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
const io = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/control", useRouter: () => ({ refresh: io.refresh }) }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("next/image", () => ({ default: "img" }));
import { CockpitShell } from "@/components/cockpit/CockpitShell";
import { cockpitCommands } from "@/components/cockpit/CockpitCommandMenu";
import { ChangesPanel } from "@/components/cockpit/ChangesPanel";
import { reviewCountsByHref, reviewQueueItems } from "@/lib/cockpit/reviewQueueItems";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ""; vi.clearAllMocks(); });

it("lists production changes nobody approved first and leads to the Changes page", () => {
  const items = reviewQueueItems({ unexplainedChanges: 2, deployApprovals: 1, policyChanges: 1 });
  expect(items[0]).toMatchObject({ key: "unexplainedChanges", count: 2, href: "/control/changes", label: "2 production changes nobody approved" });
  expect(reviewQueueItems({ unexplainedChanges: 1 })[0].label).toBe("1 production change nobody approved");
  expect(reviewQueueItems({ unexplainedChanges: 0 })).toEqual([]);
  expect(reviewCountsByHref(items)).toEqual({ "/control/changes": 2, "/control/governance": 2 });
});

it("shows the count on the tab that settles it and in the bell, and none when unread", () => {
  render(createElement(CockpitShell, { email: "person@example.test", workspace: "Test", reviewQueue: { unexplainedChanges: 3, deployApprovals: 1 } }, "Page"));
  const tabs = within(screen.getByRole("navigation", { name: "Cockpit sections" }));
  expect(tabs.getByRole("link", { name: /Changes, 3 waiting for review/ }).getAttribute("href")).toBe("/control/changes");
  expect(tabs.getByRole("link", { name: /Governance, 1 waiting for review/ })).toBeTruthy();
  expect(screen.getByLabelText("Waiting for review: 4")).toBeTruthy();
  const bell = within(screen.getByRole("group", { name: "Waiting for review" }));
  const rows = bell.getAllByRole("link");
  expect(rows[0].textContent).toContain("3 production changes nobody approved");
  expect(rows[0].getAttribute("href")).toBe("/control/changes");
  cleanup();
  // A failed read never turns into a "0" on the tab.
  render(createElement(CockpitShell, { email: "person@example.test", reviewQueue: { unexplainedChanges: undefined } }, "Page"));
  expect(within(screen.getByRole("navigation", { name: "Cockpit sections" })).getByRole("link", { name: "Changes" })).toBeTruthy();
});

it("⌘K Needs you opens the first change waiting for a review, findable by plain words", () => {
  const commands = cockpitCommands(reviewQueueItems({ unexplainedChanges: 1 }));
  const hit = commands.find(c => c.key === "review-unexplainedChanges");
  expect(hit).toMatchObject({ group: "Needs you", href: "/control/changes#review" });
  expect(hit && "keywords" in hit ? hit.keywords : "").toMatch(/cloud console/);
});

it("lands on the first unreviewed change from #review and refreshes the counts after a review", async () => {
  const observed = (id: string, extra: object) => ({ id, provider: "aws_cloudtrail", environment: "prod", actor: "alice", action: "PutRule", resource: "sg-1", occurredAt: "2026-12-06T08:00:00Z", explained: false, explainedBy: null, reason: "No deploy", acknowledgedNote: null, acknowledgedAt: null, ...extra });
  const data = { canAcknowledge: true, counts: { unexplained30d: 2, observed30d: 2, halted30d: 0, blocked30d: 0, watchedEnvironments: 1 }, watches: [], changes: [], observed: [observed("a", { acknowledgedAt: "2026-12-06T09:00:00Z", acknowledgedNote: "ok" }), observed("b", {})] };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === "POST" ? { ok: true } : { ok: true, data })));
  vi.stubGlobal("fetch", fetchMock);
  window.location.hash = "#review";
  render(createElement(ChangesPanel));
  await waitFor(() => expect(document.activeElement?.closest("li")?.id).toBe("observed-b"));
  (document.activeElement as HTMLInputElement).closest("form")!.requestSubmit();
  await waitFor(() => expect(io.refresh).toHaveBeenCalledTimes(1));
});
