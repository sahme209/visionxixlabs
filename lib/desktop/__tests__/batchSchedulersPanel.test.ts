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
    expect((screen.getByLabelText("Scheduler") as HTMLSelectElement).options).toHaveLength(1);
    expect(await screen.findByText(/Quarter close freeze/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /nightly-settlement/ }));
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

  it("points to Apps & Skills when nothing is connected", async () => {
    m.conn.mockImplementation(async (provider: string) => ({ ok: true, data: { provider, connected: false, status: "not_connected", authority: "observation_only" } }));
    render(createElement(BatchSchedulersPanel));
    expect(await screen.findByText("Connect a batch scheduler")).toBeTruthy();
    expect(m.jobs).not.toHaveBeenCalled();
  });
});
