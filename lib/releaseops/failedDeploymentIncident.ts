/**
 * TK01: a failed environment deployment opens a deployment incident so it shows on Tickets.
 *
 * Called once when the deployment status reconciliation records a finished workflow run. A run
 * counts as failed when the workflow failed (including a failed health check step, which fails the
 * job), timed out, failed to start or built a different commit, or when its rollback step ran.
 * The incident id is derived from the execution, so a later observation updates the same incident
 * instead of opening another. Severity follows the environment tier: prod → high (critical when the
 * rollback step itself failed), stage/preprod → medium, others → low.
 */
import { createHash } from "node:crypto";

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure", "source_mismatch"]);
const ROLLBACK_RAN = new Set(["in_progress", "succeeded", "failed"]);
const SEVERITY_ORDER = ["low", "medium", "high", "critical"] as const;
type Severity = (typeof SEVERITY_ORDER)[number];

export function isFailedDeployment(conclusion: string | null | undefined, rollback: string | null | undefined): boolean {
  return FAILED_CONCLUSIONS.has(String(conclusion ?? "")) || ROLLBACK_RAN.has(String(rollback ?? ""));
}

export function incidentSeverityForTier(tier: string | null | undefined, rollback?: string | null): Severity {
  const base: Severity = tier === "prod" ? "high" : tier === "stage" || tier === "preprod" ? "medium" : "low";
  if (rollback !== "failed") return base;
  return SEVERITY_ORDER[Math.min(SEVERITY_ORDER.indexOf(base) + 1, SEVERITY_ORDER.length - 1)];
}

/** Stable per execution, within the ticket link id alphabet. */
export function deploymentIncidentId(executionId: string): string {
  return `depinc_${createHash("sha256").update(executionId).digest("hex").slice(0, 32)}`;
}

const CONCLUSION_WORDS: Record<string, string> = {
  failure: "failed",
  timed_out: "timed out",
  startup_failure: "failed to start",
  source_mismatch: "ran a different commit than the one checked",
  success: "succeeded",
};
const ROLLBACK_WORDS: Record<string, string> = { in_progress: "is running", succeeded: "ran and succeeded", failed: "ran and failed" };

export interface FailedDeploymentInput {
  execution: {
    id: string;
    organizationId: string;
    environmentId: string;
    repositoryFullName: string;
    sourceRef?: string | null;
    sourceCommitSha?: string | null;
    triggeredByUserId: string;
  };
  conclusion: string | null;
  rollback: string;
  workflowUrl?: string | null;
}

export interface FailedDeploymentIncidentRepo {
  environment: { findFirst(args: { where: { id: string; organizationId: string }; select: { name: true; tier: true } }): Promise<{ name: string; tier: string } | null> };
  release: { findFirst(args: { where: { organizationId: string; targetEnvironmentId: string; commitSha: string }; orderBy: { createdAt: "desc" }; select: { id: true } }): Promise<{ id: string } | null> };
  deploymentIncident: { upsert(args: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }): Promise<{ id: string }> };
}

export function describeFailedDeployment(input: FailedDeploymentInput, environmentName: string): { title: string; summary: string } {
  const { execution, conclusion, rollback } = input;
  const what = CONCLUSION_WORDS[String(conclusion)] ?? (conclusion ? conclusion.replace(/_/g, " ") : "finished");
  const ref = execution.sourceRef ? ` ${execution.sourceRef}` : "";
  const commit = execution.sourceCommitSha ? ` (${execution.sourceCommitSha.slice(0, 12)})` : "";
  const title = `Deployment to ${environmentName} ${FAILED_CONCLUSIONS.has(String(conclusion)) ? what : "rolled back"}`.slice(0, 240);
  const rollbackText = ROLLBACK_WORDS[rollback] ? ` Rollback step ${ROLLBACK_WORDS[rollback]}.` : " Rollback step did not run.";
  const summary = `${execution.repositoryFullName}${ref}${commit} to ${environmentName}: workflow ${what}.${rollbackText} Check the workflow run, then mitigate or resolve this incident.`.slice(0, 600);
  return { title, summary };
}

/** Opens or updates the incident for a failed deployment. Returns its id, or null when the run didn't fail. */
export async function recordFailedDeploymentIncident(repo: FailedDeploymentIncidentRepo, input: FailedDeploymentInput): Promise<string | null> {
  if (!isFailedDeployment(input.conclusion, input.rollback)) return null;
  const { execution } = input;
  const environment = await repo.environment.findFirst({ where: { id: execution.environmentId, organizationId: execution.organizationId }, select: { name: true, tier: true } });
  const environmentName = environment?.name ?? "environment";
  // Link the release this deploy shipped when one is recorded; otherwise the execution itself.
  const release = execution.sourceCommitSha
    ? await repo.release.findFirst({ where: { organizationId: execution.organizationId, targetEnvironmentId: execution.environmentId, commitSha: execution.sourceCommitSha }, orderBy: { createdAt: "desc" }, select: { id: true } }).catch(() => null)
    : null;
  const severity = incidentSeverityForTier(environment?.tier, input.rollback);
  const { title, summary } = describeFailedDeployment(input, environmentName);
  const id = deploymentIncidentId(execution.id);
  const externalUrl = input.workflowUrl && /^https:\/\//.test(input.workflowUrl) ? input.workflowUrl.slice(0, 2048) : null;
  await repo.deploymentIncident.upsert({
    where: { id },
    create: { id, organizationId: execution.organizationId, releaseId: release?.id ?? execution.id, severity, status: "open", title, summary, reportedByUserId: execution.triggeredByUserId, externalUrl },
    // A later observation refreshes what is known; it never reopens or closes the incident.
    update: { severity, title, summary, externalUrl },
  });
  return id;
}
