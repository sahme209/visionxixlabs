/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildRunGraph } from "../../pipelineRuns/runGraph";

const m = vi.hoisted(() => ({ list: vi.fn(), run: vi.fn(), decide: vi.fn(), log: vi.fn(), control: vi.fn(), rerunJob: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { pipelineRuns: m.list, pipelineRun: m.run, decidePipelineGate: m.decide, pipelineJobLog: m.log, controlPipelineRun: m.control, rerunPipelineJob: m.rerunJob } }));
import { PipelineRunMap } from "../../../desktop/src/components/PipelineRunMap";

const WORKFLOW = "jobs:\n  build:\n    name: Build\n    runs-on: x\n  deploy:\n    name: Deploy production\n    needs: build\n    environment: production\n    runs-on: x\n";
const at = (m: number) => new Date(Date.UTC(2026, 10, 30, 12, m)).toISOString();
const graph = buildRunGraph({
  repository: "acme/web",
  run: { id: 77, name: "Release", run_number: 9, status: "in_progress", conclusion: null, head_sha: "abcdef1234", head_branch: "main", path: ".github/workflows/release.yml", created_at: at(0), run_started_at: at(0) },
  jobs: [
    { id: 1, name: "Build", status: "completed", conclusion: "success", started_at: at(0), completed_at: at(4), labels: ["ubuntu-latest"], steps: [
      { name: "Set up job", number: 1, status: "completed", conclusion: "success", started_at: at(0), completed_at: at(1) },
      { name: "Run build", number: 2, status: "completed", conclusion: "success", started_at: at(1), completed_at: at(4) },
    ] },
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
  m.rerunJob.mockResolvedValue({ ok: true, data: { action: "rerun_job" } });
});
afterEach(cleanup);

/** The run opens on the flight path; these tests look at the stage map. */
async function renderStageMap() {
  render(createElement(PipelineRunMap));
  fireEvent.click(await screen.findByRole("button", { name: "Stage map" }));
}

it("draws each stage of the selected run with its gate", async () => {
  await renderStageMap();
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

it("lists a job's steps and reads one step's own log", async () => {
  await renderStageMap();
  fireEvent.click(await screen.findByRole("button", { name: /Build: Succeeded/ }));
  const steps = screen.getByRole("list", { name: "Steps of Build" });
  expect(within(steps).getAllByRole("button").map(b => b.textContent)).toEqual([expect.stringContaining("Set up job"), expect.stringContaining("Run build")]);
  expect(screen.getByText(/Runs on ubuntu-latest/)).toBeTruthy();
  fireEvent.click(within(steps).getByRole("button", { name: /Run build/ }));
  await waitFor(() => expect(m.log).toHaveBeenCalledWith("acme/web", 77, 1, 2));
  expect((await screen.findByLabelText("Log of step Run build")).textContent).toMatch(/exit code 1/);
  expect(screen.getByLabelText("Errors").textContent).toMatch(/Process completed/);
});

it("says why a queued job is waiting instead of calling it slow", async () => {
  const queued = buildRunGraph({
    repository: "acme/web",
    run: { id: 78, name: "Desktop release", run_number: 4, status: "in_progress", conclusion: null, head_sha: "abcdef1234", head_branch: "main", path: ".github/workflows/release.yml", created_at: at(0), run_started_at: at(0) },
    jobs: [{ id: 5, name: "Build", status: "queued", conclusion: null, created_at: at(0), labels: ["macos-latest"] }],
    workflowYaml: "jobs:\n  build:\n    name: Build\n    runs-on: macos-latest\n",
    pendingDeployments: [], gatewayRequests: [], artifacts: null, now: new Date(at(10)),
  });
  m.run.mockResolvedValue({ ok: true, data: queued });
  await renderStageMap();
  const node = await screen.findByRole("button", { name: /Build: Queued, Waiting for a GitHub macOS machine \(macos-latest\)/ });
  fireEvent.click(node);
  expect(screen.getAllByText(/Waiting for a GitHub macOS machine/).length).toBeGreaterThan(0);
  expect(screen.getByText("Steps appear once a machine picks the job up.")).toBeTruthy();
});

it("re-runs one job of a finished run only after a second click", async () => {
  const done = buildRunGraph({
    repository: "acme/web",
    run: { id: 79, name: "Release", run_number: 10, status: "completed", conclusion: "failure", head_sha: "abcdef1234", head_branch: "main", path: ".github/workflows/release.yml", created_at: at(0), run_started_at: at(0) },
    jobs: [{ id: 6, name: "Build", status: "completed", conclusion: "failure", started_at: at(0), completed_at: at(2) }],
    workflowYaml: "jobs:\n  build:\n    name: Build\n    runs-on: x\n",
    pendingDeployments: [], gatewayRequests: [], artifacts: null, now: new Date(at(10)),
  });
  m.run.mockResolvedValue({ ok: true, data: done });
  m.list.mockResolvedValue({ ok: true, data: { repositories: ["acme/web"], repository: "acme/web", runs: [{ id: 79, title: "Release", workflowName: "Release", runNumber: 10, status: "failed", branch: "main", event: "push", createdAt: at(0), url: null }] } });
  await renderStageMap();
  fireEvent.click(await screen.findByRole("button", { name: /Build: Failed/ }));
  const rerun = screen.getByRole("button", { name: "Re-run job Build" });
  fireEvent.click(rerun);
  expect(m.rerunJob).not.toHaveBeenCalled();
  expect(rerun.textContent).toBe("Confirm re-run");
  fireEvent.click(rerun);
  await waitFor(() => expect(m.rerunJob).toHaveBeenCalledWith(79, { repository: "acme/web", jobId: 6 }));
  expect(await screen.findByText("Running again.")).toBeTruthy();
});

it("switches to a timeline of when each stage ran", async () => {
  await renderStageMap();
  await screen.findByRole("button", { name: /Build: Succeeded/ });
  fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
  expect(screen.getByRole("button", { name: /Build: started 0s in, took 4m 0s/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Deploy production: started 5m 0s in/ })).toBeTruthy();
});

it("tabs the gated stage with its approval and lists every job on the side", async () => {
  await renderStageMap();
  await screen.findByRole("button", { name: /Build: Succeeded/ });
  expect(screen.getByText("V19 approval · production · waiting")).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "All jobs" });
  fireEvent.click(within(nav).getByRole("button", { name: "Deploy production" }));
  expect(screen.getByRole("region", { name: "Deploy production jobs" })).toBeTruthy();
});

it("zooms the map without losing it", async () => {
  await renderStageMap();
  await screen.findByRole("button", { name: /Build: Succeeded/ });
  fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  expect((document.querySelector(".run-map-canvas") as HTMLElement).style.transform).toBe("scale(0.9)");
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect((document.querySelector(".run-map-canvas") as HTMLElement).style.transform).toBe("");
});

it("finds lines in a step's log", async () => {
  await renderStageMap();
  fireEvent.click(await screen.findByRole("button", { name: /Build: Succeeded/ }));
  fireEvent.click(within(screen.getByRole("list", { name: "Steps of Build" })).getByRole("button", { name: /Run build/ }));
  fireEvent.change(await screen.findByLabelText("Find in the log of Run build"), { target: { value: "EXIT CODE" } });
  expect(screen.getByLabelText("Log of step Run build").textContent).toBe("error: Process completed with exit code 1.");
  expect(screen.getByText("1 matching line")).toBeTruthy();
});

it("re-runs a finished run with debug logs when asked", async () => {
  const done = buildRunGraph({
    repository: "acme/web",
    run: { id: 77, name: "Release", run_number: 9, status: "completed", conclusion: "failure", head_sha: "abcdef1234", head_branch: "main", path: ".github/workflows/release.yml", created_at: at(0), run_started_at: at(0) },
    jobs: [{ id: 6, name: "Build", status: "completed", conclusion: "failure", started_at: at(0), completed_at: at(2) }],
    workflowYaml: "jobs:\n  build:\n    name: Build\n    runs-on: x\n",
    pendingDeployments: [], gatewayRequests: [], artifacts: null, now: new Date(at(10)),
  });
  m.run.mockResolvedValue({ ok: true, data: done });
  m.control.mockResolvedValue({ ok: true, data: { action: "rerun_failed" } });
  render(createElement(PipelineRunMap));
  fireEvent.click(await screen.findByLabelText("With debug logs"));
  fireEvent.click(screen.getByRole("button", { name: "Re-run failed jobs" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm re-run of failed jobs" }));
  await waitFor(() => expect(m.control).toHaveBeenCalledWith(77, { repository: "acme/web", action: "rerun_failed", debug: true }));
  expect(await screen.findByText(/Debug logs are on for this attempt/)).toBeTruthy();
});

it("fits the whole map to a narrow panel and keeps the box height when zooming", async () => {
  const spy = vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) { return this.classList.contains("run-map-scroll") ? 300 : 0; });
  try {
    await renderStageMap();
    await screen.findByRole("button", { name: /Build: Succeeded/ });
    const canvas = document.querySelector(".run-map-canvas") as HTMLElement;
    const box = document.querySelector(".run-map-scroll") as HTMLElement;
    await waitFor(() => expect(canvas.style.transform).toMatch(/^scale\(0\.\d+\)$/));
    const height = box.style.height;
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(box.style.height).toBe(height);
    fireEvent.click(screen.getByRole("button", { name: "Fit to view" }));
    expect(canvas.style.transform).toMatch(/^scale\(0\.\d+\)$/);
  } finally { spy.mockRestore(); }
});

it("opens on the flight path and opens a stage from its lane", async () => {
  render(createElement(PipelineRunMap));
  const lane = await screen.findByRole("button", { name: /^Build, succeeded/ });
  expect(screen.getByRole("button", { name: "Flight path" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("group", { name: "Flight path of this run" })).toBeTruthy();
  expect(screen.getByText("Where the time went")).toBeTruthy();
  fireEvent.click(lane);
  expect(lane.getAttribute("aria-pressed")).toBe("true");
});

it("names the only repository instead of offering a one-item picker", async () => {
  render(createElement(PipelineRunMap));
  expect((await screen.findByLabelText("Repository")).textContent).toBe("acme/web");
  expect(screen.queryByRole("combobox", { name: "Repository" })).toBeNull();
});

it("opens a run asked for from Run history even when it is not in the recent list, and links its deploy record", async () => {
  const onOpenRecord = vi.fn();
  render(createElement(PipelineRunMap, { focus: { repository: "acme/web", runId: 55, nonce: 1 }, records: [{ id: "exec_1", repositoryFullName: "acme/web", workflowRunId: "55" }], onOpenRecord }));
  await waitFor(() => expect(m.run).toHaveBeenCalledWith("acme/web", 55));
  expect(m.list).toHaveBeenCalledWith("acme/web", null);
  expect((screen.getByRole("combobox", { name: "Run" }) as HTMLSelectElement).value).toBe("55");
  fireEvent.click(screen.getByRole("button", { name: "See its deploy record" }));
  expect(onOpenRecord).toHaveBeenCalledWith("exec_1");
});

it("remembers a picked repository and says why another one opened", async () => {
  localStorage.removeItem("v19.runs.repository");
  m.list.mockResolvedValue({ ok: true, data: { repositories: ["acme/web", "acme/api"], repository: "acme/web", chosenBecause: "running", runs: [{ id: 77, title: "Release", workflowName: "Release", runNumber: 9, status: "running", branch: "main", event: "push", createdAt: at(0), url: null }] } });
  render(createElement(PipelineRunMap));
  expect(await screen.findByText(/has a run in progress/)).toBeTruthy();
  expect(m.list).toHaveBeenCalledWith(null, null);
  fireEvent.change(screen.getByRole("combobox", { name: "Repository" }), { target: { value: "acme/api" } });
  expect(localStorage.getItem("v19.runs.repository")).toBe("acme/api");
  await waitFor(() => expect(m.list).toHaveBeenCalledWith("acme/api", null));
});
