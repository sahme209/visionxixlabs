import { describe, expect, it } from "vitest";
import { classifyDevSandboxWrite, isAgentWorkBranch, isProtectedAutomationPath } from "../devSandbox";

const allowed = { buildModeAllowed: true, targetsProdEnvironment: false };

describe("Build mode dev sandbox", () => {
  it("runs branch, commit and pull-request work on the Agent's own v19/ branches", () => {
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "create_github_branch", args: { baseBranch: "main", newBranchName: "v19/add-search" } })).toEqual({ kind: "run_now" });
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "commit_github_file", args: { branch: "v19/add-search", path: "src/search.ts" } })).toEqual({ kind: "run_now" });
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "commit_github_files", args: { branch: "axiom/legacy", files: [{ path: "a.ts" }, { path: "b.ts" }] } })).toEqual({ kind: "run_now" });
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "open_github_pull_request", args: { head: "v19/add-search", base: "main" } })).toEqual({ kind: "run_now" });
  });

  it("needs an approval for any other branch", () => {
    for (const branch of ["main", "release/1.0", "v19/", "feature/v19/x", undefined]) {
      expect(classifyDevSandboxWrite({ ...allowed, toolName: "commit_github_file", args: { branch, path: "a.ts" } })).toEqual({ kind: "needs_approval", reason: "not_an_agent_branch" });
    }
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "create_github_branch", args: { baseBranch: "main", newBranchName: "hotfix" } }).kind).toBe("needs_approval");
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "open_github_pull_request", args: { head: "main", base: "release" } }).kind).toBe("needs_approval");
  });

  it("never runs CI/CD or repository automation changes without an approval", () => {
    for (const path of [".github/workflows/deploy.yml", "./.github/CODEOWNERS", ".GitHub/actions/x/action.yml", ".gitlab-ci.yml", ".circleci/config.yml", "Jenkinsfile", "azure-pipelines.yml", "CODEOWNERS", ".v19/policy.yml"]) {
      expect(isProtectedAutomationPath(path)).toBe(true);
    }
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "commit_github_files", args: { branch: "v19/x", files: [{ path: "src/a.ts" }, { path: ".github/workflows/ci.yml" }] } })).toEqual({ kind: "needs_approval", reason: "protected_path" });
    expect(isProtectedAutomationPath("src/github/client.ts")).toBe(false);
  });

  it("keeps deployments, environments, identity and production gated", () => {
    for (const toolName of ["trigger_aws_deploy", "create_environment", "configure_deployment_target", "connect_identity_provider"]) {
      expect(classifyDevSandboxWrite({ ...allowed, toolName, args: { branch: "v19/x" } })).toEqual({ kind: "needs_approval", reason: "not_a_repository_write" });
    }
    expect(classifyDevSandboxWrite({ buildModeAllowed: true, targetsProdEnvironment: true, toolName: "commit_github_file", args: { branch: "v19/x", path: "a.ts" } })).toEqual({ kind: "needs_approval", reason: "targets_production" });
  });

  it("does nothing on its own when the admin turned Build mode off", () => {
    expect(classifyDevSandboxWrite({ buildModeAllowed: false, targetsProdEnvironment: false, toolName: "commit_github_file", args: { branch: "v19/x", path: "a.ts" } })).toEqual({ kind: "needs_approval", reason: "build_mode_off" });
  });

  it("rejects malformed multi-file input", () => {
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "commit_github_files", args: { branch: "v19/x", files: [{ path: 1 }] } }).kind).toBe("needs_approval");
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "commit_github_files", args: { branch: "v19/x", files: [] } }).kind).toBe("needs_approval");
    expect(isAgentWorkBranch(42)).toBe(false);
  });
});

describe("Build mode shipping tools", () => {
  it("runs merge and V19 Hosting deploys in Build mode because each carries its own per-commit approval gate", () => {
    expect(classifyDevSandboxWrite({ ...allowed, toolName: "merge_github_pull_request", args: { repositoryFullName: "acme/app", pullRequestNumber: 3 } })).toEqual({ kind: "run_now" });
    expect(classifyDevSandboxWrite({ ...allowed, targetsProdEnvironment: true, toolName: "deploy_hosting_app", args: { appId: "a", environmentId: "prod", ref: "main" } })).toEqual({ kind: "run_now" });
  });

  it("still needs Build mode switched on", () => {
    expect(classifyDevSandboxWrite({ buildModeAllowed: false, targetsProdEnvironment: false, toolName: "deploy_hosting_app", args: {} })).toEqual({ kind: "needs_approval", reason: "build_mode_off" });
  });
});
