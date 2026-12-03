import { describe, expect, it } from "vitest";
import { buildRunGraph, expandReusableWorkflows, localWorkflowPath, machineWaitReason, parseWorkflowJobs, toAnnotations, type ProviderJob } from "../runGraph";
import { extractLogTail, sliceLogByTime } from "../logTail";

const at = (m: number, s = 0) => new Date(Date.UTC(2026, 11, 3, 12, m, s)).toISOString();
const RUN = { id: 5, name: "Release", run_number: 5, status: "in_progress", conclusion: null, head_sha: "abc1234", head_branch: "main", path: ".github/workflows/release.yml", created_at: at(0), run_started_at: at(0) };

function graph(jobs: ProviderJob[], workflowYaml: string, extra: Partial<Parameters<typeof buildRunGraph>[0]> = {}) {
  return buildRunGraph({ repository: "acme/web", run: RUN, jobs, workflowYaml, pendingDeployments: [], gatewayRequests: [], artifacts: null, now: new Date(at(20)), ...extra });
}

describe("job steps", () => {
  it("lists every step with its own status and time, and names the one running now", () => {
    const g = graph([{ id: 1, name: "Build", status: "in_progress", conclusion: null, started_at: at(0), labels: ["ubuntu-latest"], runner_name: "GitHub Actions 7", steps: [
      { name: "Set up job", number: 1, status: "completed", conclusion: "success", started_at: at(0), completed_at: at(0, 5) },
      { name: "Lint", number: 2, status: "completed", conclusion: "skipped", started_at: at(0, 5), completed_at: at(0, 5) },
      { name: "Run build", number: 3, status: "in_progress", conclusion: null, started_at: at(0, 5) },
      { name: "Upload", number: 4, status: "pending", conclusion: null },
    ] }], "jobs:\n  build:\n    name: Build\n    runs-on: ubuntu-latest\n");
    const job = g.nodes[0].jobs[0];
    expect(job.steps.map(s => [s.number, s.name, s.status])).toEqual([[1, "Set up job", "success"], [2, "Lint", "skipped"], [3, "Run build", "running"], [4, "Upload", "pending"]]);
    expect(job.steps[0].durationMs).toBe(5000);
    expect(job.steps[1].durationMs).toBeNull();
    expect(job.steps[2].durationMs).toBe(20 * 60_000 - 5000);
    expect(job.currentStep).toBe("Run build");
    expect(job.labels).toEqual(["ubuntu-latest"]);
    expect(job.runner).toBe("GitHub Actions 7");
    expect(job.waitReason).toBeNull();
  });
});

describe("why a job waits", () => {
  it("names the kind of machine a queued job needs", () => {
    expect(machineWaitReason(["macos-latest"])).toBe("Waiting for a GitHub macOS machine (macos-latest)");
    expect(machineWaitReason(["windows-2022"])).toBe("Waiting for a GitHub Windows machine (windows-2022)");
    expect(machineWaitReason(["ubuntu-24.04"])).toBe("Waiting for a GitHub Linux machine (ubuntu-24.04)");
    expect(machineWaitReason(["self-hosted", "gpu"])).toBe("Waiting for one of your own machines (gpu)");
    expect(machineWaitReason(["big-box"])).toBe("Waiting for a machine labelled big-box");
    expect(machineWaitReason([])).toBe("Waiting for GitHub to assign a machine");
  });

  it("puts the wait on the job and its stage, and says what a pending stage needs", () => {
    const g = graph([
      { id: 1, name: "Build", status: "completed", conclusion: "success", started_at: at(0), completed_at: at(4) },
      { id: 2, name: "Sign macOS", status: "queued", conclusion: null, created_at: at(4), labels: ["macos-latest"] },
    ], "jobs:\n  build:\n    name: Build\n    runs-on: x\n  mac:\n    name: Sign macOS\n    needs: build\n    runs-on: macos-latest\n  publish:\n    name: Publish\n    needs: mac\n    runs-on: x\n");
    const mac = g.nodes.find(n => n.title === "Sign macOS")!;
    expect(mac.jobs[0].waitReason).toBe("Waiting for a GitHub macOS machine (macos-latest)");
    expect(mac.status).toBe("queued");
    expect(g.nodes.find(n => n.title === "Publish")!.waitReason).toBe("Waiting for Sign macOS to finish");
  });

  it("does not call a stage slow while it is only waiting for a machine", () => {
    const yaml = "jobs:\n  mac:\n    name: Sign macOS\n    runs-on: macos-latest\n";
    const pastRun = (id: number) => ({ run: { ...RUN, id, status: "completed", conclusion: "success" }, jobs: [{ id: id * 10, name: "Sign macOS", status: "completed", conclusion: "success", started_at: at(0), completed_at: at(1) }] });
    const g = graph([{ id: 1, name: "Sign macOS", status: "queued", conclusion: null, created_at: at(0), started_at: at(0), labels: ["macos-latest"] }], yaml, { history: [pastRun(1), pastRun(2), pastRun(3)] });
    expect(g.insights.regressions).toEqual([]);
  });
});

describe("reusable workflows", () => {
  it("only expands workflows stored in the same repository", () => {
    expect(localWorkflowPath("./.github/workflows/desktop-release.yml")).toBe(".github/workflows/desktop-release.yml");
    expect(localWorkflowPath("octo/other/.github/workflows/x.yml@main")).toBeNull();
    expect(localWorkflowPath("./.github/workflows/../secrets.yml")).toBeNull();
  });

  it("shows the called workflow's own jobs in place of the caller, grouped under it", () => {
    const caller = "jobs:\n  verify:\n    name: Verify tag\n    runs-on: x\n  release:\n    name: Release\n    needs: verify\n    uses: ./.github/workflows/desktop-release.yml\n  report:\n    name: Report\n    needs: release\n    runs-on: x\n";
    const inner = "jobs:\n  build:\n    name: Build\n    runs-on: x\n  publish:\n    name: Publish\n    needs: build\n    runs-on: x\n  notes:\n    name: Notes\n    runs-on: x\n";
    const specs = expandReusableWorkflows(parseWorkflowJobs(caller)!, { ".github/workflows/desktop-release.yml": inner });
    expect(specs.map(s => [s.key, s.needs])).toEqual([
      ["verify", []],
      ["release/build", ["verify"]],
      ["release/publish", ["release/build"]],
      ["release/notes", ["verify"]],
      ["report", ["release/publish", "release/notes"]],
    ]);
    const g = graph([
      { id: 1, name: "Verify tag", status: "completed", conclusion: "success", started_at: at(0), completed_at: at(1) },
      { id: 2, name: "Release / Build", status: "in_progress", conclusion: null, started_at: at(1) },
    ], caller, { reusableWorkflows: { ".github/workflows/desktop-release.yml": inner } });
    const build = g.nodes.find(n => n.id === "release/build")!;
    expect(build.title).toBe("Build");
    expect(build.group).toEqual({ id: "release", title: "Release", workflow: "desktop-release.yml" });
    expect(build.jobs.map(j => j.id)).toEqual([2]);
  });

  it("leaves a caller alone when its workflow could not be read", () => {
    const caller = "jobs:\n  release:\n    name: Release\n    uses: ./.github/workflows/desktop-release.yml\n";
    expect(expandReusableWorkflows(parseWorkflowJobs(caller)!, { ".github/workflows/desktop-release.yml": null }).map(s => s.key)).toEqual(["release"]);
  });
});

describe("annotations", () => {
  it("keeps errors first, drops GitHub's placeholder path and counts each level", () => {
    expect(toAnnotations([
      { annotation_level: "notice", message: "Cache hit" },
      { annotation_level: "warning", message: "Node 16 is deprecated", path: ".github" },
      { annotation_level: "failure", message: "Type error", title: "tsc", path: "src/app.ts", start_line: 12 },
      { annotation_level: "failure", message: "   " },
    ])).toEqual([
      { level: "failure", message: "Type error", title: "tsc", path: "src/app.ts", line: 12 },
      { level: "warning", message: "Node 16 is deprecated", title: null, path: null, line: null },
      { level: "notice", message: "Cache hit", title: null, path: null, line: null },
    ]);
    const g = graph([{ id: 1, name: "Build", status: "completed", conclusion: "failure", started_at: at(0), completed_at: at(1) }], "jobs:\n  build:\n    name: Build\n    runs-on: x\n", { annotations: { 1: [{ annotation_level: "failure", message: "Type error" }, { annotation_level: "warning", message: "Slow" }] } });
    expect(g.nodes[0].jobs[0].annotations).toHaveLength(2);
    expect(g.insights.annotations).toEqual({ failure: 1, warning: 1, notice: 0 });
  });
});

describe("re-running one job", () => {
  it("is only offered once the run has finished", () => {
    const yaml = "jobs:\n  build:\n    name: Build\n    runs-on: x\n";
    expect(graph([{ id: 1, name: "Build", status: "in_progress", conclusion: null, started_at: at(0) }], yaml).run.canRerunJobs).toBe(false);
    const done = buildRunGraph({ repository: "acme/web", run: { ...RUN, status: "completed", conclusion: "failure" }, jobs: [{ id: 1, name: "Build", status: "completed", conclusion: "failure", started_at: at(0), completed_at: at(1) }], workflowYaml: yaml, pendingDeployments: [], gatewayRequests: [], artifacts: null, now: new Date(at(5)) });
    expect(done.run.canRerunJobs).toBe(true);
  });
});

describe("step logs", () => {
  const LOG = [
    "2026-12-03T12:00:00.0000000Z ##[group]Set up job",
    "2026-12-03T12:00:04.0000000Z done",
    "2026-12-03T12:00:05.0000000Z npm run build",
    "2026-12-03T12:00:06.0000000Z ##[warning]Browserslist is old",
    "2026-12-03T12:00:09.0000000Z ##[error]Process completed with exit code 1.",
    "2026-12-03T12:00:12.0000000Z Post job cleanup",
  ].join("\n");

  it("cuts a job log down to the lines one step wrote", () => {
    const slice = sliceLogByTime(LOG, at(0, 5), at(0, 9));
    expect(slice.reachedStart).toBe(true);
    const tail = extractLogTail(slice.text);
    expect(tail.lines).toEqual(["npm run build", "warning: Browserslist is old", "error: Process completed with exit code 1."]);
    expect(tail.errors).toEqual(["Process completed with exit code 1."]);
    expect(tail.warnings).toEqual(["Browserslist is old"]);
  });

  it("keeps everything after a running step's start and says when the log began later", () => {
    expect(sliceLogByTime(LOG, at(0, 9), null).text.split("\n")).toHaveLength(2);
    expect(sliceLogByTime(LOG.split("\n").slice(3).join("\n"), at(0, 5), null).reachedStart).toBe(false);
  });
});
