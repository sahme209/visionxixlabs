import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveTenantScopedToken: vi.fn(),
  createBranch: vi.fn(),
  commitFile: vi.fn(),
  commitFiles: vi.fn(),
  createPullRequest: vi.fn(),
  dispatchWorkflow: vi.fn(),
  resolveGitReference: vi.fn(),
  getFile: vi.fn(),
  getRepositoryDefaultBranch: vi.fn(),
  reserveDeploymentDispatch: vi.fn(),
  releaseDeploymentDispatch: vi.fn(),
  settleDeploymentDispatch: vi.fn(),
}));

vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  resolveTenantScopedToken: mocks.resolveTenantScopedToken,
  parseRepositoryFullName: (value: string) => {
    const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(value);
    return match ? { owner: match[1], repo: match[2] } : null;
  },
}));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({
  createBranch: mocks.createBranch, commitFile: mocks.commitFile, commitFiles: mocks.commitFiles, createPullRequest: mocks.createPullRequest, dispatchWorkflow: mocks.dispatchWorkflow, getFile: mocks.getFile,
  getRepositoryDefaultBranch: mocks.getRepositoryDefaultBranch,
  resolveGitReference: mocks.resolveGitReference,
}));
vi.mock("@/lib/billing/deploymentDispatchReservation", () => ({
  reserveDeploymentDispatch: mocks.reserveDeploymentDispatch,
  releaseDeploymentDispatch: mocks.releaseDeploymentDispatch,
  settleDeploymentDispatch: mocks.settleDeploymentDispatch,
}));

import { executeApprovedAction, type ActionExecutionRepo } from "../actionApprovalResponder";

const target = { id: "target-1", provider: "aws", updatedAt: new Date("2026-10-16T00:00:00Z"), organizationId: "org-1", roleArn: "arn:aws:iam::123:role/x", region: "us-east-2", ecsCluster: "c", ecsService: "s" };
const review = { kind: "ecs_restart_target", organizationId: "org-1", environmentId: "env_1", environmentTier: "dev", targetId: target.id, provider: "aws", targetUpdatedAt: target.updatedAt.toISOString(), roleArn: target.roleArn, region: target.region, ecsCluster: target.ecsCluster, ecsService: target.ecsService };
const repo: ActionExecutionRepo = {
  durableAgentWorkflow:{findMany:vi.fn(async()=>[])},
  environment: { findUnique: vi.fn(async () => ({ id: "env_1", organizationId: "org-1", tier: "dev" })) },
  deploymentTarget: { findUnique: vi.fn(async () => ({ ...target })) },
  repository: { findMany: vi.fn(async () => []) },
  branchEnvironmentPolicy: { findMany: vi.fn(async () => []) },
};

beforeEach(() => {
  vi.clearAllMocks();
  (repo.durableAgentWorkflow!.findMany as any).mockResolvedValue([]);
  mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
  mocks.resolveGitReference.mockResolvedValue({ ok: true, data: { kind: "branch", ref: "main", commitSha: "sha-main" } });
  mocks.getRepositoryDefaultBranch.mockResolvedValue({ ok: true, data: "main" });
  mocks.reserveDeploymentDispatch.mockResolvedValue({ ok: true, reused: false, reservation: { id: "exec-1" }, planId: "free", used: 0, limit: 10 });
  mocks.releaseDeploymentDispatch.mockResolvedValue(true);
  mocks.settleDeploymentDispatch.mockResolvedValue(false);
});

describe("executeApprovedAction", () => {
  it.each(["workflow_dispatch_failed: fetch failed", "workflow_dispatch_failed: github_503: unavailable"])("preserves the Agent deployment reservation for an uncertain dispatch: %s", async (error) => {
    mocks.dispatchWorkflow.mockResolvedValue({ ok: false, error });
    expect(await executeApprovedAction(repo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "action-uncertain"))
      .toEqual({ ok: false, error: "deployment_outcome_unknown" });
    expect(mocks.releaseDeploymentDispatch).not.toHaveBeenCalled();
  });

  it("releases the Agent deployment reservation after a definite provider rejection", async () => {
    mocks.dispatchWorkflow.mockResolvedValue({ ok: false, error: "workflow_dispatch_failed: github_422: invalid ref" });
    expect(await executeApprovedAction(repo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "action-rejected"))
      .toEqual({ ok: false, error: "workflow_dispatch_failed: github_422: invalid ref" });
    expect(mocks.releaseDeploymentDispatch).toHaveBeenCalledWith(expect.anything(), "org-1", "exec-1");
  });


  it("rejects an older sensitive-file proposal even when it has valid review metadata", async () => {
    const result = await executeApprovedAction(repo, "org-1", "commit_github_file", {
      repositoryFullName: "acme/widgets", branch: "fix", path: ".env.production", content: "fixture", message: "Fixture",
      _review: { kind: "github_file", baseSha: "fixture-sha", baseContent: "fixture", htmlUrl: null },
    });
    expect(result).toEqual({ ok: false, error: "sensitive_repository_file" });
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    expect(mocks.commitFile).not.toHaveBeenCalled();
  });

  it("rejects an older multi-file sensitive proposal before resolving credentials", async () => {
    const result = await executeApprovedAction(repo, "org-1", "commit_github_files", {
      repositoryFullName: "acme/widgets", branch: "fix", message: "Fixture",
      files: [{ path: "src/app.ts", content: "fixture" }, { path: "secrets/prod.json", content: "fixture" }],
      _review: { kind: "github_files", files: [{ path: "src/app.ts", baseSha: "app", baseContent: "fixture" }, { path: "secrets/prod.json", baseSha: "config", baseContent: "fixture" }] },
    });
    expect(result).toEqual({ ok: false, error: "sensitive_repository_file" });
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    expect(mocks.commitFiles).not.toHaveBeenCalled();
  });
  it("rejects an unknown tool name", async () => {
    const result = await executeApprovedAction(repo, "org-1", "delete_everything", {});
    expect(result.ok).toBe(false);
  });

  it("create_github_branch calls the real write function with a scoped token", async () => {
    mocks.createBranch.mockResolvedValue({ ok: true, data: { ref: "refs/heads/x", sha: "abc" } });
    const result = await executeApprovedAction(repo, "org-1", "create_github_branch", { repositoryFullName: "acme/widgets", baseBranch: "main", newBranchName: "fix" });
    expect(result).toEqual({ ok: true, result: { ref: "refs/heads/x", sha: "abc" } });
    expect(mocks.createBranch).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "widgets", installationToken: "installation-token" }));
  });

  it("commit_github_file rejects an incomplete payload before calling GitHub", async () => {
    const result = await executeApprovedAction(repo, "org-1", "commit_github_file", { repositoryFullName: "acme/widgets" });
    expect(result).toEqual({ ok: false, error: "invalid_payload" });
    expect(mocks.commitFile).not.toHaveBeenCalled();
  });

  it("passes the server-reviewed base SHA into the GitHub commit", async () => {
    mocks.commitFile.mockResolvedValue({ ok: true, data: { sha: "new", htmlUrl: "https://github.test/file" } });
    await executeApprovedAction(repo, "org-1", "commit_github_file", {
      repositoryFullName: "acme/widgets", branch: "fix", path: "src/app.ts", content: "new", message: "Update app",
      _review: { kind: "github_file", baseSha: "reviewed-sha", baseContent: "old", htmlUrl: "https://github.test/old" },
    });
    expect(mocks.commitFile).toHaveBeenCalledWith(expect.objectContaining({ expectedSha: "reviewed-sha" }));
  });

  it.each([undefined, { kind: "github_file", baseContent: "old" }, { kind: "github_file", baseSha: 42, baseContent: "old" }])("rejects missing or malformed single-file review evidence %j before contacting GitHub", async (_review) => {
    const result = await executeApprovedAction(repo, "org-1", "commit_github_file", {
      repositoryFullName: "acme/widgets", branch: "fix", path: "src/app.ts", content: "new", message: "Update app", _review,
    });
    expect(result).toEqual({ ok: false, error: "file_review_required" });
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    expect(mocks.commitFile).not.toHaveBeenCalled();
  });

  it("preserves reviewed new-file creation with an explicit absent base SHA", async () => {
    mocks.commitFile.mockResolvedValue({ ok: true, data: { sha: "new", htmlUrl: "https://github.test/file" } });
    const result = await executeApprovedAction(repo, "org-1", "commit_github_file", {
      repositoryFullName: "acme/widgets", branch: "fix", path: "src/new.ts", content: "new", message: "Add file",
      _review: { kind: "github_file", baseSha: null, baseContent: "", htmlUrl: null },
    });
    expect(result.ok).toBe(true);
    expect(mocks.commitFile).toHaveBeenCalledWith(expect.objectContaining({ expectedSha: null }));
  });

  it("commits multiple reviewed files atomically on a non-default branch", async () => {
    mocks.commitFiles.mockResolvedValue({ ok: true, data: { sha: "commit", htmlUrl: "https://github.test/commit", fileCount: 2 } });
    const result = await executeApprovedAction(repo, "org-1", "commit_github_files", {
      repositoryFullName: "acme/widgets", branch: "axiom/change", message: "Update feature",
      files: [{ path: "src/a.ts", content: "new a" }, { path: "src/b.ts", content: "new b" }],
      _review: { kind: "github_files", files: [
        { path: "src/a.ts", baseSha: "a-sha", baseContent: "old a", htmlUrl: null },
        { path: "src/b.ts", baseSha: null, baseContent: "", htmlUrl: null },
      ] },
    });
    expect(result.ok).toBe(true);
    expect(mocks.commitFiles).toHaveBeenCalledWith(expect.objectContaining({
      files: [{ path: "src/a.ts", content: "new a", expectedSha: "a-sha" }, { path: "src/b.ts", content: "new b", expectedSha: null }],
    }));
  });

  it("commit_github_files passes a reviewed delete through, and refuses a delete of a file that was not there", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.getRepositoryDefaultBranch.mockResolvedValue({ ok: true, data: "main" });
    mocks.commitFiles.mockResolvedValue({ ok: true, data: { sha: "c", htmlUrl: "u", fileCount: 1 } });
    const ok = await executeApprovedAction(repo, "org-1", "commit_github_files", {
      repositoryFullName: "acme/widgets", branch: "v19/cleanup", message: "Remove dead file",
      files: [{ path: "src/dead.ts", content: "", delete: true }],
      _review: { kind: "github_files", files: [{ path: "src/dead.ts", baseSha: "dead-sha", baseContent: "old", htmlUrl: null }] },
    });
    expect(ok.ok).toBe(true);
    expect(mocks.commitFiles).toHaveBeenCalledWith(expect.objectContaining({ files: [{ path: "src/dead.ts", content: "", expectedSha: "dead-sha", delete: true }] }));
    mocks.commitFiles.mockClear();
    const missing = await executeApprovedAction(repo, "org-1", "commit_github_files", {
      repositoryFullName: "acme/widgets", branch: "v19/cleanup", message: "Remove",
      files: [{ path: "src/gone.ts", content: "", delete: true }],
      _review: { kind: "github_files", files: [{ path: "src/gone.ts", baseSha: null, baseContent: "", htmlUrl: null }] },
    });
    expect(missing).toEqual({ ok: false, error: "invalid_payload" });
    expect(mocks.commitFiles).not.toHaveBeenCalled();
  });

  it("open_github_pull_request surfaces a GitHub failure as an error, not a thrown exception", async () => {
    mocks.createPullRequest.mockResolvedValue({ ok: false, error: "pull_request_create_failed: github_422" });
    const result = await executeApprovedAction(repo, "org-1", "open_github_pull_request", { repositoryFullName: "acme/widgets", head: "fix", base: "main", title: "Fix" });
    expect(result).toEqual({ ok: false, error: "pull_request_create_failed: github_422" });
  });

  it("trigger_aws_deploy 404s when the environment doesn't belong to this org", async () => {
    const otherOrgRepo: ActionExecutionRepo = {
      durableAgentWorkflow:repo.durableAgentWorkflow,
      environment: { findUnique: vi.fn(async () => ({ id: "env_1", organizationId: "other_org", tier: "dev" })) },
      deploymentTarget: { findUnique: vi.fn() },
      repository: { findMany: vi.fn(async () => []) },
      branchEnvironmentPolicy: { findMany: vi.fn(async () => []) },
    };
    const result = await executeApprovedAction(otherOrgRepo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "test-action");
    expect(result).toEqual({ ok: false, error: "environment_not_found" });
  });

  it("trigger_aws_deploy fails closed when no deploy target is configured", async () => {
    const noTargetRepo: ActionExecutionRepo = {
      durableAgentWorkflow:repo.durableAgentWorkflow,
      environment: { findUnique: vi.fn(async () => ({ id: "env_1", organizationId: "org-1", tier: "dev" })) },
      deploymentTarget: { findUnique: vi.fn(async () => null) },
      repository: { findMany: vi.fn(async () => []) },
      branchEnvironmentPolicy: { findMany: vi.fn(async () => []) },
    };
    const result = await executeApprovedAction(noTargetRepo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "test-action");
    expect(result).toEqual({ ok: false, error: "deployment_target_not_configured" });
  });

  it("trigger_aws_deploy denies a promotion-required policy with no promotedFromExecutionId, even without deploymentExecution storage wired in", async () => {
    const promotionRepo: ActionExecutionRepo = {
      durableAgentWorkflow:repo.durableAgentWorkflow,
      environment: { findUnique: vi.fn(async () => ({ id: "env_1", organizationId: "org-1", tier: "dev" })) },
      deploymentTarget: { findUnique: vi.fn(async () => ({ ...target })) },
      repository: { findMany: vi.fn(async () => [{ id: "repo_1", organizationId: "org-1", provider: "github", remoteOwner: "acme", remoteName: "widgets" }]) },
      branchEnvironmentPolicy: {
        findMany: vi.fn(async () => [{
          id: "policy_1", branchPattern: "main", requireReleaseTag: false, requireCodeowners: false,
          requirePrLink: false, requireChangeTicket: false, requirePromotionFromEnvironmentId: "env_dev",
          requireTestsPassing: false, priority: 100,
        }]),
      },
    };
    const result = await executeApprovedAction(promotionRepo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "test-action");
    expect(result).toEqual({ ok: false, error: "branch_policy_promotion_artifact_unverified" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("trigger_aws_deploy dispatches the workflow with the target's own config", async () => {
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "123", runUrl: "https://api.github.test/runs/123", htmlUrl: "https://github.test/runs/123" } });
    const result = await executeApprovedAction(repo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "test-action");
    expect(result).toEqual({ ok: true, result: { dispatched: true, evidence: deploymentEvidence("service_restart"), execution: null, trackingAvailable: false, policyId: null, sourceRef: "main", sourceKind: "branch" } });
    expect(mocks.dispatchWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      inputs: { role_arn: "arn:aws:iam::123:role/x", region: "us-east-2", cluster: "c", service: "s" },
    }));
  });

  it("trigger_aws_deploy stops after policy evaluation when a deployment claim cannot be reserved", async () => {
    mocks.reserveDeploymentDispatch.mockResolvedValue({ ok: false, error: "deployment_quota_unavailable" });
    const result = await executeApprovedAction(repo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "user-1", "test-action");
    expect(result).toEqual({ ok: false, error: "deployment_quota_unavailable" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });
});

describe("reviewed ECS restart target binding", () => {
  beforeEach(() => { mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: null, htmlUrl: null } }); });
  it("rejects historical proposals without trusted target evidence before token/provider IO", async () => {
    expect(await executeApprovedAction(repo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1" }, "reviewer", "old"))
      .toEqual({ ok: false, error: "deployment_target_review_stale" });
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled(); expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });
  it.each(["roleArn", "region", "ecsCluster", "ecsService", "targetUpdatedAt", "targetId", "environmentTier", "organizationId"])("rejects a changed %s before dispatch", async (field) => {
    expect(await executeApprovedAction(repo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: { ...review, [field]: "changed" } }, "reviewer", "stale"))
      .toEqual({ ok: false, error: "deployment_target_review_stale" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled(); expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
  });
  it("rechecks target after policy and reservation IO; never sends changed target", async () => {
    const findUnique = vi.fn().mockResolvedValue({ ...target });
    const changingRepo = { ...repo, deploymentTarget: { findUnique } };
    mocks.reserveDeploymentDispatch.mockImplementationOnce(async () => {
      findUnique.mockResolvedValue({ ...target, ecsService: "other-service", updatedAt: new Date("2026-10-16T01:00:00Z") });
      return { ok: true, reused: false, reservation: { id: "held" } };
    });
    expect(await executeApprovedAction(changingRepo, "org-1", "trigger_aws_deploy", { repositoryFullName: "acme/widgets", environmentId: "env_1", _review: review }, "reviewer", "late"))
      .toEqual({ ok: false, error: "deployment_target_review_stale" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled(); expect(mocks.releaseDeploymentDispatch).toHaveBeenCalledWith(changingRepo, "org-1", "held");
  });
});

it("refuses enrolled Agent execution before resolving a token or calling GitHub",async()=>{mocks.createBranch.mockResolvedValue({ok:true,data:{ref:"feature",sha:"synthetic"}});(repo.durableAgentWorkflow!.findMany as any).mockResolvedValue([{id:"governance_active_x",organizationId:"org-1",workflowKind:"governance_baseline_active_v1"}]);expect(await executeApprovedAction(repo,"org-1","create_github_branch",{repositoryFullName:"acme/widgets",baseBranch:"main",newBranchName:"feature"})).toEqual({ok:false,error:"governance_execution_coverage_unavailable"});expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();expect(mocks.createBranch).not.toHaveBeenCalled()});

it("binds the Agent final write callback to fresh tenant enrollment rather than proposal-time access",async()=>{mocks.resolveTenantScopedToken.mockImplementationOnce(async()=>{(repo.durableAgentWorkflow!.findMany as any).mockResolvedValue([{id:"governance_active_x",organizationId:"org-1",workflowKind:"governance_baseline_active_v1"}]);return{ok:true,token:"synthetic"}});mocks.createBranch.mockImplementationOnce(async(input:any)=>{await expect(input.beforeWrite()).rejects.toThrow("governance_execution_coverage_unavailable");return{ok:false,error:"github_write_authority_unavailable"}});expect(await executeApprovedAction(repo,"org-1","create_github_branch",{repositoryFullName:"acme/widgets",baseBranch:"main",newBranchName:"feature"})).toEqual({ok:false,error:"github_write_authority_unavailable"});expect(mocks.createBranch).toHaveBeenCalledOnce()});
