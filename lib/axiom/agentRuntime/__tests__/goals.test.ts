import { describe, expect, it } from "vitest";
import { GOAL_MAX_HOURS, goalAdmission, goalLegModel, goalLegPrompt, goalLegUsage, goalView, goalLegRefusal, goalLegVerdict, goalMayRunWrite, goalPlan, parseGoalSpec } from "../goals";

describe("agent goals kernel", () => {
  it("accepts a goal and defaults to two hours", () => {
    expect(parseGoalSpec({ title: " Green  tests ", goal: "Get the tests green on v19/fix and open a pull request." })).toEqual({ ok: true, spec: { title: "Green tests", goal: "Get the tests green on v19/fix and open a pull request.", repositoryFullName: null, hours: 2 } });
    expect(parseGoalSpec({ title: "t", goal: "g", repositoryFullName: "acme/app", hours: GOAL_MAX_HOURS })).toMatchObject({ ok: true, spec: { repositoryFullName: "acme/app", hours: 8 } });
  });
  it("refuses bad or extra arguments", () => {
    expect(parseGoalSpec({ title: "t", goal: "" })).toEqual({ ok: false, error: "goal_text_invalid" });
    expect(parseGoalSpec({ title: "", goal: "g" })).toEqual({ ok: false, error: "goal_title_invalid" });
    expect(parseGoalSpec({ title: "t", goal: "g", hours: 9 })).toEqual({ ok: false, error: "goal_hours_invalid" });
    expect(parseGoalSpec({ title: "t", goal: "g", hours: 1.5 })).toEqual({ ok: false, error: "goal_hours_invalid" });
    expect(parseGoalSpec({ title: "t", goal: "g", repositoryFullName: "not a repo" })).toEqual({ ok: false, error: "goal_repository_invalid" });
    expect(parseGoalSpec({ title: "t", goal: "g", asUser: "someone-else" })).toEqual({ ok: false, error: "goal_args_invalid" });
  });
  it("allows one open goal per person and three per workspace", () => {
    expect(goalAdmission(0, 2)).toBe("ok");
    expect(goalAdmission(1, 1)).toBe("goal_already_running");
    expect(goalAdmission(0, 3)).toBe("goal_workspace_limit_reached");
  });
  it("reads a stored plan back defensively", () => {
    expect(goalPlan([{ text: "Read the failing test", status: "completed" }, { nope: 1 }, null, "x"])).toEqual([{ text: "Read the failing test", status: "completed" }]);
    expect(goalPlan("not a list")).toEqual([]);
  });
  it("builds a leg request with the plan, the note and the rules", () => {
    const prompt = goalLegPrompt({ title: "Green tests", goal: "Fix the tests", repositoryFullName: "acme/app", plan: [{ text: "Fix parser", status: "in_progress" }], notes: "Run sbx_1 was still going.", legCount: 2, deadlineAt: new Date("2026-12-07T12:30:00Z") }, new Date("2026-12-07T12:00:00Z"));
    expect(prompt).toContain("leg 3 of at most 40");
    expect(prompt).toContain("about 30 minutes left");
    expect(prompt).toContain("- [in_progress] Fix parser");
    expect(prompt).toContain("Run sbx_1 was still going.");
    expect(prompt).toContain("Never merge, deploy");
    expect(prompt).toContain("GOAL CONTINUE:");
    expect(goalLegPrompt({ title: "t", goal: "g", repositoryFullName: null, plan: null, notes: null, legCount: 0, deadlineAt: new Date(0) }, new Date(1000))).toContain("call update_plan first");
  });
  it("reads the last GOAL line of a reply", () => {
    expect(goalLegVerdict("Work.\n\nGOAL DONE: Tests pass in sbx_2; pull request 12 is open on v19/fix.")).toEqual({ kind: "done", text: "Tests pass in sbx_2; pull request 12 is open on v19/fix." });
    expect(goalLegVerdict("**GOAL BLOCKED:** I need the API base URL.")).toEqual({ kind: "blocked", text: "I need the API base URL." });
    expect(goalLegVerdict("GOAL DONE: maybe\nActually not.\nGOAL CONTINUE: branch v19/fix, run sbx_3 pending\nnext: read it")).toEqual({ kind: "continue", text: "branch v19/fix, run sbx_3 pending\nnext: read it" });
  });
  it("continues with the reply as the note when no GOAL line was given", () => {
    expect(goalLegVerdict("I committed the parser fix.")).toEqual({ kind: "continue", text: "I committed the parser fix." });
    // Talking about a finished goal mid-sentence is not a verdict.
    expect(goalLegVerdict("The GOAL DONE: line comes later.").kind).toBe("continue");
  });
  it("refuses a leg when the person or the workspace no longer allows it", () => {
    const ok = { isMember: true, canWrite: true, agentEnabled: true, devBranchWrites: true, backgroundGoals: true };
    expect(goalLegRefusal(ok)).toBeNull();
    expect(goalLegRefusal({ ...ok, isMember: false })).toContain("no longer a member");
    expect(goalLegRefusal({ ...ok, canWrite: false })).toContain("role");
    expect(goalLegRefusal({ ...ok, agentEnabled: false })).toContain("Agent is switched off");
    expect(goalLegRefusal({ ...ok, backgroundGoals: false })).toContain("Background goals");
    expect(goalLegRefusal({ ...ok, devBranchWrites: false })).toContain("Build mode");
  });
  it("lets a goal write only to the Agent's own branches, outside CI/CD paths", () => {
    expect(goalMayRunWrite("create_github_branch", { repositoryFullName: "a/b", baseBranch: "main", newBranchName: "v19/fix" })).toBe(true);
    expect(goalMayRunWrite("commit_github_file", { branch: "v19/fix", path: "src/a.ts", content: "x" })).toBe(true);
    expect(goalMayRunWrite("open_github_pull_request", { head: "v19/fix", base: "main" })).toBe(true);
    expect(goalMayRunWrite("commit_github_file", { branch: "main", path: "src/a.ts", content: "x" })).toBe(false);
    expect(goalMayRunWrite("commit_github_file", { branch: "v19/fix", path: ".github/workflows/ci.yml", content: "x" })).toBe(false);
    expect(goalMayRunWrite("commit_github_files", { branch: "v19/fix", files: [{ path: "a.ts", content: "x" }, { path: ".v19/ci.json", content: "{}" }] })).toBe(false);
    expect(goalMayRunWrite("open_github_pull_request", { head: "feature/x", base: "main" })).toBe(false);
    expect(goalMayRunWrite("commit_github_file", { branch: "v19/fix", path: "a.ts", content: "x" }, true)).toBe(false);
  });
  it("never lets a goal merge, deploy or change settings", () => {
    for (const tool of ["merge_github_pull_request", "deploy_hosting_app", "trigger_aws_deploy", "create_environment", "configure_deployment_target", "connect_identity_provider"]) {
      expect(goalMayRunWrite(tool, { head: "v19/fix", branch: "v19/fix", newBranchName: "v19/fix" })).toBe(false);
    }
  });
});

describe("goalLegModel", () => {
  it("uses the admin's background model while it is still approved", () => {
    expect(goalLegModel("anthropic/claude-haiku-4.5", ["anthropic/claude-sonnet-4.5", "anthropic/claude-haiku-4.5"])).toBe("anthropic/claude-haiku-4.5");
  });
  it("has no preference when nothing was chosen", () => {
    expect(goalLegModel(null, ["anthropic/claude-haiku-4.5"])).toBeUndefined();
  });
  it("falls back to the Agent's own model once the choice leaves the approved list", () => {
    expect(goalLegModel("anthropic/claude-haiku-4.5", ["anthropic/claude-sonnet-4.5"])).toBeUndefined();
    expect(goalLegModel("anthropic/claude-haiku-4.5", [])).toBeUndefined();
  });
});

describe("goal usage", () => {
  it("counts a leg's model calls and the tokens the provider reported", () => {
    expect(goalLegUsage({ decisionSteps: 4, inputTokens: 12000, outputTokens: 900 }, "anthropic/claude-haiku-4.5")).toEqual({ modelCalls: 4, inputTokens: 12000, outputTokens: 900, model: "anthropic/claude-haiku-4.5" });
  });
  it("counts unreported tokens as zero instead of guessing, and names no model when the Agent's own was used", () => {
    expect(goalLegUsage({ decisionSteps: 2, inputTokens: null, outputTokens: null }, undefined)).toEqual({ modelCalls: 2, inputTokens: 0, outputTokens: 0, model: null });
  });
  it("is nothing when the leg never reached a model", () => {
    expect(goalLegUsage(undefined, "anthropic/claude-haiku-4.5")).toBeNull();
    expect(goalLegUsage({ decisionSteps: 0 }, undefined)).toBeNull();
  });
  it("shows a goal's running usage, and zeros for a row from before the columns existed", () => {
    const base = { id: "g1", organizationId: "org", createdByUserId: "u1", conversationId: "c1", title: "T", goal: "G", repositoryFullName: null, status: "active", plan: null, notes: null, lastSummary: null, legCount: 2, consecutiveFailures: 0, nextRunAt: new Date(0), deadlineAt: new Date(0), finishedAt: null, createdAt: new Date(0) };
    expect(goalView({ ...base, modelCalls: 7, inputTokens: 30000, outputTokens: 2000, lastModel: "anthropic/claude-haiku-4.5" }).usage).toEqual({ modelCalls: 7, inputTokens: 30000, outputTokens: 2000, model: "anthropic/claude-haiku-4.5" });
    expect(goalView(base).usage).toEqual({ modelCalls: 0, inputTokens: 0, outputTokens: 0, model: null });
  });
});
