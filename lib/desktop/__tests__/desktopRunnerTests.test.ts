/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ read: vi.fn(), cancel: vi.fn(), rerun: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { readRunnerTestJob: m.read, cancelRunnerTestJob: m.cancel, rerunRunnerTestJob: m.rerun } }));
import { RunnerTestResult } from "../../../desktop/src/components/pulls/RunnerTestResult";

const sha = "b".repeat(40);
const job = (over: Record<string, unknown> = {}) => ({
  id: "job1", owner: "acme", name: "web", commitSha: sha, ref: "refs/pull/7/head", prNumber: 7, event: "pull_request", status: "failed",
  pipelineSteps: ["Install", "Lint", "Test"], steps: [{ name: "Install", status: "succeeded", durationMs: 42_000 }, { name: "Lint", status: "failed", durationMs: 3_000 }],
  logTail: "Lint: 2 errors", createdAt: "2026-12-06T10:00:00Z", claimedAt: "2026-12-06T10:00:05Z", finishedAt: "2026-12-06T10:00:50Z",
  durationMs: 50_000, exitCode: 1, reason: null, statusPosted: "posted", githubDurationMs: null, githubWorkflow: null, cancelRequested: false, ...over,
});
const show = () => render(createElement(RunnerTestResult, { repository: "acme/web", commitSha: sha }));
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

it("shows a failed run with its steps and opens the log, so the reason is right there", async () => {
  m.read.mockResolvedValue({ ok: true, data: job() });
  show();
  expect(await screen.findByText("Failed")).toBeTruthy();
  expect(m.read).toHaveBeenCalledWith("acme/web", sha);
  const steps = screen.getByRole("list", { name: "Test steps" });
  expect(steps.textContent).toMatch(/Install.*passed · 42s/);
  expect(steps.textContent).toMatch(/Lint.*failed/);
  expect(steps.textContent).toMatch(/Test.*not started/);
  expect(screen.getByLabelText("Test log (last 200 KB)").textContent).toBe("Lint: 2 errors");
  fireEvent.click(screen.getByRole("button", { name: "Hide log" }));
  expect(screen.queryByLabelText("Test log (last 200 KB)")).toBeNull();
  expect(screen.queryByRole("button", { name: "Stop tests" })).toBeNull();
});

it("keeps a passing run's log closed and shows the GitHub comparison", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ status: "succeeded", steps: [], githubDurationMs: 200_000 }) });
  show();
  expect(await screen.findByText("Passed")).toBeTruthy();
  expect(screen.getByText(/faster than GitHub/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show log" })).toBeTruthy();
});

it("renders nothing when V19 Runner hasn't tested the commit", async () => {
  m.read.mockResolvedValue({ ok: true, data: null });
  const { container } = show();
  await waitFor(() => expect(m.read).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("offers Try again when the results can't be read", async () => {
  m.read.mockResolvedValueOnce({ ok: false, error: "ci_unavailable" }).mockResolvedValueOnce({ ok: true, data: job() });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Failed")).toBeTruthy();
});

it("stops running tests, and says plainly when the role can't", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ status: "running", finishedAt: null, durationMs: null }) });
  m.cancel.mockResolvedValueOnce({ ok: false, error: "forbidden_role" }).mockResolvedValueOnce({ ok: true, data: {} });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Stop tests" }));
  expect(await screen.findByText(/Your role can't stop tests/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop tests" }));
  await waitFor(() => expect(m.cancel).toHaveBeenCalledTimes(2));
  expect(m.cancel).toHaveBeenCalledWith("job1");
  await waitFor(() => expect(m.read).toHaveBeenCalledTimes(2));
});

it("names the runner's tests in plain words for pull request lists, nothing when untested", async () => {
  const { runnerTestsBadge } = await import("../../ci/ciKernel");
  expect(runnerTestsBadge("failed")).toEqual({ label: "Tests failed", tone: "red" });
  expect(runnerTestsBadge("succeeded")).toEqual({ label: "Tests passed", tone: "green" });
  expect(runnerTestsBadge("running")?.tone).toBe("blue");
  expect(runnerTestsBadge(null)).toBeNull();
  expect(runnerTestsBadge("something_new")).toBeNull();
});

it("runs failed tests again and says plainly when nothing would pick them up", async () => {
  m.read.mockResolvedValueOnce({ ok: true, data: job() }).mockResolvedValue({ ok: true, data: job({ status: "queued", steps: null, logTail: null, claimedAt: null, finishedAt: null, durationMs: null }) });
  m.rerun.mockResolvedValueOnce({ ok: false, error: "no_runner" }).mockResolvedValueOnce({ ok: true, data: {} });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Run tests again" }));
  expect(await screen.findByText(/No server takes this job/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Run tests again" }));
  expect(await screen.findByText("Waiting for a runner")).toBeTruthy();
  expect(m.rerun).toHaveBeenCalledWith("job1");
  expect(screen.queryByRole("button", { name: "Run tests again" })).toBeNull();
});

it("doesn't offer Run tests again on a passed run or one a newer commit replaced", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ status: "cancelled", reason: "superseded_by_newer_commit" }) });
  show();
  expect(await screen.findByText("Cancelled")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Run tests again" })).toBeNull();
});

it("calls a pass after a failure on the same commit flaky and keeps the earlier attempt's log", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ status: "succeeded", attempt: 2, steps: [],
    attempts: [{ attempt: 1, status: "failed", reason: null, exitCode: 1, durationMs: 40_000, finishedAt: "2026-12-06T09:00:00Z", failedStep: "Test", logTail: "expected 2, got 3", rerunBy: "u1" }],
    flaky: { label: "Flaky: passed on attempt 2 after attempt 1 failed on the same commit", failedStep: "Test" } }) });
  show();
  expect(await screen.findByText(/Flaky: passed on attempt 2 after attempt 1 failed/)).toBeTruthy();
  expect(screen.getByText(/first in “Test”/)).toBeTruthy();
  expect(screen.getByText(/attempt 2 of 5/)).toBeTruthy();
  const earlier = screen.getByRole("list", { name: "Earlier attempts" });
  expect(earlier.textContent).toMatch(/Attempt 1: Failed at “Test” · 40s · exit code 1/);
  expect(screen.getByLabelText("Attempt 1 log end").textContent).toBe("expected 2, got 3");
});

it("stops offering Run tests again after five attempts on one commit", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ attempt: 5 }) });
  show();
  expect(await screen.findByText(/Tested 5 times on this commit/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Run tests again" })).toBeNull();
});

it("says when the failing step is a known flaky one in this repository", async () => {
  const line = "“Lint” has flaked 3 times in this repository in the last 30 days (failed, then passed on the same commit). Another try may pass, but it won't fix the test.";
  m.read.mockResolvedValue({ ok: true, data: job({ stepHistory: { step: "Lint", flakes: 3, windowDays: 30, line } }) });
  show();
  expect(await screen.findByText(line)).toBeTruthy();
});

it("lists steps that took clearly longer than usual in this repository", async () => {
  const line = "“Install” took 5m here. It usually takes 42s in this repository (median of the last 8 passing runs).";
  m.read.mockResolvedValue({ ok: true, data: job({ status: "succeeded", slowSteps: [{ step: "Install", durationMs: 300_000, usualMs: 42_000, line }] }) });
  show();
  expect((await screen.findByRole("list", { name: "Steps slower than usual" })).textContent).toBe(line);
});

it("names the failing tests above the steps, and says how many more the log has", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ status: "failed", failedTests: { tests: [{ name: "adds tax", file: "src/cart.test.ts" }, { name: null, file: "src/broken.test.ts" }], more: 3, partial: false, summary: "The log names 4 failing tests and 1 file that didn't run.", attempt: null } }) });
  show();
  const list = await screen.findByRole("list", { name: "Failing tests" });
  expect(list.textContent).toBe("adds tax · src/cart.test.tssrc/broken.test.ts didn't run");
  expect(screen.getByText("The log names 4 failing tests and 1 file that didn't run.")).toBeTruthy();
  expect(screen.getByText("And 3 more in the log.")).toBeTruthy();
});

it("says which attempt the flaky tests failed in, and shows no list when the log names none", async () => {
  m.read.mockResolvedValue({ ok: true, data: job({ status: "succeeded", failedTests: { tests: [{ name: "retries", file: null }], more: 0, partial: true, summary: "The log names 1 failing test. V19 keeps the last 16 KB of the log, so there may be more.", attempt: 1 } }) });
  show();
  expect(await screen.findByText(/^Attempt 1 failed in these tests\. The log names 1 failing test\./)).toBeTruthy();
});
