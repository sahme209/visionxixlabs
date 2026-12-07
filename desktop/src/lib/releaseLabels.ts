/**
 * Plain-language labels for the machine words the release record stores
 * (operation kinds and states, playbook roles, step conditions). The app
 * should never show a raw token like "failed_certain" or "it_approver".
 * Unknown values fall back to sentence case, so a new server value still
 * reads as words instead of an identifier.
 */

export function sentenceCase(value: string): string {
  const words = value.replaceAll("_", " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : words;
}

const OPERATION_KIND: Record<string, string> = {
  merge_pull_request: "Merge pull request",
  publish_release: "Publish release",
  create_change: "Create change record",
  dispatch_workflow: "Run deployment workflow",
  approve_environment: "Approve environment",
  create_tag: "Create tag",
  rollback: "Roll back",
};

const OPERATION_STATUS: Record<string, string> = {
  queued: "Queued",
  attempting: "In progress",
  outcome_unknown: "Result unknown, checking with the provider",
  reconciling: "Checking the result with the provider",
  externally_running: "Running in the provider",
  succeeded: "Succeeded",
  failed_certain: "Failed",
  cancelled_before_dispatch: "Cancelled before it started",
  cancel_requested: "Cancel requested",
};

const PLAYBOOK_ROLE: Record<string, string> = {
  devops: "DevOps",
  it_approver: "IT approver",
  application_team: "Application team",
  shared: "Shared",
  l1: "L1 support",
  dba: "Database admin",
  release_manager: "Release manager",
  owner: "Owner",
  admin: "Admin",
  operator: "Operator",
  security_reviewer: "Security reviewer",
  finance_viewer: "Finance viewer",
  read_only: "Read only",
};

const STEP_ACTIVATION: Record<string, string> = {
  on_success: "only if earlier steps succeed",
  on_failure: "only if a step fails",
};

const ROLLBACK: Record<string, string> = {
  yes: "Available",
  no: "Not available",
  not_applicable: "Not applicable",
};

export const operationKindLabel = (kind: string) => OPERATION_KIND[kind] ?? sentenceCase(kind);
export const operationStatusLabel = (status: string) => OPERATION_STATUS[status] ?? sentenceCase(status);
export const playbookRoleLabel = (role: string) => PLAYBOOK_ROLE[role] ?? sentenceCase(role);
export const stepActivationLabel = (activation: string) => STEP_ACTIVATION[activation] ?? sentenceCase(activation).toLowerCase();
export const rollbackLabel = (availability: string) => ROLLBACK[availability] ?? sentenceCase(availability);

/** GitHub Actions run status and conclusion, as V19 records them. */
const RUN_STATE: Record<string, string> = {
  queued: "Queued",
  requested: "Requested",
  waiting: "Waiting for approval",
  pending: "Pending",
  in_progress: "In progress",
  completed: "Completed",
  success: "Succeeded",
  failure: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
  neutral: "Finished without a result",
  timed_out: "Timed out",
  action_required: "Needs action",
  stale: "Stale",
  startup_failure: "Failed to start",
  tracking_unavailable: "Tracking unavailable",
};

/** Repository and pull request signals read from GitHub. */
const SIGNAL: Record<string, string> = {
  passed: "passed",
  failed: "failed",
  in_progress: "running",
  not_reported: "not reported",
  unavailable: "unavailable",
  protected: "protected",
  not_protected: "not protected",
};

const CHECK_KIND: Record<string, string> = {
  smoke_test: "Smoke test",
  health_check: "Health check",
  migration_dry_run: "Migration dry run",
  custom_script: "Custom script",
  manual_checklist: "Manual checklist",
  security_scan: "Security scan",
  supply_chain: "Supply chain check",
  resilience_experiment: "Resilience experiment",
  marketplace_action: "Marketplace action",
  cost_estimate: "Cost estimate",
  artifact_digest: "Artifact digest",
  migration_safety: "Migration safety",
  policy_conftest: "Policy test (Conftest)",
  code_coverage: "Code coverage",
};

const CHANGE_KIND: Record<string, string> = {
  config: "Config",
  feature_flag: "Feature flag",
  policy: "Policy",
  database: "Database",
  iam: "Access (IAM)",
  network: "Network",
  infrastructure: "Infrastructure",
  deployment: "Deployment",
  other: "Other",
};

const BILLING_STATUS: Record<string, string> = {
  trialing: "Trial",
  active: "Active",
  past_due: "Payment past due",
  canceled: "Cancelled",
  no_plan: "No plan",
};

export const runStateLabel = (status: string, conclusion?: string | null) => {
  const value = status === "completed" && conclusion ? conclusion : status;
  return RUN_STATE[value] ?? sentenceCase(value);
};
export const signalLabel = (signal: string) => SIGNAL[signal] ?? sentenceCase(signal).toLowerCase();
export const checkKindLabel = (kind: string) => CHECK_KIND[kind] ?? sentenceCase(kind);
export const changeKindLabel = (kind: string) => CHANGE_KIND[kind] ?? sentenceCase(kind);
export const billingStatusLabel = (status: string) => BILLING_STATUS[status] ?? sentenceCase(status);
/** Access review outcomes such as "role_changed_to_dba" become "role changed to Database admin". */
export const accessApplyResultLabel = (result: string) => {
  const changed = /^role_changed_to_(.+)$/.exec(result);
  if (changed) return `role changed to ${playbookRoleLabel(changed[1])}`;
  return result === "already_gone" ? "already removed" : sentenceCase(result).toLowerCase();
};
