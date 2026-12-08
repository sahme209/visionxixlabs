import { describe, expect, it } from "vitest";
import { serializeDeploymentExecution, type DeploymentExecutionRow } from "../deploymentExecutionResponder";

describe("serializeDeploymentExecution", () => {
  it("preserves the exact governed source and review evidence", () => {
    const row: DeploymentExecutionRow = {
      id: "exec_1",
      organizationId: "org_1",
      idempotencyKey: "deploy_1",
      environmentId: "env_prod",
      repositoryFullName: "acme/widgets",
      sourceRef: "release/2026-10-07",
      sourceKind: "branch",
      sourceCommitSha: "0123456789abcdef",
      branchPolicyId: "policy_1",
      promotedFromExecutionId: null,
      pullRequestUrl: "https://github.com/acme/widgets/pull/42",
      workflowRunId: "run_1",
      workflowUrl: "https://github.com/acme/widgets/actions/runs/1",
      source: "desktop",
      triggeredByUserId: "user_1",
      status: "queued",
      conclusion: null,
      rollbackStatus: "not_started",
      lastObservedAt: null,
      completedAt: null,
      createdAt: new Date("2026-10-07T20:00:00.000Z"),
      updatedAt: new Date("2026-10-07T20:01:00.000Z"),
    };

    row.status = "completed"; row.conclusion = "success"; row.rollbackStatus = "succeeded";
    expect(serializeDeploymentExecution(row).evidence).toEqual({operation:"unknown",statusScope:"github_workflow",sourceArtifactVerified:false,applicationHealthVerified:false,rollbackImageVerified:false});
    expect(serializeDeploymentExecution(row)).toMatchObject({
      sourceRef: "release/2026-10-07",
      sourceKind: "branch",
      sourceCommitSha: "0123456789abcdef",
      branchPolicyId: "policy_1",
      pullRequestUrl: "https://github.com/acme/widgets/pull/42",
      createdAt: "2026-10-07T20:00:00.000Z",
      updatedAt: "2026-10-07T20:01:00.000Z",
    });
  });

  it("carries the build digest of a listed workflow deploy, so promotion can tell which deploys have one", () => {
    const base = { id: "e", organizationId: "o", idempotencyKey: null, environmentId: "env_stage", repositoryFullName: "acme/web", sourceRef: "main", sourceKind: "branch", sourceCommitSha: "abc", branchPolicyId: null, promotedFromExecutionId: null, pullRequestUrl: null, workflowRunId: null, workflowUrl: null, source: "desktop", triggeredByUserId: "u", status: "completed", conclusion: "success", rollbackStatus: "not_started", lastObservedAt: null, completedAt: null, createdAt: new Date(0), updatedAt: new Date(0) } satisfies DeploymentExecutionRow;
    expect(serializeDeploymentExecution({ ...base, deployMode: "workflow", artifactDigest: "sha256:aa" }).evidence).toMatchObject({ requestedOperation: "workflow_deploy", requestedArtifactDigest: "sha256:aa" });
    expect(serializeDeploymentExecution({ ...base, deployMode: "workflow", artifactDigest: null }).evidence.requestedArtifactDigest).toBeUndefined();
    expect(serializeDeploymentExecution({ ...base, deployMode: "restart", artifactDigest: "sha256:aa" }).evidence.requestedArtifactDigest).toBeUndefined();
  });
});
