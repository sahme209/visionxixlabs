/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const m = vi.hoisted(() => ({ conn: vi.fn(), jobs: vi.fn(), runs: vi.fn(), action: vi.fn(), evidence: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { batchConnection: m.conn, batchJobs: m.jobs, batchRuns: m.runs, batchAction: m.action, batchEvidence: m.evidence } }));
import { BatchSchedulersPanel } from "../../../desktop/src/components/BatchSchedulersPanel";

const job = { id: "nightly-settlement", name: "nightly-settlement", paused: false, canTrigger: true, canPause: true, detail: "Schedule 0 3 * * *" };
beforeEach(() => {
  vi.resetAllMocks();
  m.conn.mockImplementation(async (provider: string) => ({ ok: true, data: provider === "kubernetes_cronjobs" ? { provider, connected: true, status: "active", authority: "governed_actions" } : { provider, connected: false, status: "not_connected", authority: "observation_only" } }));
  m.jobs.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", jobs: [job], actionsEnabled: true, observedAt: "" } });
  m.runs.mockResolvedValue({ ok: true, data: { runs: [{ id: "nightly-settlement-v19-1", state: "Complete", normalized: "succeeded", startedAt: "2026-12-06T03:00:00Z", endedAt: null }] } });
  m.evidence.mockResolvedValue({ ok: true, data: { entries: [{ id: "c1", at: "2026-12-06T12:00:00Z", provider: "databricks", providerLabel: "Databricks Jobs", jobId: "12", action: "pause", reason: "Quarter close freeze", actor: "Dana", status: "completed", runId: null, errorCode: null }] } });
});
afterEach(cleanup);

describe("Batches → Other schedulers", () => {
  it("shows only connected schedulers, their jobs, runs and recent actions", async () => {
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByText("nightly-settlement")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Scheduler" })).getAllByRole("button")).toHaveLength(1);
    expect(await screen.findByText(/Quarter close freeze/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^nightly-settlement/ }));
    expect(await screen.findByText("Complete")).toBeTruthy();
    expect(m.runs).toHaveBeenCalledWith("kubernetes_cronjobs", "nightly-settlement");
  });

  it("needs a reason before an action and sends it with the job", async () => {
    m.action.mockResolvedValue({ ok: true, data: { correlationId: "c2", paused: true } });
    render(createElement(BatchSchedulersPanel));
    fireEvent.click(await screen.findByRole("button", { name: /Suspend/ }));
    const dialog = within(screen.getByRole("alertdialog"));
    const confirm = dialog.getByRole("button", { name: "Suspend" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText(/Reason/), { target: { value: "Upstream feed late" } });
    fireEvent.click(confirm);
    expect(await screen.findByText(/Suspend done for nightly-settlement\. Recorded as evidence\./)).toBeTruthy();
    expect(m.action).toHaveBeenCalledWith("kubernetes_cronjobs", { jobId: "nightly-settlement", action: "pause", reason: "Upstream feed late" });
  });

  it("hides actions on a read-only connection and says how to allow them", async () => {
    m.jobs.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", jobs: [job], actionsEnabled: false, observedAt: "" } });
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByText(/Read-only connection/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull();
  });

  it("puts jobs whose latest run failed first, with Run again beside them, and says when it was read", async () => {
    const failed = { ...job, id: "eod-ledger", name: "eod-ledger", lastRun: { id: "eod-ledger-9", state: "Failed", normalized: "failed", startedAt: new Date(Date.now() - 2 * 3600_000).toISOString(), endedAt: null } };
    const fine = { ...job, lastRun: { id: "n-1", state: "Complete", normalized: "succeeded", startedAt: new Date().toISOString(), endedAt: null } };
    m.jobs.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", jobs: [fine, failed], actionsEnabled: true, observedAt: "" } });
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByRole("heading", { name: "Needs attention (1)" })).toBeTruthy();
    expect(screen.getAllByText(/Failed 2 h ago/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Run again eod-ledger" })).toBeTruthy();
    expect(screen.getByText(/Updated just now/)).toBeTruthy();
    const names = within(screen.getByRole("group", { name: "Scheduler" }).parentElement!).getAllByRole("button", { pressed: false }).map((b) => b.textContent);
    expect(names.findIndex((t) => t?.startsWith("eod-ledger"))).toBeLessThan(names.findIndex((t) => t?.startsWith("nightly-settlement")));
  });

  it("says all clear when no latest run failed, and admits when run states couldn't be read", async () => {
    m.jobs.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", jobs: [{ ...job, lastRun: null }], actionsEnabled: true, observedAt: "" } });
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByText(/No failed latest runs across 1 job on 1 scheduler/)).toBeTruthy();
    cleanup();
    m.jobs.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", jobs: [job], actionsEnabled: true, observedAt: "" } });
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByText(/latest run states couldn’t be read/)).toBeTruthy();
  });

  it("shows the action on the job at once, then the outcome on the same row", async () => {
    let finish: (v: unknown) => void = () => {};
    m.action.mockReturnValue(new Promise((r) => { finish = r; }));
    render(createElement(BatchSchedulersPanel));
    fireEvent.click(await screen.findByRole("button", { name: "Run now nightly-settlement" }));
    const dialog = within(screen.getByRole("alertdialog"));
    fireEvent.change(dialog.getByLabelText(/Reason/), { target: { value: "Backfill after fix" } });
    fireEvent.click(dialog.getByRole("button", { name: "Run now" }));
    expect(await screen.findByText("Starting…")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    finish({ ok: true, data: { correlationId: "c3", runId: "nightly-settlement-v19-2" } });
    expect(await screen.findByText(/Started nightly-settlement \(run nightly-settlement-v19-2\)\. Recorded as evidence\./)).toBeTruthy();
  });

  it("offers Stop only on runs still going, says what the scheduler will do, and sends the run", async () => {
    m.runs.mockResolvedValue({ ok: true, data: { runs: [
      { id: "nightly-settlement-v19-2", state: "Active", normalized: "running", startedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), endedAt: null },
      { id: "nightly-settlement-v19-1", state: "Complete", normalized: "succeeded", startedAt: "2026-12-06T03:00:00Z", endedAt: null },
    ] } });
    m.action.mockResolvedValue({ ok: true, data: { correlationId: "c3", runId: "nightly-settlement-v19-2", stopping: true } });
    render(createElement(BatchSchedulersPanel));
    fireEvent.click(await screen.findByRole("button", { name: /^nightly-settlement/ }));
    expect(await screen.findByRole("button", { name: "Stop run nightly-settlement-v19-2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop run nightly-settlement-v19-1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop run nightly-settlement-v19-2" }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText(/Kubernetes suspends the Job and ends its pods/)).toBeTruthy();
    expect(dialog.getByText(/schedule is unchanged/)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText(/Reason/), { target: { value: "Stuck for 3 hours" } });
    fireEvent.click(dialog.getByRole("button", { name: "Stop run" }));
    expect(await screen.findByText(/accepted the stop for run nightly-settlement-v19-2/)).toBeTruthy();
    expect(m.action).toHaveBeenCalledWith("kubernetes_cronjobs", { jobId: "nightly-settlement", action: "cancel", reason: "Stuck for 3 hours", runId: "nightly-settlement-v19-2" });
  });

  it("offers no Stop on a read-only connection", async () => {
    m.jobs.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", jobs: [job], actionsEnabled: false, observedAt: "" } });
    m.runs.mockResolvedValue({ ok: true, data: { runs: [{ id: "r-2", state: "Active", normalized: "running", startedAt: null, endedAt: null }] } });
    render(createElement(BatchSchedulersPanel));
    fireEvent.click(await screen.findByRole("button", { name: /^nightly-settlement/ }));
    expect(await screen.findByText("Active")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Stop run/ })).toBeNull();
  });

  it("points to Apps & Skills when nothing is connected", async () => {
    m.conn.mockImplementation(async (provider: string) => ({ ok: true, data: { provider, connected: false, status: "not_connected", authority: "observation_only" } }));
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByText("Connect a batch scheduler")).toBeTruthy();
    expect(m.jobs).not.toHaveBeenCalled();
  });
});
