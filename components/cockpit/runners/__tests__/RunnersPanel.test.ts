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

it("marks flaky passes, counts them, and stops offering Run again after five attempts", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => reply(data([
    { ...job("f", "succeeded", "2026-12-07T12:00:00Z"), attempt: 2, flaky: { label: "Flaky: passed on attempt 2 after attempt 1 failed on the same commit", failedStep: "Test" } },
    { ...job("l", "failed", "2026-12-07T11:00:00Z", null, "main"), attempt: 5 },
  ]))));
  render(createElement(RunnersPanel));
  await flush();
  const jobs = screen.getByRole("region", { name: "Test jobs" });
  expect(jobs.textContent).toMatch(/1 flaky/);
  expect(jobs.textContent).toMatch(/Flaky: passed on attempt 2 after attempt 1 failed on the same commit, first in “Test”/);
  const look = screen.getByRole("region", { name: "Tests that need a look" });
  expect(within(look).getByRole("link", { name: /Read why acme\/app main failed/ })).toBeTruthy();
  expect(within(look).queryByRole("button", { name: "Run again" })).toBeNull();
});

it("lists the repositories and steps that flaked in the last 30 days, and says when it couldn't read them", async () => {
  const report = { windowDays: 30, flakyPasses: 3, finishedCommits: 40, capped: false, repos: [
    { repository: "acme/app", flakyPasses: 3, finishedCommits: 30, steps: [{ step: "Test", flakyPasses: 2, lastAt: "2026-12-07T10:00:00Z", lastCommit: "abc1234" }, { step: null, flakyPasses: 1, lastAt: null, lastCommit: "def5678" }] },
    { repository: "acme/quiet", flakyPasses: 0, finishedCommits: 10, steps: [] },
  ] };
  const fetch = vi.fn(async () => reply({ ok: true, data: { ...data([]).data, flakyReport: report } }));
  vi.stubGlobal("fetch", fetch);
  render(createElement(RunnersPanel));
  await flush();
  const region = screen.getByRole("region", { name: "Flaky tests" });
  expect(region.textContent).toMatch(/3 of 40 tested commits passed only after a failed attempt, last 30 days/);
  expect(within(region).queryByText("acme/quiet")).toBeNull();
  const steps = within(region).getByRole("list", { name: "Flaky steps in acme/app" });
  expect(steps.textContent).toMatch(/Test 2.*abc1234/);
  expect(steps.textContent).toMatch(/Unnamed step 1/);
  cleanup();
  vi.stubGlobal("fetch", vi.fn(async () => reply({ ok: true, data: { ...data([]).data, flakyReport: null } })));
  render(createElement(RunnersPanel));
  await flush();
  expect(screen.queryByRole("region", { name: "Flaky tests" })).toBeNull();
  expect(screen.getByText(/Couldn't read flaky tests for the last 30 days/)).toBeTruthy();
});

it("lists steps that got slower with the added time per run, and says when step times couldn't be read", async () => {
  const slowSteps = { windowDays: 30, capped: false, measuredSteps: 6, steps: [{ repository: "acme/app", step: "Test", usualMs: 170_000, recentMs: 250_000, addedMs: 80_000, ratio: 1.47, sinceCommit: "abc1234", runs: 17 }] };
  vi.stubGlobal("fetch", vi.fn(async () => reply({ ok: true, data: { ...data([]).data, slowSteps } })));
  render(createElement(RunnersPanel));
  await flush();
  const region = screen.getByRole("region", { name: "Steps that got slower" });
  expect(region.textContent).toMatch(/1 of 6 measured steps, passing runs of the last 30 days/);
  expect(region.textContent).toMatch(/acme\/app · since abc1234/);
  expect(region.textContent).toContain("“Test” now takes 4m 10s, up from 2m 50s (median of the last 5 passing runs against the 12 before).");
  expect(region.textContent).toContain("+1m 20s a run");
  cleanup();
  vi.stubGlobal("fetch", vi.fn(async () => reply({ ok: true, data: { ...data([]).data, slowSteps: null } })));
  render(createElement(RunnersPanel));
  await flush();
  expect(screen.queryByRole("region", { name: "Steps that got slower" })).toBeNull();
  expect(screen.getByText(/Couldn't read step times for the last 30 days/)).toBeTruthy();
});
