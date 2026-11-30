import { describe, expect, it } from "vitest";
import { aggregateStatus, buildRunGraph, gatewayRequestRunId, jobStatus, matchStrength, parseWorkflowJobs, type ProviderJob } from "../runGraph";

const WORKFLOW = `
name: Desktop release
on: workflow_dispatch
jobs:
  validate:
    name: Validate release identity
    runs-on: ubuntu-latest
    steps: [{ run: "true" }]
  apple-auth:
    name: Check Apple authentication only
    runs-on: ubuntu-latest
    steps: [{ run: "true" }]
  build:
    name: Build (\${{ matrix.target }})
    needs: validate
    strategy: { matrix: { target: [macos-arm, macos-intel, windows-x64, linux-x64] } }
    runs-on: ubuntu-latest
    steps: [{ run: "true" }]
  sbom:
    name: Generate release SBOM
    needs: validate
    runs-on: ubuntu-latest
    steps: [{ run: "true" }]
  verify:
    name: Verify candidate bytes (no publication)
    needs: [build, sbom]
    runs-on: ubuntu-latest
    steps: [{ run: "true" }]
  publish:
    name: Publish approved immutable candidate
    needs: verify
    environment: desktop-release
    runs-on: ubuntu-latest
    steps: [{ run: "true" }]
`;

const t = (minutes: number) => new Date(Date.UTC(2026, 10, 30, 13, minutes)).toISOString();
const job = (id: number, name: string, status: string, conclusion: string | null, start?: number, end?: number, extra: Partial<ProviderJob> = {}): ProviderJob => ({
  id, name, status, conclusion, started_at: start === undefined ? null : t(start), completed_at: end === undefined ? null : t(end), html_url: `https://github.com/o/r/actions/runs/1/job/${id}`, ...extra,
});

const RUN = { id: 56, name: "Desktop release", display_title: "Desktop release", run_number: 56, run_attempt: 1, event: "workflow_dispatch", status: "in_progress", conclusion: null, head_branch: "main", head_sha: "180fdb1", path: ".github/workflows/desktop-release.yml", html_url: "https://github.com/o/r/actions/runs/56", created_at: t(0), run_started_at: t(0), actor: { login: "sahme209" } };

function graph(jobs: ProviderJob[], extra: Partial<Parameters<typeof buildRunGraph>[0]> = {}) {
  return buildRunGraph({ repository: "o/r", run: RUN, jobs, workflowYaml: WORKFLOW, pendingDeployments: [], gatewayRequests: [], artifacts: 7, now: new Date(t(30)), ...extra });
}

describe("parseWorkflowJobs", () => {
  it("reads names, needs, environments and matrices", () => {
    const specs = parseWorkflowJobs(WORKFLOW)!;
    expect(specs.map((s) => s.key)).toEqual(["validate", "apple-auth", "build", "sbom", "verify", "publish"]);
    expect(specs.find((s) => s.key === "verify")!.needs).toEqual(["build", "sbom"]);
    expect(specs.find((s) => s.key === "publish")!.environment).toBe("desktop-release");
    expect(specs.find((s) => s.key === "build")!.matrix).toBe(true);
  });
  it("reads environment objects and refuses files without jobs", () => {
    expect(parseWorkflowJobs("jobs:\n  a:\n    environment: { name: production, url: x }\n")![0].environment).toBe("production");
    expect(parseWorkflowJobs("on: push\n")).toBeNull();
    expect(parseWorkflowJobs(": : not yaml : [")).toBeNull();
  });
});

describe("matching job names to workflow jobs", () => {
  const specs = parseWorkflowJobs(WORKFLOW)!;
  const build = specs.find((s) => s.key === "build")!;
  it("matches templated matrix names, default matrix suffixes and reusable workflows", () => {
    expect(matchStrength("Build (macos-arm)", build)).toBe(1);
    expect(matchStrength("Generate release SBOM", specs.find((s) => s.key === "sbom")!)).toBe(0);
    expect(matchStrength("test (18, ubuntu)", { key: "test", name: "test", needs: [], environment: null, matrix: true })).toBe(2);
    expect(matchStrength("deploy / apply", { key: "deploy", name: "deploy", needs: [], environment: null, matrix: false })).toBe(3);
    expect(matchStrength("Something else", build)).toBe(-1);
  });
});

describe("buildRunGraph", () => {
  const jobs = [
    job(1, "Validate release identity", "completed", "success", 0, 1),
    job(2, "Check Apple authentication only", "completed", "skipped"),
    job(3, "Build (macos-arm)", "completed", "success", 1, 9),
    job(4, "Build (macos-intel)", "completed", "success", 1, 8),
    job(5, "Build (windows-x64)", "completed", "success", 1, 12),
    job(6, "Build (linux-x64)", "completed", "success", 1, 6),
    job(7, "Generate release SBOM", "completed", "success", 1, 2),
    job(8, "Verify candidate bytes (no publication)", "completed", "success", 12, 13),
    job(9, "Publish approved immutable candidate", "waiting", null),
  ];

  it("lays stages out by dependency depth like the workflow file", () => {
    const g = graph(jobs);
    const col = Object.fromEntries(g.nodes.map((n) => [n.id, n.column]));
    expect(col).toEqual({ validate: 0, "apple-auth": 0, build: 1, sbom: 1, verify: 2, publish: 3 });
    expect(g.edges).toContainEqual({ from: "build", to: "verify" });
    expect(g.edges).toContainEqual({ from: "sbom", to: "verify" });
    expect(g.layoutFromWorkflow).toBe(true);
  });

  it("folds matrix jobs into one stage with the span of its jobs", () => {
    const build = graph(jobs).nodes.find((n) => n.id === "build")!;
    expect(build.jobs).toHaveLength(4);
    expect(build.title).toBe("Build");
    expect(build.status).toBe("success");
    expect(build.durationMs).toBe(11 * 60_000);
  });

  it("follows the critical path through the slowest chain", () => {
    const g = graph(jobs);
    expect(g.insights.criticalPath).toEqual(["validate", "build", "verify"]);
    expect(g.insights.slowestNodeId).toBe("build");
    expect(g.run.artifacts).toBe(7);
  });

  it("attaches a GitHub environment review to the stage GitHub is holding", () => {
    const g = graph(jobs, { pendingDeployments: [{ environment: { name: "desktop-release" }, reviewers: [{ type: "User", reviewer: { login: "sahme209" } }] }] });
    const publish = g.nodes.find((n) => n.id === "publish")!;
    expect(publish.status).toBe("waiting");
    expect(publish.gates).toEqual([expect.objectContaining({ kind: "github_environment", environment: "desktop-release", state: "pending", reviewers: ["sahme209"] })]);
    expect(g.insights.pendingGates).toBe(1);
  });

  it("attaches V19 approvals raised from inside a job and measures the wait", () => {
    const running = jobs.map((j) => j.id === 9 ? job(9, "Publish approved immutable candidate", "in_progress", null, 13) : j);
    const g = graph(running, { gatewayRequests: [{ id: "req_1", environment: "desktop-release", status: "pending", summary: "Release (run 56)", createdAt: t(20), decidedAt: null, decisionNote: null, awaitingSecondApprover: false }] });
    const publish = g.nodes.find((n) => n.id === "publish")!;
    expect(publish.gates[0]).toMatchObject({ kind: "v19_approval", requestId: "req_1", state: "pending" });
    expect(g.insights.approvalWaitMs).toBe(10 * 60_000);
  });

  it("puts the failing step on the map", () => {
    const failed = jobs.map((j) => j.id === 7 ? job(7, "Generate release SBOM", "completed", "failure", 1, 2, { steps: [{ name: "Checkout", conclusion: "success" }, { name: "Syft scan", conclusion: "failure" }] }) : j);
    const g = graph(failed);
    expect(g.nodes.find((n) => n.id === "sbom")).toMatchObject({ status: "failed", failedStep: "Syft scan" });
    expect(g.insights.failedNodes).toEqual(["sbom"]);
  });

  it("shows stages GitHub has not created yet and jobs the file does not explain", () => {
    const g = graph([job(1, "Validate release identity", "in_progress", null, 0), job(99, "Dynamic job", "queued", null)]);
    expect(g.nodes.find((n) => n.id === "verify")!.status).toBe("pending");
    expect(g.nodes.find((n) => n.id === "job-99")).toMatchObject({ unplaced: true, status: "queued" });
  });

  it("falls back to start order when the workflow file is unreadable", () => {
    const g = graph(jobs.slice(0, 3), { workflowYaml: null });
    expect(g.layoutFromWorkflow).toBe(false);
    expect(g.nodes.map((n) => n.column)).toEqual([0, 1, 2]);
    expect(g.edges).toHaveLength(2);
  });
});

describe("finished runs and shared names", () => {
  it("gives same-named workflow jobs one job each and marks never-created stages skipped once the run ends", () => {
    const wf = "jobs:\n  a:\n    name: Export\n    runs-on: x\n  b:\n    name: Export\n    runs-on: x\n  c:\n    name: Never ran\n    runs-on: x\n  d:\n    name: Ran\n    runs-on: x\n";
    const g = buildRunGraph({ repository: "o/r", run: { ...RUN, status: "completed", conclusion: "success" }, jobs: [job(1, "Export", "completed", "skipped"), job(2, "Export", "completed", "skipped"), job(3, "Ran", "completed", "success", 0, 1)], workflowYaml: wf, pendingDeployments: [], gatewayRequests: [], artifacts: null, now: new Date(t(30)) });
    expect(g.nodes.find((n) => n.id === "a")!.jobs).toHaveLength(1);
    expect(g.nodes.find((n) => n.id === "b")!.jobs).toHaveLength(1);
    expect(g.nodes.find((n) => n.id === "c")!.status).toBe("skipped");
    expect(g.nodes.find((n) => n.id === "d")!.row).toBe(0);
  });
});

describe("status helpers", () => {
  it("maps provider states without guessing success", () => {
    expect(jobStatus("completed", "timed_out")).toBe("failed");
    expect(jobStatus("completed", "skipped")).toBe("skipped");
    expect(jobStatus("waiting", null)).toBe("waiting");
    expect(jobStatus(undefined, null)).toBe("pending");
    expect(aggregateStatus(["success", "queued"])).toBe("running");
    expect(aggregateStatus(["skipped", "skipped"])).toBe("skipped");
    expect(aggregateStatus(["success", "failed", "running"])).toBe("failed");
  });
  it("only links gateway requests that name the run", () => {
    expect(gatewayRequestRunId("Release V19 commit abc to production (run 12345)")).toBe(12345);
    expect(gatewayRequestRunId("Release without a run")).toBeNull();
  });
});
