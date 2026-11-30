/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildRunGraph } from "../../pipelineRuns/runGraph";

const m = vi.hoisted(() => ({ list: vi.fn(), run: vi.fn(), decide: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { pipelineRuns: m.list, pipelineRun: m.run, decidePipelineGate: m.decide } }));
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
