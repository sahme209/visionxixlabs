/**
 * Plain-language deployment activity wording (HM01). Pure.
 *
 * Deployment observations are recorded as audit summaries that Home's activity list shows as-is,
 * so they must read as words, not raw enum values like "not_started" or "in_progress".
 * `humanizeDeploymentActivity` also rewrites summaries recorded before this wording existed.
 */

const WORKFLOW_STATUS: Record<string, string> = {
  queued: "Workflow queued",
  waiting: "Workflow waiting",
  pending: "Workflow pending",
  requested: "Workflow requested",
  in_progress: "Workflow running",
  completed: "Workflow finished",
};

const WORKFLOW_CONCLUSION: Record<string, string> = {
  success: "Workflow succeeded",
  failure: "Workflow failed",
  cancelled: "Workflow cancelled",
  timed_out: "Workflow timed out",
  skipped: "Workflow skipped",
  neutral: "Workflow finished",
  action_required: "Workflow needs action",
  startup_failure: "Workflow failed to start",
  stale: "Workflow went stale",
  source_mismatch: "Workflow ran a different commit",
};

const ROLLBACK_STEP: Record<string, string> = {
  not_started: "not run",
  in_progress: "running",
  succeeded: "succeeded",
  failed: "failed",
  unknown: "unknown",
};

const words = (value: string) => value.replace(/_/g, " ");

export function workflowPhrase(status: string, conclusion: string | null | undefined): string {
  if (status === "completed" && conclusion) return WORKFLOW_CONCLUSION[conclusion] ?? `Workflow ${words(conclusion)}`;
  return WORKFLOW_STATUS[status] ?? `Workflow ${words(status)}`;
}

export function rollbackPhrase(rollback: string): string {
  return `Rollback step: ${ROLLBACK_STEP[rollback] ?? words(rollback)}`;
}

export const UNVERIFIED_NOTE = "Artifact, app health and image recovery not yet verified.";

/** Summary for an observed deployment workflow run. */
export function deploymentObservationSummary(status: string, conclusion: string | null | undefined, rollback: string): string {
  return `${workflowPhrase(status, conclusion)}. ${rollbackPhrase(rollback)}. ${UNVERIFIED_NOTE}`;
}

const LEGACY = /^Workflow (?:is )?([a-z_]+); rollback step ([a-z_]+); artifact, application health and image recovery unverified\.$/;

/** Rewrites a summary recorded in the old raw wording; any other text is returned unchanged. */
export function humanizeDeploymentActivity(summary: string): string {
  const m = LEGACY.exec(summary.trim());
  if (!m) return summary;
  const [, state, rollback] = m;
  const phrase = WORKFLOW_CONCLUSION[state] ?? WORKFLOW_STATUS[state] ?? `Workflow ${words(state)}`;
  return `${phrase}. ${rollbackPhrase(rollback)}. ${UNVERIFIED_NOTE}`;
}
