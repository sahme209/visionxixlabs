/**
 * Automatic promotion: when a deployment of a repository to one environment succeeds, deploy that same
 * commit to the next environment (Octopus "automatic deployment on phase entry", Harness pipeline stage
 * chaining).
 *
 * A rule names the repository, the environment to promote from, the environment to promote to, an
 * optional soak time to wait after success, and one API key with an explicit `deploy:request` scope.
 * The promotion is a governed deploy as that key's owner with `promotedFromExecutionId`, so the target
 * environment's own gates all apply (change window and freeze, branch policy, checks, rings,
 * approvals), V19 refuses unless the ref still resolves to the very commit (and digest) that
 * succeeded, and there is no emergency bypass. Only the latest success is promoted; a success that a
 * newer one has superseded is skipped, and each success is promoted at most once per rule.
 *
 * Pure decision code; I/O comes in as dependencies.
 */

export const MAX_AUTO_PROMOTIONS = 30;
export const AUTO_PROMOTIONS_PER_RUN = 20;
export const MAX_SOAK_MINUTES = 24 * 60;
/** Successes older than this are never promoted automatically (a rule added today doesn't replay last month). */
export const PROMOTION_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface AutoPromotionRule {
  id: string;
  organizationId: string;
  repositoryFullName: string;
  fromEnvironmentId: string;
  toEnvironmentId: string;
  soakMinutes: number;
  apiKeyId: string;
  createdAt: Date;
  lastSourceExecutionId: string | null;
}

export interface SourceExecution {
  id: string;
  status: string;
  conclusion: string | null;
  sourceRef: string | null;
  sourceKind: string | null;
  sourceCommitSha: string | null;
  completedAt: Date | null;
}

export interface PromotionDraft { fromEnvironmentId: string; toEnvironmentId: string; soakMinutes: string }

/** Problems with a new rule, in plain words; empty when it can be saved. */
export function validateAutoPromotion(d: PromotionDraft): string[] {
  const issues: string[] = [];
  if (!d.fromEnvironmentId || !d.toEnvironmentId) issues.push("Choose both environments.");
  else if (d.fromEnvironmentId === d.toEnvironmentId) issues.push("Promote to a different environment.");
  if (!/^\d{1,4}$/.test(d.soakMinutes) || Number(d.soakMinutes) > MAX_SOAK_MINUTES) issues.push("Soak time is whole minutes from 0 to 1440.");
  return issues;
}

export function autoPromotionIdempotencyKey(ruleId: string, executionId: string): string {
  return `auto-promote:${ruleId}:${executionId}`;
}

export type PromotionDecision =
  | { action: "wait"; outcome: "waiting_for_success" | "soaking" | "up_to_date" | "last_run_failed"; until?: Date }
  | { action: "promote"; execution: SourceExecution & { sourceRef: string; sourceKind: "branch" | "tag"; sourceCommitSha: string } }
  | { action: "skip"; outcome: "source_unpinned"; executionId: string };

/**
 * Decide what to do with the newest deployment in the source environment. `latest` is the newest
 * deployment there for this repository (finished or not).
 */
export function decidePromotion(rule: AutoPromotionRule, latest: SourceExecution | null, now: Date): PromotionDecision {
  if (!latest || latest.status !== "completed") return { action: "wait", outcome: "waiting_for_success" };
  if (latest.conclusion !== "success") return { action: "wait", outcome: "last_run_failed" };
  if (latest.id === rule.lastSourceExecutionId) return { action: "wait", outcome: "up_to_date" };
  const finished = latest.completedAt;
  // Only successes after the rule existed, and recent ones, promote.
  if (!finished || finished < rule.createdAt || now.getTime() - finished.getTime() > PROMOTION_WINDOW_MS) return { action: "wait", outcome: "up_to_date" };
  const until = new Date(finished.getTime() + rule.soakMinutes * 60_000);
  if (until > now) return { action: "wait", outcome: "soaking", until };
  if (!latest.sourceRef || (latest.sourceKind !== "branch" && latest.sourceKind !== "tag") || !latest.sourceCommitSha || !/^[0-9a-f]{40}$/.test(latest.sourceCommitSha)) {
    return { action: "skip", outcome: "source_unpinned", executionId: latest.id };
  }
  return { action: "promote", execution: latest as SourceExecution & { sourceRef: string; sourceKind: "branch" | "tag"; sourceCommitSha: string } };
}

/** Plain-words label for a rule's last outcome. */
export function describePromotionOutcome(outcome: string | null): string {
  if (!outcome) return "Not checked yet";
  const known: Record<string, string> = {
    dispatched: "Promotion started",
    waiting_for_success: "Waiting for a successful deployment",
    soaking: "Soaking before promotion",
    up_to_date: "Nothing new to promote",
    last_run_failed: "The latest deployment failed, so nothing is promoted",
    source_unpinned: "The deployment has no recorded commit, so it can't be promoted",
    branch_policy_promotion_commit_mismatch: "The branch has moved past the commit that succeeded",
    branch_policy_promotion_digest_mismatch: "The image differs from the one that succeeded",
    branch_policy_promotion_artifact_unverified: "Only image or workflow deployments can be promoted",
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

/** Refusals that may clear on their own; the same success is tried again on the next pass. */
export const RETRY_LATER: ReadonlySet<string> = new Set(["deploy_approval_required", "outside_change_window", "deployment_freeze_active", "deployment_already_in_progress", "environment_busy", "github_unavailable", "deployments_unavailable"]);

/** `sourceExecutionId` is set once the rule is done with that success; `attempted` when a final result is audited. */
export interface PromotionRunResult { outcome: string; sourceExecutionId?: string; executionId?: string; commitSha?: string; attempted: boolean }

export interface PromotionRunDeps {
  dueRules(limit: number): Promise<AutoPromotionRule[]>;
  /** Newest deployment of the repository in the environment, observed fresh when still running. */
  latestExecution(rule: AutoPromotionRule): Promise<SourceExecution | null>;
  deploy(rule: AutoPromotionRule, source: SourceExecution & { sourceRef: string; sourceKind: "branch" | "tag" }, idempotencyKey: string): Promise<{ outcome: string; executionId?: string }>;
  record(rule: AutoPromotionRule, result: PromotionRunResult, at: Date): Promise<void>;
  now(): Date;
}

export async function checkAutoPromotion(rule: AutoPromotionRule, deps: Pick<PromotionRunDeps, "latestExecution" | "deploy" | "now">): Promise<PromotionRunResult> {
  let latest: SourceExecution | null;
  try { latest = await deps.latestExecution(rule); } catch { return { outcome: "deployments_unavailable", attempted: false }; }
  const decision = decidePromotion(rule, latest, deps.now());
  if (decision.action === "wait") return { outcome: decision.outcome, attempted: false };
  // A success that can't be promoted is consumed, so the rule moves on to the next one.
  if (decision.action === "skip") return { outcome: decision.outcome, sourceExecutionId: decision.executionId, attempted: false };
  const source = decision.execution;
  let result: { outcome: string; executionId?: string };
  try { result = await deps.deploy(rule, source, autoPromotionIdempotencyKey(rule.id, source.id)); } catch { result = { outcome: "deploy_failed" }; }
  // A gate that may open later (an approval, a change window, a freeze, a run in progress) is tried
  // again on the next pass, within the promotion window; the deploy key is only reserved once gates pass.
  if (RETRY_LATER.has(result.outcome)) return { outcome: result.outcome, commitSha: source.sourceCommitSha, attempted: false };
  return { outcome: result.outcome, sourceExecutionId: source.id, commitSha: source.sourceCommitSha, ...(result.executionId ? { executionId: result.executionId } : {}), attempted: true };
}

/** One scheduled pass over due rules. Never throws. */
export async function runAutoPromotions(deps: PromotionRunDeps): Promise<{ checked: number; attempted: number }> {
  let rules: AutoPromotionRule[];
  try { rules = await deps.dueRules(AUTO_PROMOTIONS_PER_RUN); } catch { return { checked: 0, attempted: 0 }; }
  let attempted = 0;
  for (const rule of rules.slice(0, AUTO_PROMOTIONS_PER_RUN)) {
    const result = await checkAutoPromotion(rule, deps);
    if (result.attempted) attempted++;
    try { await deps.record(rule, result, deps.now()); } catch { /* best-effort */ }
  }
  return { checked: rules.length, attempted };
}
