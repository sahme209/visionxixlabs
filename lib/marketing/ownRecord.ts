/**
 * "V19 ships V19": V19's own release record, shaped for a public page.
 *
 * Pure kernel. Only deployments of V19's own public repository are shown, and
 * only facts anyone could already check on GitHub: when, which environment,
 * which commit, the outcome, the public workflow run and how many people
 * approved it. No names, no emails, no configuration.
 */

export const OWN_PUBLIC_REPOSITORY = "sahme209/visionxixlabs";
export const OWN_RECORD_DAYS = 90;
export const OWN_RECORD_MAX_ROWS = 40;

export type OwnOutcome = "succeeded" | "failed" | "running" | "unknown";

export interface OwnDeployRow {
  id: string;
  repositoryFullName: string;
  environmentName: string;
  sourceCommitSha: string | null;
  status: string;
  conclusion: string | null;
  workflowUrl: string | null;
  createdAt: Date;
}

export interface OwnApprovalRow {
  usedByExecutionId: string | null;
  approvals: unknown;
}

export interface OwnDeploy {
  at: string;
  environment: string;
  commit: string | null;
  commitUrl: string | null;
  outcome: OwnOutcome;
  runUrl: string | null;
  /** People who approved this exact commit for this environment; null when no approval was required. */
  approvers: number | null;
}

export interface OwnRecordSummary {
  total: number;
  succeeded: number;
  failed: number;
  approvedByPeople: number;
  environments: string[];
}

const COMMIT = /^[0-9a-f]{40}$/;

export function outcomeOf(status: string, conclusion: string | null): OwnOutcome {
  if (conclusion === "success") return "succeeded";
  if (conclusion === "failure" || conclusion === "timed_out" || conclusion === "cancelled") return "failed";
  if (status === "queued" || status === "in_progress" || status === "reserved") return "running";
  return "unknown";
}

function approverCount(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  const ids = new Set<string>();
  for (const v of value) {
    if (v && typeof v === "object" && typeof (v as { userId?: unknown }).userId === "string") {
      ids.add((v as { userId: string }).userId);
    }
  }
  return ids.size;
}

export function shapeOwnRecord(rows: OwnDeployRow[], approvals: OwnApprovalRow[]): OwnDeploy[] {
  const byExecution = new Map<string, number>();
  for (const a of approvals) {
    if (a.usedByExecutionId) byExecution.set(a.usedByExecutionId, approverCount(a.approvals));
  }
  const runPrefix = `https://github.com/${OWN_PUBLIC_REPOSITORY}/actions/runs/`;
  return rows
    .filter((r) => r.repositoryFullName === OWN_PUBLIC_REPOSITORY)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, OWN_RECORD_MAX_ROWS)
    .map((r) => {
      const commit = r.sourceCommitSha && COMMIT.test(r.sourceCommitSha) ? r.sourceCommitSha : null;
      return {
        at: r.createdAt.toISOString(),
        environment: r.environmentName,
        commit: commit ? commit.slice(0, 7) : null,
        commitUrl: commit ? `https://github.com/${OWN_PUBLIC_REPOSITORY}/commit/${commit}` : null,
        outcome: outcomeOf(r.status, r.conclusion),
        runUrl: r.workflowUrl && r.workflowUrl.startsWith(runPrefix) ? r.workflowUrl : null,
        approvers: byExecution.has(r.id) ? byExecution.get(r.id)! : null,
      };
    });
}

export function summarizeOwnRecord(deploys: OwnDeploy[]): OwnRecordSummary {
  return {
    total: deploys.length,
    succeeded: deploys.filter((d) => d.outcome === "succeeded").length,
    failed: deploys.filter((d) => d.outcome === "failed").length,
    approvedByPeople: deploys.filter((d) => (d.approvers ?? 0) > 0).length,
    environments: [...new Set(deploys.map((d) => d.environment))].sort(),
  };
}
