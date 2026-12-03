import { describe, expect, it, vi } from "vitest";
import {
  describeGitTriggerOutcome,
  fireGitDeployTriggers,
  gitTriggerIdempotencyKey,
  readGitTriggerEvent,
  triggerMatches,
  validateGitTrigger,
  type FireDeps,
  type GitTriggerRow,
} from "../gitDeployTriggers";

const SHA = "b".repeat(40);
const push = (over: Record<string, unknown> = {}) => ({ ref: "refs/heads/main", after: SHA, repository: { full_name: "Acme/API" }, installation: { id: 42 }, ...over });
const run = (over: Record<string, unknown> = {}) => ({ action: "completed", repository: { full_name: "acme/api" }, installation: { id: 42 }, workflow_run: { name: "CI", conclusion: "success", event: "push", head_branch: "main", head_sha: SHA, ...over } });
const row = (over: Partial<GitTriggerRow> = {}): GitTriggerRow => ({ id: "t1", organizationId: "org1", repositoryFullName: "acme/api", branch: "main", environmentId: "env1", event: "push", workflowName: null, apiKeyId: "k1", ...over });

describe("readGitTriggerEvent", () => {
  it("reads a branch push", () => {
    expect(readGitTriggerEvent("push", push())).toEqual({ event: "push", repositoryFullName: "Acme/API", branch: "main", commitSha: SHA, installationId: "42", workflowName: null });
    expect(readGitTriggerEvent("push", push({ ref: "refs/heads/release/2.4" }))?.branch).toBe("release/2.4");
  });

  it("ignores tags, deletions, empty commits and deliveries without an installation", () => {
    expect(readGitTriggerEvent("push", push({ ref: "refs/tags/v1" }))).toBeNull();
    expect(readGitTriggerEvent("push", push({ deleted: true }))).toBeNull();
    expect(readGitTriggerEvent("push", push({ after: "0".repeat(40) }))).toBeNull();
    expect(readGitTriggerEvent("push", push({ installation: undefined }))).toBeNull();
    expect(readGitTriggerEvent("push", push({ repository: { full_name: "no-slash" } }))).toBeNull();
    expect(readGitTriggerEvent("pull_request", push())).toBeNull();
    expect(readGitTriggerEvent("push", null)).toBeNull();
  });

  it("reads a successful workflow run that a push started", () => {
    expect(readGitTriggerEvent("workflow_run", run())).toMatchObject({ event: "workflow_success", branch: "main", commitSha: SHA, workflowName: "CI" });
  });

  it("never reacts to failed runs, unfinished runs or runs a push didn't start (V19's own deploys)", () => {
    expect(readGitTriggerEvent("workflow_run", run({ conclusion: "failure" }))).toBeNull();
    expect(readGitTriggerEvent("workflow_run", { ...run(), action: "requested" })).toBeNull();
    expect(readGitTriggerEvent("workflow_run", run({ event: "workflow_dispatch" }))).toBeNull();
    expect(readGitTriggerEvent("workflow_run", run({ event: "pull_request" }))).toBeNull();
  });
});

describe("triggerMatches", () => {
  const facts = readGitTriggerEvent("push", push())!;
  it("matches repository case-insensitively and branch and event exactly", () => {
    expect(triggerMatches(row(), facts)).toBe(true);
    expect(triggerMatches(row({ branch: "Main" }), facts)).toBe(false);
    expect(triggerMatches(row({ event: "workflow_success" }), facts)).toBe(false);
    expect(triggerMatches(row({ repositoryFullName: "acme/web" }), facts)).toBe(false);
  });
  it("matches a named workflow only by that name", () => {
    const wf = readGitTriggerEvent("workflow_run", run())!;
    expect(triggerMatches(row({ event: "workflow_success", workflowName: "CI" }), wf)).toBe(true);
    expect(triggerMatches(row({ event: "workflow_success", workflowName: "Release" }), wf)).toBe(false);
    expect(triggerMatches(row({ event: "workflow_success" }), wf)).toBe(true);
  });
});

describe("validateGitTrigger", () => {
  it("accepts good triggers and explains bad ones", () => {
    expect(validateGitTrigger({ repositoryFullName: "acme/api", branch: "main", event: "push", workflowName: null })).toEqual([]);
    expect(validateGitTrigger({ repositoryFullName: "acme/api", branch: "main", event: "workflow_success", workflowName: "CI" })).toEqual([]);
    expect(validateGitTrigger({ repositoryFullName: "acme", branch: "a..b", event: "tag", workflowName: null })).toHaveLength(3);
    expect(validateGitTrigger({ repositoryFullName: "acme/api", branch: "main", event: "push", workflowName: "CI" })).toEqual(["A workflow name only applies to the workflow trigger."]);
    expect(validateGitTrigger({ repositoryFullName: "acme/api", branch: "-x", event: "push", workflowName: null })).toHaveLength(1);
  });
});

describe("describeGitTriggerOutcome", () => {
  it("speaks plainly", () => {
    expect(describeGitTriggerOutcome(null)).toBe("Not fired yet");
    expect(describeGitTriggerOutcome("dispatched")).toBe("Deployment started");
    expect(describeGitTriggerOutcome("deploy_approval_required")).toBe("Waiting for approval of this commit");
    expect(describeGitTriggerOutcome("source_ref_moved")).toBe("Refused: source ref moved");
  });
});

describe("fireGitDeployTriggers", () => {
  function deps(over: Partial<FireDeps> = {}): FireDeps & { calls: unknown[]; records: unknown[] } {
    const calls: unknown[] = [], records: unknown[] = [];
    return {
      calls, records,
      workspacesForInstallation: vi.fn(async () => ["org1"]),
      triggersFor: vi.fn(async () => [row(), row({ id: "t2", environmentId: "env2" })]),
      deploy: vi.fn(async (t, _f, key) => { calls.push([t.id, key]); return { outcome: "dispatched", executionId: `x-${t.id}` }; }),
      record: vi.fn(async (t, r) => { records.push([t.id, r.outcome, r.commitSha]); }),
      now: () => new Date("2026-12-03T00:00:00Z"),
      ...over,
    };
  }

  it("deploys every matching trigger once per commit", async () => {
    const d = deps();
    const fired = await fireGitDeployTriggers("push", push(), d);
    expect(fired).toEqual([{ triggerId: "t1", outcome: "dispatched" }, { triggerId: "t2", outcome: "dispatched" }]);
    expect(d.calls).toEqual([["t1", gitTriggerIdempotencyKey("t1", SHA)], ["t2", gitTriggerIdempotencyKey("t2", SHA)]]);
    expect(d.records).toEqual([["t1", "dispatched", SHA], ["t2", "dispatched", SHA]]);
    expect(d.workspacesForInstallation).toHaveBeenCalledWith("42");
  });

  it("does nothing for an installation no workspace owns", async () => {
    const d = deps({ workspacesForInstallation: vi.fn(async () => []) });
    expect(await fireGitDeployTriggers("push", push(), d)).toEqual([]);
    expect(d.triggersFor).not.toHaveBeenCalled();
  });

  it("never fires another workspace's trigger, even if storage returns it", async () => {
    const d = deps({ triggersFor: vi.fn(async () => [row({ organizationId: "org2" })]) });
    expect(await fireGitDeployTriggers("push", push(), d)).toEqual([]);
    expect(d.deploy).not.toHaveBeenCalled();
  });

  it("records a refusal and keeps going when one deploy throws or recording fails", async () => {
    const d = deps({
      deploy: vi.fn(async (t) => { if (t.id === "t1") throw new Error("boom"); return { outcome: "deploy_approval_required" }; }),
      record: vi.fn(async () => { throw new Error("db down"); }),
    });
    expect(await fireGitDeployTriggers("push", push(), d)).toEqual([{ triggerId: "t1", outcome: "deploy_failed" }, { triggerId: "t2", outcome: "deploy_approval_required" }]);
  });

  it("returns nothing when storage is unavailable", async () => {
    const d = deps({ triggersFor: vi.fn(async () => { throw new Error("db down"); }) });
    expect(await fireGitDeployTriggers("push", push(), d)).toEqual([]);
  });

  it("ignores events no trigger reacts to", async () => {
    const d = deps();
    expect(await fireGitDeployTriggers("push", push({ ref: "refs/tags/v1" }), d)).toEqual([]);
    expect(d.workspacesForInstallation).not.toHaveBeenCalled();
  });
});
