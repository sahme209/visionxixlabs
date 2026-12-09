/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RunnerDeploys, type RunnerDeploy } from "@/components/cockpit/runners/RunnerDeploys";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const deploy = (id: string, over: Partial<RunnerDeploy>): RunnerDeploy => ({
  id, executionId: `ex_${id}`, repository: "acme/web", environmentName: "Production", commitSha: "abcdef1234567", status: "succeeded",
  reason: null, failedStep: null, rollbackOf: null, createdAt: minutesAgo(30), finishedAt: minutesAgo(25), durationMs: 60_000, skippedVariables: [], steps: [], ...over,
});
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };

it("puts the fresh failure first, opens its log, and offers why it failed on the row", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { log: "== Build\nok\n== Migrate\nboom" } })));
  vi.stubGlobal("fetch", fetchMock);
  render(createElement(RunnerDeploys, {
    canCancel: true, onChanged: () => undefined,
    deploys: [
      deploy("dpl_okokokokok", { createdAt: minutesAgo(5), finishedAt: minutesAgo(4) }),
      deploy("dpl_failfailfa", { status: "failed", failedStep: "Migrate", steps: [{ name: "Build", status: "succeeded" }, { name: "Migrate", status: "failed" }] }),
    ],
  }));
  await flush();
  const items = screen.getAllByRole("listitem").filter((li) => li.className.includes("cockpit-job-row"));
  expect(items[0]!.textContent).toContain("failed at “Migrate”. Nothing after it ran.");
  expect(screen.getByText(/1 went wrong in the last day/)).toBeTruthy();
  expect(screen.getByLabelText("Deploy log").textContent).toContain("boom");
  expect(screen.getByRole("button", { name: "Hide log" })).toBeTruthy();
});

it("offers Stop and Watch the log on a running deploy and says what Stop does", async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(String(init?.body).includes("cancel_deploy") ? { ok: true } : { ok: true, data: { log: "" } })));
  vi.stubGlobal("fetch", fetchMock);
  const onChanged = vi.fn();
  render(createElement(RunnerDeploys, { canCancel: true, onChanged, deploys: [deploy("dpl_runrunrunr", { status: "running", finishedAt: null, steps: [{ name: "Build", status: "succeeded" }, { name: "Push", status: "running" }] })] }));
  await flush();
  expect(screen.getByText(/is running “Push”/)).toBeTruthy();
  expect(screen.getByText(/1 of 2 steps done/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await flush();
  expect(onChanged).toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toContain("Steps already run are not undone");
});

it("says plainly when deploys can't be read, never an empty list", () => {
  render(createElement(RunnerDeploys, { canCancel: false, onChanged: () => undefined, deploys: null }));
  expect(screen.getByText(/Deploys couldn.t be read right now/)).toBeTruthy();
});
