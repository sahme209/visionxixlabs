/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { RunnersPanel } from "@/components/cockpit/runners/RunnersPanel";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const job = (id: string, status: string, createdAt: string, prNumber: number | null = 7, ref = "refs/pull/7/merge") => ({
  id, owner: "acme", name: "app", commitSha: `${id}0000000000`, ref, prNumber, event: prNumber ? "pull_request" : "push", status, createdAt,
  claimedAt: createdAt, finishedAt: status === "running" ? null : createdAt, durationMs: 60_000, reason: status === "timed_out" ? "timed_out" : null,
  statusPosted: "posted", githubDurationMs: null, githubWorkflow: null,
});
const data = (jobs: unknown[]) => ({ ok: true, data: { canManage: true, canCancel: true, servers: [], jobs } });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };

it("puts failed tests that nothing newer has replaced first, with the next step on the row", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => reply(data([
    job("new", "failed", "2026-12-07T12:00:00Z"),
    job("fixed", "succeeded", "2026-12-07T11:00:00Z", null, "main"),
    job("old", "failed", "2026-12-07T10:00:00Z", null, "main"),
  ]))));
  render(createElement(RunnersPanel));
  await flush();
  const look = screen.getByRole("region", { name: "Tests that need a look" });
  const rows = within(look).getAllByRole("listitem");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.textContent).toMatch(/acme\/app #7.*Tests failed/);
  expect(within(look).getByRole("link", { name: "Read why acme/app #7 failed" }).getAttribute("href")).toBe("/control/runners/new");
  expect(within(look).getByRole("button", { name: "Run again" })).toBeTruthy();
});

it("shows no attention list when the newest run of every line passed", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => reply(data([job("b", "succeeded", "2026-12-07T12:00:00Z"), job("a", "failed", "2026-12-07T10:00:00Z")]))));
  render(createElement(RunnersPanel));
  await flush();
  expect(screen.queryByRole("region", { name: "Tests that need a look" })).toBeNull();
  expect(screen.getByText(/Updated just now/)).toBeTruthy();
});

it("says at once that the job is queuing, then confirms it", async () => {
  let release!: () => void;
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") { await new Promise<void>(r => { release = r; }); return reply({ ok: true }); }
    return reply(data([job("x", "failed", "2026-12-07T12:00:00Z")]));
  });
  vi.stubGlobal("fetch", fetchMock);
  render(createElement(RunnersPanel));
  await flush();
  const look = screen.getByRole("region", { name: "Tests that need a look" });
  fireEvent.click(within(look).getByRole("button", { name: "Run again" }));
  await flush();
  expect(within(look).getByRole("button", { name: "Queuing…" }).hasAttribute("disabled")).toBe(true);
  release();
  await flush();
  expect(screen.getAllByRole("status").some(node => /Queued again/.test(node.textContent ?? ""))).toBe(true);
});

it("keeps the last results and says when a refresh failed", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(reply(data([job("x", "succeeded", "2026-12-07T12:00:00Z")])))
    .mockResolvedValueOnce(reply({ ok: false }, 503));
  vi.stubGlobal("fetch", fetchMock);
  render(createElement(RunnersPanel));
  await flush();
  await act(async () => { vi.advanceTimersByTime(10_000); });
  await flush();
  expect(screen.getByText(/Couldn.t refresh\. These results are from/)).toBeTruthy();
  expect(screen.getByRole("region", { name: "Test jobs" }).textContent).toMatch(/acme\/app #7/);
});
