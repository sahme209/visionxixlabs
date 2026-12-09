import { describe, expect, it } from "vitest";
import {
  deployPipeline, deployProcessMessage, firstFailedStep, isRunnerDeployJobId, outputsFromLog, parseDeployProcess, pastRunnerDeployLimit,
  runnerDeployExecutionOutcome, runnerDeployJobId, runnerDeployReasonLabel, runnerDeployRowId, runnerDeploySummary,
} from "../runnerDeployKernel";

const process = { image: "node:24-bookworm", timeoutMinutes: 20, env: { REGION: "us-east-1", API_URL: "from-file" }, packages: [], steps: [{ name: "Migrate", run: "npm run migrate", timeoutMinutes: 10 }, { name: "Ship", run: "./ship.sh", timeoutMinutes: 10 }] };
const ctx = { environmentSlug: "production", commitSha: "a".repeat(40), executionId: "exec1", repositoryFullName: "acme/web" };

describe("runner deploy ids", () => {
  it("round-trips and never matches test jobs or Agent runs", () => {
    expect(runnerDeployJobId("cabc12345678")).toBe("dpl_cabc12345678");
    expect(runnerDeployRowId("dpl_cabc12345678")).toBe("cabc12345678");
    expect(isRunnerDeployJobId("dpl_cabc12345678")).toBe(true);
    expect(isRunnerDeployJobId("sbx_cabc12345678")).toBe(false);
    expect(isRunnerDeployJobId("cabc12345678")).toBe(false);
    expect(isRunnerDeployJobId("dpl_../x")).toBe(false);
  });
});

describe("parseDeployProcess", () => {
  it("says a missing, too large or invalid file plainly", () => {
    expect(parseDeployProcess(null)).toEqual({ ok: false, error: "deploy_process_missing" });
    expect(parseDeployProcess("x".repeat(70_000))).toEqual({ ok: false, error: "deploy_process_too_large" });
    expect(parseDeployProcess(JSON.stringify({ steps: [] }))).toEqual({ ok: false, error: "deploy_process_invalid:pipeline_no_steps" });
    expect(deployProcessMessage("deploy_process_invalid:pipeline_no_steps")).toBe(".v19/deploy.json at this commit is not valid (no steps).");
    expect(deployProcessMessage("deploy_process_missing")).toContain("no .v19/deploy.json");
  });
  it("accepts the same shape as .v19/ci.json, secrets by name included", () => {
    const parsed = parseDeployProcess(JSON.stringify({ steps: [{ name: "Ship", run: "./ship.sh" }], secrets: ["deploy-key"] }));
    expect(parsed).toMatchObject({ ok: true, pipeline: { steps: [{ name: "Ship" }], secrets: ["deploy-key"] } });
  });
});

describe("deployPipeline", () => {
  it("adds the environment's variables over the file's env and V19's own facts last", () => {
    const { pipeline, skipped } = deployPipeline(process, [["API_URL", "https://api.prod"], ["lower-case", "x"], ["V19_ENVIRONMENT", "staging"], ["PATH", "/evil"], ["STEP_0", "rm -rf /"]], ctx);
    expect(pipeline.env).toEqual({ REGION: "us-east-1", API_URL: "https://api.prod", V19_DEPLOY: "deploy", V19_ENVIRONMENT: "production", V19_COMMIT: ctx.commitSha, V19_EXECUTION: "exec1", V19_REPOSITORY: "acme/web" });
    expect(skipped).toEqual(["lower-case", "V19_ENVIRONMENT", "PATH", "STEP_0"]);
    expect(pipeline.steps).toBe(process.steps);
  });
  it("marks a rollback and replaces an earlier deploy's facts recorded in its env", () => {
    const recorded = deployPipeline(process, [], { ...ctx, executionId: "old" }).pipeline;
    const { pipeline } = deployPipeline(recorded, [], { ...ctx, executionId: "new", rollbackOf: "old" });
    expect(pipeline.env).toMatchObject({ V19_DEPLOY: "rollback", V19_EXECUTION: "new" });
  });
  it("caps how many variables one deploy takes", () => {
    const many = Array.from({ length: 205 }, (_, i) => [`VAR_${i}`, "v"] as const);
    const { pipeline, skipped } = deployPipeline(process, many, ctx);
    expect(Object.keys(pipeline.env).filter((k) => k.startsWith("VAR_"))).toHaveLength(200);
    expect(skipped).toHaveLength(5);
  });
});

describe("outcomes", () => {
  it("maps every runner status to the deployment execution", () => {
    expect(runnerDeployExecutionOutcome("running")).toEqual({ status: "in_progress", conclusion: null });
    expect(runnerDeployExecutionOutcome("succeeded")).toEqual({ status: "completed", conclusion: "success" });
    expect(runnerDeployExecutionOutcome("cancelled")).toEqual({ status: "completed", conclusion: "cancelled" });
    expect(runnerDeployExecutionOutcome("timed_out")).toEqual({ status: "completed", conclusion: "failure" });
    expect(runnerDeployExecutionOutcome("failed")).toEqual({ status: "completed", conclusion: "failure" });
  });
  it("never calls a silent runner's deploy a success, and names the failed step", () => {
    expect(runnerDeploySummary("timed_out", "runner_stopped_reporting", null)).toContain("not known");
    expect(runnerDeploySummary("failed", null, "Migrate")).toBe('The deploy failed at step "Migrate". Steps after it did not run.');
    expect(runnerDeploySummary("cancelled", "no_runner_available", null)).toContain("Nothing ran");
    expect(firstFailedStep(process, [{ status: "succeeded" }, { status: "failed" }])).toBe("Ship");
    expect(firstFailedStep(process, null)).toBeNull();
    expect(runnerDeployReasonLabel("no_runner_available")).toContain("30 minutes");
  });
  it("closes a deploy only past its own time limit plus grace", () => {
    const claimed = new Date("2026-12-09T10:00:00Z");
    expect(pastRunnerDeployLimit(claimed, 20, new Date("2026-12-09T10:24:00Z"))).toBe(false);
    expect(pastRunnerDeployLimit(claimed, 20, new Date("2026-12-09T10:26:00Z"))).toBe(true);
    expect(pastRunnerDeployLimit(null, 20, new Date())).toBe(false);
  });
});

describe("outputsFromLog", () => {
  it("reads set-output lines, including one split across reports, once", () => {
    const first = outputsFromLog(null, "hello\n##v19[set-output name=url]https://app.example\n##v19[set-out", false);
    expect(first).toEqual([["url", "https://app.example"]]);
    const tail = "hello\n##v19[set-output name=url]https://app.example\n##v19[set-out";
    const second = outputsFromLog(tail, "put name=build]42\r\nmore\n", false);
    expect(second).toEqual([["build", "42"]]);
  });
  it("reads the last line when the deploy is done, ignores look-alikes and colour codes", () => {
    expect(outputsFromLog(null, "\u001b[32m##v19[set-output name=version]1.2.3\u001b[0m", true)).toEqual([["version", "1.2.3"]]);
    expect(outputsFromLog(null, "echo ##v19[set-output name=x]y\n##v19[set-output name=9bad]y\n", true)).toEqual([]);
  });
});
