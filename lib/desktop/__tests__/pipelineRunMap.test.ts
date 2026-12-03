/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildRunGraph } from "../../pipelineRuns/runGraph";

const m = vi.hoisted(() => ({ list: vi.fn(), run: vi.fn(), decide: vi.fn(), log: vi.fn(), control: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { pipelineRuns: m.list, pipelineRun: m.run, decidePipelineGate: m.decide, pipelineJobLog: m.log, controlPipelineRun: m.control } }));
import { PipelineRunMap } from "../../../desktop/src/components/PipelineRunMap";

const WORKFLOW = "jobs:\n  build:\n    name: Build\n    runs-on: x\n  deploy:\n    name: Deploy production\n    needs: build\n    environment: production\n    runs-on: x\n";
const at = (m: number) => new Date(Date.UTC(2026, 10, 30, 12, m)).toISOString();
const graph = buildRunGraph({
  repository: "acme/web",
  run: { id: 77, name: "Release", run_number: 9, status: "in_progress", conclusion: null, head_sha: "abcdef1234", head_branch: "main", path: ".github/workflows/release.yml", created_at: at(0), run_started_at: at(0) },
  jobs: [
    { id: 1, name: "Build", status: "completed", conclusion: "success", started_at: at(0), completed_at: at(4) },
    { id: 2, name: "Deploy production", status: "in_progress", conclusion: null, started_at: at(5) },
  ],
  workflowYaml: WORKFLOW,
  pendingDeployments: [],
  gatewayRequests: [{ id: "req_9", environment: "production", status: "pending", summary: "Release acme/web to production (run 77)", createdAt: at(6), decidedAt: null, decisionNote: null, awaitingSecondApprover: false }],
  artifacts: 3,
  now: new Date(at(10)),
});

beforeEach(() => {
  vi.resetAllMocks();
  m.list.mockResolvedValue({ ok: true, data: { repositories: ["acme/web"], repository: "acme/web", runs: [{ id: 77, title: "Release", workflowName: "Release", runNumber: 9, status: "running", branch: "main", event: "push", createdAt: at(0), url: null }] } });
  m.run.mockResolvedValue({ ok: true, data: graph });
  m.decide.mockResolvedValue({ ok: true, data: { state: "approved" } });
  m.log.mockResolvedValue({ ok: true, data: { jobId: 1, jobName: "Build", failedStep: null, url: null, lines: ["npm run build", "error: Process completed with exit code 1."], errors: ["Process completed with exit code 1."], truncated: false } });
  m.control.mockResolvedValue({ ok: true, data: { action: "cancel" } });
});
afterEach(cleanup);

it("draws each stage of the selected run with its gate", async () => {
  render(createElement(PipelineRunMap));
  expect(await screen.findByRole("button", { name: /Build: Succeeded, 4m 0s/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Deploy production: Running.*waiting for approval/ })).toBeTruthy();
  expect(screen.getByText("Deploy production is waiting for approval to production")).toBeTruthy();
  expect(m.run).toHaveBeenCalledWith("acme/web", 77);
});

it("refuses a rejection without a note and sends an approval for the exact gate", async () => {
  render(createElement(PipelineRunMap));
  await screen.findByText("Deploy production is waiting for approval to production");
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(screen.getByRole("status").textContent).toMatch(/Say why you are rejecting/);
  expect(m.decide).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(m.decide).toHaveBeenCalledWith(77, { repository: "acme/web", decision: "approve", note: "", gate: { kind: "v19_approval", requestId: "req_9" } }));
  expect(await screen.findByText("Approved. The run continues.")).toBeTruthy();
});

it("shows a readable error when GitHub is not connected", async () => {
  m.list.mockResolvedValue({ ok: false, error: "github_not_connected" });
  render(createElement(PipelineRunMap));
  expect((await screen.findByRole("alert")).textContent).toMatch(/Connect the V19 GitHub App/);
});

it("cancels a live run only after a second click", async () => {
  render(createElement(PipelineRunMap));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel run" }));
  expect(m.control).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm cancel" }));
  await waitFor(() => expect(m.control).toHaveBeenCalledWith(77, { repository: "acme/web", action: "cancel" }));
  expect(await screen.findByText(/Cancel requested/)).toBeTruthy();
});

it("shows the end of a finished job's log and its errors", async () => {
  render(createElement(PipelineRunMap));
  fireEvent.click(await screen.findByRole("button", { name: /Build: Succeeded/ }));
  fireEvent.click(screen.getByRole("button", { name: "Log" }));
  await waitFor(() => expect(m.log).toHaveBeenCalledWith("acme/web", 77, 1));
  expect((await screen.findByLabelText("Last lines of Build")).textContent).toMatch(/exit code 1/);
  expect(screen.getByLabelText("Errors").textContent).toMatch(/Process completed/);
});

it("switches to a timeline of when each stage ran", async () => {
  render(createElement(PipelineRunMap));
  await screen.findByRole("button", { name: /Build: Succeeded/ });
  fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
  expect(screen.getByRole("button", { name: /Build: started 0s in, took 4m 0s/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Deploy production: started 5m 0s in/ })).toBeTruthy();
});

it("tabs the gated stage with its approval and lists every job on the side", async () => {
  render(createElement(PipelineRunMap));
  await screen.findByRole("button", { name: /Build: Succeeded/ });
  expect(screen.getByText("V19 approval · production · waiting")).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "All jobs" });
  fireEvent.click(within(nav).getByRole("button", { name: "Deploy production" }));
  expect(screen.getByRole("region", { name: "Deploy production jobs" })).toBeTruthy();
});

it("zooms the map without losing it", async () => {
  render(createElement(PipelineRunMap));
  await screen.findByRole("button", { name: /Build: Succeeded/ });
  fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  expect((document.querySelector(".run-map-canvas") as HTMLElement).style.transform).toBe("scale(0.9)");
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect((document.querySelector(".run-map-canvas") as HTMLElement).style.transform).toBe("");
});
