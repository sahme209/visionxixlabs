import "server-only";
import { deploymentEvidence } from "./deploymentEvidence";

export interface DeploymentExecutionRow {
  id: string;
  organizationId: string;
  idempotencyKey: string | null;
  environmentId: string;
  repositoryFullName: string;
  sourceRef: string | null;
  sourceKind: string | null;
  sourceCommitSha: string | null;
  branchPolicyId: string | null;
  promotedFromExecutionId: string | null;
  pullRequestUrl: string | null;
  workflowRunId: string | null;
  workflowUrl: string | null;
  source: string;
  triggeredByUserId: string;
  status: string;
  conclusion: string | null;
  rollbackStatus: string;
  lastObservedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** Fingerprint of the environment configuration recorded at dispatch; absent on older rows. */
  configDigest?: string | null;
  /** Failed-job re-runs V19 started on its own (environment tag auto-retry:N). */
  autoRetryCount?: number | null;
  /** Rollbacks: the earlier execution whose commit and digest this redeploys. */
  rollbackOfExecutionId?: string | null;
  /** Rollbacks: the branch-head commit whose verified workflow runs the redeploy. */
  dispatchCommitSha?: string | null;
  /** The desktop release request this deploy carries out, when one was named. */
  releaseRequestId?: string | null;
  /** How it was dispatched: restart, image, workflow or hosted. Absent on older rows. */
  deployMode?: string | null;
  /** Image, workflow and hosted deploys: the build digest V19 asked to roll out. */
  artifactDigest?: string | null;
}

const EVIDENCE_OPERATION: Record<string, "service_restart" | "image_deploy" | "workflow_deploy" | "hosted_deploy"> = { restart: "service_restart", image: "image_deploy", workflow: "workflow_deploy", hosted: "hosted_deploy" };

export interface DeploymentExecutionRepo {
  deploymentExecution: {
    create(args: { data: {
      organizationId: string;
      idempotencyKey?: string | null;
      environmentId: string;
      repositoryFullName: string;
      sourceRef: string;
      sourceKind: "branch" | "tag";
      sourceCommitSha: string;
      branchPolicyId: string | null;
      promotedFromExecutionId: string | null;
      pullRequestUrl: string | null;
      workflowRunId: string | null;
      workflowUrl: string | null;
      source: string;
      triggeredByUserId: string;
      status: string;
    } }): Promise<DeploymentExecutionRow>;
    findFirst(args: { where: { id: string; organizationId: string } }): Promise<DeploymentExecutionRow | null>;
    findMany(args: {
      where: { organizationId: string; environmentId?: string; releaseRequestId?: string };
      orderBy: { createdAt: "desc" };
      take: number;
    }): Promise<DeploymentExecutionRow[]>;
    updateMany(args: {
      where: {
        id: string;
        organizationId: string;
        updatedAt: Date;
        lastObservedAt: Date | null;
        workflowRunId: string | null;
        status: string;
        conclusion: string | null;
        rollbackStatus: string;
      };
      data: {
        status: string;
        conclusion: string | null;
        rollbackStatus: string;
        workflowUrl: string;
        lastObservedAt: Date;
        completedAt: Date | null;
        /** Set once, only from a run bound to sourceCommitSha (see boundCommitTime). */
        sourceCommittedAt?: Date;
      };
    }): Promise<{ count: number }>;
  };
}

export function serializeDeploymentExecution(row: DeploymentExecutionRow) {
  return {
    // A listed deploy says which build it rolled out, so a promotion picker can tell a digest-backed
    // deploy from one without (the same evidence the dispatch response carried).
    evidence: row.deployMode && EVIDENCE_OPERATION[row.deployMode] ? deploymentEvidence(EVIDENCE_OPERATION[row.deployMode], row.artifactDigest ?? null) : deploymentEvidence(),
    id: row.id,
    environmentId: row.environmentId,
    repositoryFullName: row.repositoryFullName,
    sourceRef: row.sourceRef,
    sourceKind: row.sourceKind,
    sourceCommitSha: row.sourceCommitSha,
    branchPolicyId: row.branchPolicyId,
    promotedFromExecutionId: row.promotedFromExecutionId,
    pullRequestUrl: row.pullRequestUrl,
    workflowRunId: row.workflowRunId,
    workflowUrl: row.workflowUrl,
    source: row.source,
    status: row.status,
    conclusion: row.conclusion,
    rollbackStatus: row.rollbackStatus,
    lastObservedAt: row.lastObservedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    configDigest: row.configDigest ?? null,
    rollbackOfExecutionId: row.rollbackOfExecutionId ?? null,
    autoRetries: row.autoRetryCount ?? 0,
    releaseRequestId: row.releaseRequestId ?? null,
  };
}
