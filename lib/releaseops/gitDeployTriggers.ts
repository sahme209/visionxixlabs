/**
 * Git triggers: deploy a repository to one environment when a branch receives a push, or when a named
 * workflow finishes successfully on that branch (Octopus "Git repository triggers", Harness "Git
 * event triggers").
 *
 * A trigger never deploys as itself. It deploys through one API key with an explicit `deploy:request`
 * scope, as that key's owner, through the same governed deploy path as POST /api/v1/deployments: every
 * gate (change window and freeze, branch policy, signed commits, build-once digest, ring order, checks,
 * change ticket, approvals for exactly this commit, plan quota) applies unchanged, and there is no
 * emergency bypass. Revoking the key, or the owner losing the right to deploy, stops the trigger.
 *
 * Only deliveries from a GitHub App installation the trigger's workspace owns can fire it, so a push to
 * a same-named repository elsewhere never deploys anything. Workflow triggers react only to runs started
 * by a push, never to the deploy workflows V19 itself dispatches, so a deploy can't trigger another.
 *
 * This file holds the pure event reading and matching; `fireGitDeployTriggers` takes its I/O as
 * dependencies so it can be tested without a database or GitHub.
 */

export type GitTriggerEvent = "push" | "workflow_success";
export const GIT_TRIGGER_EVENTS: readonly GitTriggerEvent[] = ["push", "workflow_success"];
export const MAX_GIT_TRIGGERS = 50;

/** What a GitHub delivery says happened, when it is something a trigger can react to. */
export interface GitTriggerFacts {
  event: GitTriggerEvent;
  repositoryFullName: string;
  branch: string;
  commitSha: string;
  installationId: string;
  /** Workflow name, for workflow_success. */
  workflowName: string | null;
}

export interface GitTriggerRow {
  id: string;
  organizationId: string;
  repositoryFullName: string;
  branch: string;
  environmentId: string;
  event: string;
  workflowName: string | null;
  apiKeyId: string;
}

const SHA = /^[0-9a-f]{40}$/;
const ZERO_SHA = "0".repeat(40);
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/;

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function installationOf(p: Record<string, unknown>): string | null {
  const id = obj(p.installation)?.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

/** Read a GitHub delivery into trigger facts, or null when no trigger could react to it. */
export function readGitTriggerEvent(eventKind: string, payload: unknown): GitTriggerFacts | null {
  const p = obj(payload);
  if (!p) return null;
  const repositoryFullName = obj(p.repository)?.full_name;
  const installationId = installationOf(p);
  if (typeof repositoryFullName !== "string" || !REPO.test(repositoryFullName) || !installationId) return null;

  if (eventKind === "push") {
    // Branch pushes only: tags, branch deletions and force-deleted refs never deploy.
    const ref = p.ref, after = p.after;
    if (typeof ref !== "string" || !ref.startsWith("refs/heads/") || p.deleted === true) return null;
    if (typeof after !== "string" || !SHA.test(after) || after === ZERO_SHA) return null;
    const branch = ref.slice("refs/heads/".length);
    if (!isValidBranch(branch)) return null;
    return { event: "push", repositoryFullName, branch, commitSha: after, installationId, workflowName: null };
  }

  if (eventKind === "workflow_run") {
    const run = obj(p.workflow_run);
    if (p.action !== "completed" || !run || run.conclusion !== "success") return null;
    // Only runs a push started: never V19's own workflow_dispatch deploys, pull requests or schedules.
    if (run.event !== "push") return null;
    const branch = run.head_branch, sha = run.head_sha, name = run.name;
    if (typeof branch !== "string" || !isValidBranch(branch) || typeof sha !== "string" || !SHA.test(sha)) return null;
    return { event: "workflow_success", repositoryFullName, branch, commitSha: sha, installationId, workflowName: typeof name === "string" ? name : null };
  }
  return null;
}

export function isValidBranch(branch: string): boolean {
  return BRANCH.test(branch) && !branch.includes("..") && !branch.startsWith("-") && !branch.startsWith("/") && !branch.endsWith("/") && !branch.endsWith(".lock");
}

/** Whether a stored trigger reacts to these facts (repository names compare case-insensitively, as on GitHub). */
export function triggerMatches(row: GitTriggerRow, facts: GitTriggerFacts): boolean {
  if (row.repositoryFullName.toLowerCase() !== facts.repositoryFullName.toLowerCase()) return false;
  if (row.branch !== facts.branch || row.event !== facts.event) return false;
  if (facts.event === "workflow_success" && row.workflowName) return row.workflowName === facts.workflowName;
  return true;
}

export interface GitTriggerDraft {
  repositoryFullName: string;
  branch: string;
  event: string;
  workflowName: string | null;
}

/** Problems with a new trigger, in plain words; empty when it can be saved. */
export function validateGitTrigger(d: GitTriggerDraft): string[] {
  const issues: string[] = [];
  if (!REPO.test(d.repositoryFullName)) issues.push("Choose a connected repository.");
  if (!isValidBranch(d.branch)) issues.push("Enter a branch name such as main or release/2.4.");
  if (!(GIT_TRIGGER_EVENTS as readonly string[]).includes(d.event)) issues.push("Choose when to deploy: on a push, or when a workflow succeeds.");
  if (d.workflowName !== null) {
    if (d.event !== "workflow_success") issues.push("A workflow name only applies to the workflow trigger.");
    else if (d.workflowName.length < 1 || d.workflowName.length > 100 || /[\u0000-\u001f]/.test(d.workflowName)) issues.push("Enter the workflow name as GitHub shows it, up to 100 characters.");
  }
  return issues;
}

/** The idempotency key for one trigger and commit: a GitHub redelivery never deploys twice. */
export function gitTriggerIdempotencyKey(triggerId: string, commitSha: string): string {
  return `git-trigger:${triggerId}:${commitSha}`;
}

/** Plain-words label for a trigger's last outcome. */
export function describeGitTriggerOutcome(outcome: string | null): string {
  if (!outcome) return "Not fired yet";
  if (outcome === "dispatched") return "Deployment started";
  const known: Record<string, string> = {
    deploy_approval_required: "Waiting for approval of this commit",
    outside_change_window: "Outside the change window",
    deployment_freeze_active: "Deployments are frozen",
    api_key_unusable: "API key revoked, expired or without deploy scope",
    api_key_owner_not_member: "The key's owner is no longer a member",
    deploy_not_permitted: "The key's owner can't deploy",
    deploy_failed: "Could not be started",
  };
  return known[outcome] ?? `Refused: ${outcome.replace(/_/g, " ")}`;
}

export interface FireDeps {
  /** Workspaces whose active GitHub App installation has this id. */
  workspacesForInstallation(installationId: string): Promise<string[]>;
  triggersFor(organizationIds: string[], facts: GitTriggerFacts): Promise<GitTriggerRow[]>;
  /** Start the governed deploy as the key's owner. Returns "dispatched" or a refusal code. */
  deploy(trigger: GitTriggerRow, facts: GitTriggerFacts, idempotencyKey: string): Promise<{ outcome: string; executionId?: string; commitSha?: string }>;
  record(trigger: GitTriggerRow, result: { outcome: string; commitSha: string; at: Date; executionId?: string }): Promise<void>;
  now(): Date;
}

export interface FiredTrigger { triggerId: string; outcome: string }

/** Fire every trigger that matches a GitHub delivery. Never throws; each trigger is attempted independently. */
export async function fireGitDeployTriggers(eventKind: string, payload: unknown, deps: FireDeps): Promise<FiredTrigger[]> {
  const facts = readGitTriggerEvent(eventKind, payload);
  if (!facts) return [];
  let organizationIds: string[];
  let triggers: GitTriggerRow[];
  try {
    organizationIds = await deps.workspacesForInstallation(facts.installationId);
    if (organizationIds.length === 0) return [];
    triggers = (await deps.triggersFor(organizationIds, facts)).filter((t) => organizationIds.includes(t.organizationId) && triggerMatches(t, facts));
  } catch {
    return [];
  }
  const fired: FiredTrigger[] = [];
  for (const trigger of triggers.slice(0, MAX_GIT_TRIGGERS)) {
    let result: { outcome: string; executionId?: string; commitSha?: string };
    try {
      result = await deps.deploy(trigger, facts, gitTriggerIdempotencyKey(trigger.id, facts.commitSha));
    } catch {
      result = { outcome: "deploy_failed" };
    }
    try {
      await deps.record(trigger, { outcome: result.outcome, commitSha: result.commitSha ?? facts.commitSha, at: deps.now(), ...(result.executionId ? { executionId: result.executionId } : {}) });
    } catch { /* best-effort */ }
    fired.push({ triggerId: trigger.id, outcome: result.outcome });
  }
  return fired;
}
