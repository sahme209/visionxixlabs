import { intakeDateInputValue } from "./intakeDateInput";

/** Workflow inputs V19 sends itself when it starts a workflow (see lib/releaseops/v19DispatchInputs.ts). */
export const V19_MANAGED_WORKFLOW_INPUTS: ReadonlySet<string> = new Set(["environment", "commit", "digest", "v19_execution"]);

export function isV19ManagedWorkflowInput(name: string): boolean {
  return V19_MANAGED_WORKFLOW_INPUTS.has(name);
}

/** A starting window the user can keep or change: the next full hour, two hours long. */
export function defaultIntakeWindow(now: Date = new Date()): { windowStart: string; windowEnd: string } {
  const start = new Date(now.getTime());
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return { windowStart: intakeDateInputValue(start.toISOString()), windowEnd: intakeDateInputValue(end.toISOString()) };
}

function instant(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : undefined;
}

/** Plain-language check that a window is usable; undefined when it is. */
export function windowIssue(windowStart: string, windowEnd: string): string | undefined {
  const start = instant(windowStart), end = instant(windowEnd);
  if (start === undefined) return "Enter a valid date and time for the window start.";
  if (end === undefined) return "Enter a valid date and time for the window end.";
  if (end <= start) return "The window must end after it starts. Choose a later end time.";
  return undefined;
}

function httpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname ? url : undefined;
  } catch { return undefined; }
}

export function isHttpUrl(value: string): boolean {
  return Boolean(httpUrl(value));
}

/** GitHub (/pull/N), GitLab (/-/merge_requests/N) or Bitbucket (/pull-requests/N) links. */
export function isPullRequestUrl(value: string): boolean {
  const url = httpUrl(value);
  if (!url) return false;
  return /^\/[^/]+(?:\/[^/]+)+\/(?:pull|-\/merge_requests|pull-requests)\/\d+\/?$/.test(url.pathname);
}

function quoted(value: string): string {
  return value.length > 60 ? `${value.slice(0, 57)}…` : value;
}

export function repositoryUrlIssue(values: string[]): string | undefined {
  const bad = values.find((value) => !isHttpUrl(value));
  return bad === undefined ? undefined : `"${quoted(bad)}" isn't a repository link. Enter the full address, for example https://github.com/acme/api.`;
}

export function pullRequestUrlIssue(values: string[]): string | undefined {
  const bad = values.find((value) => !isPullRequestUrl(value));
  return bad === undefined ? undefined : `"${quoted(bad)}" isn't a pull request link. Enter the full link, for example https://github.com/acme/api/pull/42.`;
}

/** Which wizard step (0-4) owns each server field, and what to tell the user about it. */
const FIELD_STEPS: Array<[RegExp, number, string]> = [
  [/^(title)$/, 0, "Add a request title."],
  [/^(requestClass|adHocReason|adHocPriority|businessImpact|scheduleExceptionReason)$/, 0, "Complete the reason, priority, business impact and schedule exception for this request class."],
  [/^(windowStartUtc|windowEndUtc)$/, 0, "The window must have a valid start and an end after the start."],
  [/^(displayTimeZone)$/, 0, "Choose a display time zone."],
  [/^(changeTypes|applications|clients)$/, 1, "Add at least one application and one client."],
  [/^(deploymentContact|applicationContact|escalationContact)$/, 1, "Add the deployment, application and escalation owners."],
  [/^(repositoryUrls)$/, 1, "Enter each repository as a full link, for example https://github.com/acme/api."],
  [/^(productionPrUrls|noPrRequired|prApprovalStatus)$/, 1, "Enter each production pull request as a full link, for example https://github.com/acme/api/pull/42, or mark that no PR is required."],
  [/^(sourceBranch|targetBranch)$/, 1, "Add the source and target branches."],
  [/^(deploymentMethod|workflowName|targetEnvironment|workflowInputs|workflowSource)$/, 2, "Choose the deployment method, workflow and target environment, then select Read workflow fields so V19 can check the workflow's inputs."],
  [/^(airflowDependency)$/, 2, "Review the selected batch runs."],
  [/^(manualSteps)$/, 2, "Give the manual step an owner and a way to validate it."],
  [/^(lowerEnvironmentTested|lowerEnvironmentValidation|developmentReady|productionReady)$/, 3, "Record the tested lower environments and mark development and production ready."],
  [/^(validationSteps|expectedProductionResult|validationOwner)$/, 3, "Add the production validation and the expected result."],
  [/^(deferredValidation)$/, 3, "Complete the deferral reason, trigger, date, owner and monitoring plan."],
  [/^(rollbackAvailability|rollbackSteps|rollbackOwner)$/, 4, "Add the rollback instruction and its owner."],
  [/^(backupRequired|backupEvidenceIds)$/, 4, "Add the backup evidence identifiers."],
  [/^(changeCreationMethod)$/, 4, "Choose how the change record is created."],
  [/^(facts)$/, 4, "Add the confirmed operational fact, its source and who confirmed it."],
];

const CODE_ISSUES: Record<string, { step: number; message: string }> = {
  workflow_source_unverified: { step: 2, message: "V19 couldn't confirm this workflow's file and inputs on GitHub. Select Read workflow fields again, then submit." },
};

export interface IntakeServerIssue { step: number; message: string }

/**
 * Turns a server refusal ("field.0: message · field: message", or an error code) into the step that
 * owns the first problem and a plain sentence. Never returns a raw schema path.
 */
export function intakeServerIssue(error: string): IntakeServerIssue | undefined {
  const code = CODE_ISSUES[error.trim()];
  if (code) return code;
  let first: IntakeServerIssue | undefined;
  for (const part of error.split(" · ")) {
    const match = /^([A-Za-z][A-Za-z0-9]*)(?:\.[A-Za-z0-9_.]+)?: /.exec(part);
    if (!match) continue;
    const entry = FIELD_STEPS.find(([pattern]) => pattern.test(match[1]));
    if (!entry) continue;
    if (!first || entry[1] < first.step) first = { step: entry[1], message: entry[2] };
  }
  return first;
}
