// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { V19BatchPanel, type V19BatchApi } from "../V19BatchPanel";

afterEach(() => cleanup());

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const flow = { id: "f1", name: "nightly-ledger", status: "active", version: 2, schedule: "0 2 * * *", taskCount: 2, slaMinutes: 90, nextRunAt: iso(-3_600_000), serverId: "s1", pendingChangeId: null,
  definition: { name: "nightly-ledger", serverId: "s1", environmentId: null, schedule: "0 2 * * *", image: "python:3.12-slim", slaMinutes: 90, maxActiveRuns: 1, env: {}, tasks: [
    { name: "extract", command: "python extract.py", dependsOn: [], retries: 0, retryDelaySeconds: 60, timeoutMinutes: 30 },
    { name: "load", command: "python load.py", dependsOn: ["extract"], retries: 0, retryDelaySeconds: 60, timeoutMinutes: 30 },
  ] },
  recentRuns: [{ id: "r1", status: "failed", trigger: "schedule", logicalDate: iso(600_000), slaMissed: false, startedAt: iso(600_000), finishedAt: iso(540_000) }] };
const overview = (needsYou: unknown[]) => ({ canAdminister: true, canOperate: true, userId: "u1", servers: [{ id: "s1", name: "box", online: true }], environments: [], flows: [flow], pendingChanges: [], needsYou });

function api(needsYou: unknown[]) {
  const act = vi.fn(async (body: Record<string, unknown>) => (body.action === "retry" ? { ok: true as const, data: { runId: "r2", rerun: ["load"], carried: ["extract"] } } : body.action === "missed" ? { ok: true as const, data: { runIds: ["r3", "r4", "r5"], left: 0 } } : { ok: false as const, error: "invalid_payload" }));
  const read = vi.fn(async (q: string) => {
    if (q === "") return { ok: true as const, data: overview(needsYou) };
    if (q.startsWith("flow=")) return { ok: true as const, data: { flow: { id: "f1", definitionDigest: "d" }, runs: [{ ...flow.recentRuns[0], version: 2, createdAt: iso(600_000) }], changes: [] } };
    return { ok: true as const, data: { run: { id: "r2", status: "running", trigger: "retry", logicalDate: iso(0), retryOfRunId: "r1", retryForDate: iso(600_000), slaMissed: false, startedAt: iso(5_000), finishedAt: null, createdAt: iso(5_000) }, tasks: [
      { id: "t1", taskName: "extract", status: "succeeded", attempt: 0, exitCode: null, logTail: "##v19 succeeded in run r1; carried over, not run again\n", attempts: [], notBefore: null },
      { id: "t2", taskName: "load", status: "running", attempt: 1, exitCode: null, logTail: "", attempts: [], notBefore: null, startedAt: iso(4_000) },
    ] } };
  });
  return { surface: "desktop" as const, read, act } as unknown as V19BatchApi & { act: typeof act };
}

it("puts a failure first with Retry right there, and opens the retry run after", async () => {
  const a = api([{ kind: "failed", flowId: "f1", flowName: "nightly-ledger", runId: "r1", since: iso(540_000) }]);
  render(createElement(V19BatchPanel, { api: a }));
  const needs = await screen.findByRole("region", { name: /Needs you/ });
  expect(needs.textContent).toMatch(/nightly-ledger failed 9 min ago/);
  fireEvent.click(screen.getByRole("button", { name: "Retry failed tasks" }));
  await waitFor(() => expect(a.act).toHaveBeenCalledWith({ action: "retry", runId: "r1" }));
  expect(await screen.findByText(/Tasks that already succeeded are not run again/)).toBeTruthy();
  expect(await screen.findByText(/carried over/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "retry of an earlier run" })).toBeTruthy();
});

it("says all clear when nothing needs a person", async () => {
  render(createElement(V19BatchPanel, { api: api([]) }));
  expect(await screen.findByText("All clear. Nothing needs you right now.")).toBeTruthy();
});

it("leaves my own change out: someone else approves it", async () => {
  render(createElement(V19BatchPanel, { api: api([{ kind: "approval", flowId: "f1", flowName: "nightly-ledger", changeId: "c1", since: iso(60_000), mine: true }]) }));
  expect(await screen.findByText("All clear. Nothing needs you right now.")).toBeTruthy();
});

it("lists missed schedule times with Run them and Leave them", async () => {
  const a = api([{ kind: "missed_runs", flowId: "f1", flowName: "nightly-ledger", since: "2027-01-04T02:00:00.000Z", missed: { from: "2027-01-02T02:00:00.000Z", to: "2027-01-04T02:00:00.000Z", count: 3, atLeast: false } }]);
  render(createElement(V19BatchPanel, { api: a }));
  const needs = await screen.findByRole("region", { name: /Needs you/ });
  expect(needs.textContent).toMatch(/nightly-ledger missed 3 schedule times \(2027-01-02 02:00 to 2027-01-04 02:00 UTC\)/);
  expect(screen.getByRole("button", { name: "Leave them" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Run them" }));
  await waitFor(() => expect(a.act).toHaveBeenCalledWith({ action: "missed", flowId: "f1", decision: "run" }));
  expect(await screen.findByText(/as backfill runs \(no SLA\)/)).toBeTruthy();
});
