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
