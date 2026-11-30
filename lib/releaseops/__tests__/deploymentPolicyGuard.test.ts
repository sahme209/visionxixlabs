import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveGitReference: vi.fn(),
  getPullRequestGovernanceEvidence: vi.fn(),
  getCommitCiStatus: vi.fn(),
  getCommitSignature: vi.fn(),
  findMergedPullRequestForCommit: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, data: null })),
}));

vi.mock("@/lib/connectors/github/githubWriteClient", () => ({
  resolveGitReference: mocks.resolveGitReference,
  getPullRequestGovernanceEvidence: mocks.getPullRequestGovernanceEvidence,
  getCommitCiStatus: mocks.getCommitCiStatus,
  getCommitSignature: mocks.getCommitSignature,
  findMergedPullRequestForCommit: mocks.findMergedPullRequestForCommit,
}));

import { evaluateDeploymentPolicy, type DeploymentPolicyRepo } from "../deploymentPolicyGuard";

const registered = { id: "repo_1", organizationId: "org-1", provider: "github", remoteOwner: "acme", remoteName: "widgets" };
const basePolicy: {
  id: string;
  branchPattern: string;
  requireReleaseTag: boolean;
  requireCodeowners: boolean;
  requirePrLink: boolean;
  requireChangeTicket: boolean;
  requirePromotionFromEnvironmentId: string | null;
  requireTestsPassing: boolean;
  priority: number;
} = {
  id: "policy_1",
  branchPattern: "release/*",
  requireReleaseTag: false,
  requireCodeowners: false,
  requirePrLink: false,
  requireChangeTicket: false,
  requirePromotionFromEnvironmentId: null,
  requireTestsPassing: false,
  priority: 100,
};

function makeRepo(
  policies: (typeof basePolicy)[] = [basePolicy],
  repositories = [registered],
  priorExecutions: Array<{ id: string; environmentId: string; sourceCommitSha: string | null; status: string; conclusion: string | null }> = [],
): DeploymentPolicyRepo {
  return {
    repository: { findMany: vi.fn(async () => repositories) },
    branchEnvironmentPolicy: { findMany: vi.fn(async () => policies) },
    deploymentExecution: {
      findFirst: vi.fn(async ({ where }) => priorExecutions.find((row) => row.id === where.id) ?? null),
    },
  };
}

const input = {
  organizationId: "org-1",
  environmentId: "env-1",
  owner: "acme",
  repo: "widgets",
  sourceRef: "release/2026-10",
  sourceKind: "branch" as const,
  installationToken: "scoped-token",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveGitReference.mockResolvedValue({ ok: true, data: { kind: "branch", ref: input.sourceRef, commitSha: "sha-1" } });
  mocks.getCommitCiStatus.mockResolvedValue({ ok: true, data: { state: "success", detailsUrl: "https://github.test/checks/1" } });
  mocks.getPullRequestGovernanceEvidence.mockResolvedValue({
    ok: true,
    data: {
      number: 42,
      state: "closed",
      mergedAt: "2026-10-07T12:00:00Z",
      headRef: input.sourceRef,
      baseRef: "main",
      headSha: "sha-1",
      mergeCommitSha: "merge-sha",
      approvedReviewCount: 1,
      codeOwnerReviewsRequired: true,
      linkedChangeTickets: ["CHG12345"],
      htmlUrl: "https://github.test/acme/widgets/pull/42",
    },
  });
});

describe("evaluateDeploymentPolicy", () => {
  describe("production controls", () => {
    it("fails closed when a production repository has no configured policy", async () => {
      const result = await evaluateDeploymentPolicy(makeRepo([], []), { ...input, requiredControlSet: "production" });
      expect(result).toEqual({ ok: false, error: "branch_policy_production_policy_required" });
      expect(mocks.resolveGitReference).not.toHaveBeenCalled();
    });

    it("rejects a weak production policy before resolving the ref", async () => {
      const result = await evaluateDeploymentPolicy(makeRepo([basePolicy]), { ...input, requiredControlSet: "production" });
      expect(result).toEqual({ ok: false, error: "branch_policy_production_controls_required", policyId: "policy_1" });
      expect(mocks.resolveGitReference).not.toHaveBeenCalled();
    });

    it("accepts only complete production evidence for the same promoted commit", async () => {
      const productionPolicy = {
        ...basePolicy,
        requirePrLink: true,
        requireTestsPassing: true,
        requirePromotionFromEnvironmentId: "env-dev",
      };
      const result = await evaluateDeploymentPolicy(
        makeRepo([productionPolicy], [registered], [
          { id: "exec-dev", environmentId: "env-dev", sourceCommitSha: "sha-1", status: "completed", conclusion: "success" },
        ]),
        { ...input, requiredControlSet: "production", promotedFromExecutionId: "exec-dev", pullRequestNumber: 42 },
      );
      expect(result).toEqual({
        ok: true,
        policyId: "policy_1",
        sourceCommitSha: "sha-1",
        pullRequestUrl: "https://github.test/acme/widgets/pull/42",
      });
    });
  });

  it("verifies the live ref but applies no policy when the repository has no policy record", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([], []), input);
    expect(result).toEqual({ ok: true, policyId: null, sourceCommitSha: "sha-1", pullRequestUrl: null });
    expect(mocks.resolveGitReference).toHaveBeenCalledOnce();
  });

  it("denies when configured policies do not match the requested ref", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo(), { ...input, sourceRef: "main" });
    expect(result).toEqual({ ok: false, error: "branch_policy_no_matching_ref" });
    expect(mocks.resolveGitReference).not.toHaveBeenCalled();
  });

  it("requires a tag when the matching policy says so", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([{ ...basePolicy, requireReleaseTag: true }]), input);
    expect(result).toEqual({ ok: false, error: "branch_policy_release_tag_required", policyId: "policy_1" });
  });

  it("allows a live matching ref when no extra evidence is required", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo(), input);
    expect(result).toEqual({ ok: true, policyId: "policy_1", sourceCommitSha: "sha-1", pullRequestUrl: null });
    expect(mocks.resolveGitReference).toHaveBeenCalledWith(expect.objectContaining({ installationToken: "scoped-token" }));
  });

  it("fails closed when a required pull request is missing", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([{ ...basePolicy, requirePrLink: true }]), input);
    expect(result).toEqual({ ok: false, error: "branch_policy_pull_request_required", policyId: "policy_1" });
  });

  it("uses the single merged PR that produced the commit when no number was given, and checks it the same way", async () => {
    mocks.findMergedPullRequestForCommit.mockResolvedValueOnce({ ok: true, data: 42 });
    const result = await evaluateDeploymentPolicy(makeRepo([{ ...basePolicy, requirePrLink: true }]), input);
    expect(result).toMatchObject({ ok: true, policyId: "policy_1", sourceCommitSha: "sha-1" });
    expect(mocks.getPullRequestGovernanceEvidence).toHaveBeenCalledWith(expect.objectContaining({ pullRequestNumber: 42 }));
  });

  it("still requires a number when the lookup fails or is ambiguous", async () => {
    mocks.findMergedPullRequestForCommit.mockRejectedValueOnce(new Error("github down"));
    expect(await evaluateDeploymentPolicy(makeRepo([{ ...basePolicy, requirePrLink: true }]), input)).toEqual({ ok: false, error: "branch_policy_pull_request_required", policyId: "policy_1" });
    expect(mocks.getPullRequestGovernanceEvidence).not.toHaveBeenCalled();
  });

  it("rejects PR evidence that does not identify the deployed commit", async () => {
    mocks.getPullRequestGovernanceEvidence.mockResolvedValue({
      ok: true,
      data: { mergedAt: "2026-10-07T12:00:00Z", headSha: "other", mergeCommitSha: "different" },
    });
    const result = await evaluateDeploymentPolicy(
      makeRepo([{ ...basePolicy, requirePrLink: true }]),
      { ...input, pullRequestNumber: 42 },
    );
    expect(result).toEqual({ ok: false, error: "branch_policy_pull_request_ref_mismatch", policyId: "policy_1" });
  });

  it("enforces live CODEOWNERS and change-ticket evidence", async () => {
    const result = await evaluateDeploymentPolicy(
      makeRepo([{ ...basePolicy, requirePrLink: true, requireCodeowners: true, requireChangeTicket: true }]),
      { ...input, pullRequestNumber: 42 },
    );
    expect(result).toEqual({
      ok: true,
      policyId: "policy_1",
      sourceCommitSha: "sha-1",
      pullRequestUrl: "https://github.test/acme/widgets/pull/42",
    });
    expect(mocks.getPullRequestGovernanceEvidence).toHaveBeenCalledWith(expect.objectContaining({ requireCodeowners: true }));
  });

  describe("pre-deploy test gate", () => {
    const testsPolicy = { ...basePolicy, requireTestsPassing: true };

    it("allows a deploy whose commit has a successful CI result", async () => {
      const result = await evaluateDeploymentPolicy(makeRepo([testsPolicy]), input);
      expect(result).toEqual({ ok: true, policyId: "policy_1", sourceCommitSha: "sha-1", pullRequestUrl: null });
      expect(mocks.getCommitCiStatus).toHaveBeenCalledWith(expect.objectContaining({ commitSha: "sha-1", installationToken: "scoped-token" }));
    });

    it("denies when the commit has no CI checks at all", async () => {
      mocks.getCommitCiStatus.mockResolvedValue({ ok: true, data: { state: "no_checks", detailsUrl: null } });
      const result = await evaluateDeploymentPolicy(makeRepo([testsPolicy]), input);
      expect(result).toEqual({ ok: false, error: "branch_policy_tests_required_no_checks", policyId: "policy_1" });
    });

    it("denies when CI is still running", async () => {
      mocks.getCommitCiStatus.mockResolvedValue({ ok: true, data: { state: "pending", detailsUrl: "https://github.test/checks/1" } });
      const result = await evaluateDeploymentPolicy(makeRepo([testsPolicy]), input);
      expect(result).toEqual({ ok: false, error: "branch_policy_tests_pending", policyId: "policy_1" });
    });

    it("denies when CI failed", async () => {
      mocks.getCommitCiStatus.mockResolvedValue({ ok: true, data: { state: "failure", detailsUrl: "https://github.test/checks/1" } });
      const result = await evaluateDeploymentPolicy(makeRepo([testsPolicy]), input);
      expect(result).toEqual({ ok: false, error: "branch_policy_tests_failed", policyId: "policy_1" });
    });

    it("denies closed when the CI status lookup itself fails", async () => {
      mocks.getCommitCiStatus.mockResolvedValue({ ok: false, error: "commit_status_unavailable: github_500" });
      const result = await evaluateDeploymentPolicy(makeRepo([testsPolicy]), input);
      expect(result).toEqual({ ok: false, error: "commit_status_unavailable: github_500", policyId: "policy_1" });
    });

    it("never calls the CI lookup when the policy doesn't require it", async () => {
      await evaluateDeploymentPolicy(makeRepo([basePolicy]), input);
      expect(mocks.getCommitCiStatus).not.toHaveBeenCalled();
    });
  });

  describe("promotion chain", () => {
    const promotionPolicy = { ...basePolicy, requirePromotionFromEnvironmentId: "env-dev" };

    it("denies when a promotion-required policy gets no promotedFromExecutionId", async () => {
      const result = await evaluateDeploymentPolicy(makeRepo([promotionPolicy]), input);
      expect(result).toEqual({ ok: false, error: "branch_policy_promotion_required", policyId: "policy_1" });
    });

    it("denies when the referenced prior execution does not exist", async () => {
      const result = await evaluateDeploymentPolicy(makeRepo([promotionPolicy]), { ...input, promotedFromExecutionId: "missing" });
      expect(result).toEqual({ ok: false, error: "branch_policy_promotion_execution_not_found", policyId: "policy_1" });
    });

    it("denies when the prior execution targeted a different environment", async () => {
      const repo = makeRepo([promotionPolicy], [registered], [
        { id: "exec_1", environmentId: "env-other", sourceCommitSha: "sha-1", status: "completed", conclusion: "success" },
      ]);
      const result = await evaluateDeploymentPolicy(repo, { ...input, promotedFromExecutionId: "exec_1" });
      expect(result).toEqual({ ok: false, error: "branch_policy_promotion_wrong_environment", policyId: "policy_1" });
    });

    it("denies when the prior execution did not succeed", async () => {
      const repo = makeRepo([promotionPolicy], [registered], [
        { id: "exec_1", environmentId: "env-dev", sourceCommitSha: "sha-1", status: "completed", conclusion: "failure" },
      ]);
      const result = await evaluateDeploymentPolicy(repo, { ...input, promotedFromExecutionId: "exec_1" });
      expect(result).toEqual({ ok: false, error: "branch_policy_promotion_not_successful", policyId: "policy_1" });
    });

    it("denies when the prior execution's commit does not match the deploy's resolved commit", async () => {
      const repo = makeRepo([promotionPolicy], [registered], [
        { id: "exec_1", environmentId: "env-dev", sourceCommitSha: "different-sha", status: "completed", conclusion: "success" },
      ]);
      const result = await evaluateDeploymentPolicy(repo, { ...input, promotedFromExecutionId: "exec_1" });
      expect(result).toEqual({ ok: false, error: "branch_policy_promotion_commit_mismatch", policyId: "policy_1" });
    });

    it("allows promotion when the prior execution succeeded against the right environment with the same commit", async () => {
      const repo = makeRepo([promotionPolicy], [registered], [
        { id: "exec_1", environmentId: "env-dev", sourceCommitSha: "sha-1", status: "completed", conclusion: "success" },
      ]);
      const result = await evaluateDeploymentPolicy(repo, { ...input, promotedFromExecutionId: "exec_1" });
      expect(result).toEqual({ ok: true, policyId: "policy_1", sourceCommitSha: "sha-1", pullRequestUrl: null });
    });
  });
});

describe("legacy ECS restart cannot provide artifact promotion evidence", () => {
  it("refuses caller-supplied promotion before GitHub/provider work even with no configured policies", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([], []), { ...input, requestedCapability: "legacy_ecs_restart", promotedFromExecutionId: "prior-success" });
    expect(result).toEqual({ ok: false, error: "branch_policy_promotion_artifact_unverified" });
    expect(mocks.resolveGitReference).not.toHaveBeenCalled();
  });
  it("refuses required promotion despite a successful same-source prior workflow", async () => {
    const repo = makeRepo([{ ...basePolicy, requirePromotionFromEnvironmentId: "env-dev" }], [registered], [{id:"prior",environmentId:"env-dev",sourceCommitSha:"sha-1",status:"completed",conclusion:"success"}]);
    const result = await evaluateDeploymentPolicy(repo, {...input,requestedCapability:"legacy_ecs_restart"});
    expect(result).toEqual({ok:false,error:"branch_policy_promotion_artifact_unverified",policyId:"policy_1"});
  });
  it("preserves ordinary branch-checked restart and existing generic policy behavior", async () => {
    expect(await evaluateDeploymentPolicy(makeRepo(), {...input,requestedCapability:"legacy_ecs_restart"})).toMatchObject({ok:true,sourceCommitSha:"sha-1"});
  });
});

describe("image deploys promote the exact verified artifact", () => {
  const digest = "sha256:" + "a".repeat(64);
  const policy = { ...basePolicy, requirePromotionFromEnvironmentId: "env-dev" };
  const prior = (over: Record<string, unknown> = {}) => ({ id: "exec_1", environmentId: "env-dev", sourceCommitSha: "sha-1", status: "completed", conclusion: "success", deployMode: "image", artifactDigest: digest, ...over });
  const imageInput = { ...input, requestedCapability: "ecs_image_deploy" as const, artifactDigest: digest, promotedFromExecutionId: "exec_1" };

  it("allows promotion of the same digest that succeeded in the required environment", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([policy], [registered], [prior()]), imageInput);
    expect(result).toMatchObject({ ok: true, sourceCommitSha: "sha-1" });
  });
  it("refuses a different digest even for the same commit", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([policy], [registered], [prior({ artifactDigest: "sha256:" + "c".repeat(64) })]), imageInput);
    expect(result).toEqual({ ok: false, error: "branch_policy_promotion_digest_mismatch", policyId: "policy_1" });
  });
  it("refuses to promote from a restart, which proves no artifact", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([policy], [registered], [prior({ deployMode: "restart", artifactDigest: null })]), imageInput);
    expect(result).toEqual({ ok: false, error: "branch_policy_promotion_artifact_unverified", policyId: "policy_1" });
  });
  it("refuses when the deploy itself has no digest", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([policy], [registered], [prior()]), { ...imageInput, artifactDigest: undefined });
    expect(result).toEqual({ ok: false, error: "branch_policy_promotion_artifact_unverified", policyId: "policy_1" });
  });
  it("still requires the earlier environment's success", async () => {
    const result = await evaluateDeploymentPolicy(makeRepo([policy], [registered], [prior({ conclusion: "failure" })]), imageInput);
    expect(result).toEqual({ ok: false, error: "branch_policy_promotion_not_successful", policyId: "policy_1" });
  });
});

describe("signed-commit branch policy", () => {
  const policy = { ...basePolicy, requireSignedCommits: true };
  it("allows a commit GitHub verified", async () => {
    mocks.getCommitSignature.mockResolvedValueOnce({ ok: true, data: { verified: true, reason: "valid" } });
    expect(await evaluateDeploymentPolicy(makeRepo([policy], [registered]), input)).toMatchObject({ ok: true, sourceCommitSha: "sha-1" });
    expect(mocks.getCommitSignature).toHaveBeenCalledWith(expect.objectContaining({ commitSha: "sha-1" }));
  });
  it("refuses an unsigned commit, and fails closed when GitHub can't say", async () => {
    mocks.getCommitSignature.mockResolvedValueOnce({ ok: true, data: { verified: false, reason: "unsigned" } });
    expect(await evaluateDeploymentPolicy(makeRepo([policy], [registered]), input)).toEqual({ ok: false, error: "branch_policy_unsigned_commit", policyId: "policy_1" });
    mocks.getCommitSignature.mockResolvedValueOnce({ ok: false, error: "commit_signature_unavailable: github_500" });
    expect(await evaluateDeploymentPolicy(makeRepo([policy], [registered]), input)).toEqual({ ok: false, error: "branch_policy_commit_signature_unavailable", policyId: "policy_1" });
  });
});
