/**
 * Home "Create a plan" (pure). Turns a goal typed on Home ("ship the checkout fix to production",
 * "roll back payments in staging") into the concrete V19 steps that carry it out. Each step maps to
 * one real V19 action (change request, deployment checks, approval request, governed deploy or
 * rollback, run status, Agent hand-off); the server enforces every gate, this only orders the work.
 */

export type PlanGoal = "ship" | "rollback";

export interface PlanEnvironment { id: string; slug: string; name: string; tier?: string }

export interface PlanTarget {
  goal: PlanGoal;
  /** What the person typed, used as the change request title and the approval reason. */
  text: string;
  repository: string;
  environment: PlanEnvironment;
  /** Ship only: what to deploy. */
  sourceRef?: string;
  sourceKind?: "branch" | "tag";
}

export type PlanStepId = "change_request" | "checks" | "approval" | "deploy" | "find_version" | "rollback" | "watch" | "agent";

export interface PlanStepDefinition { id: PlanStepId; title: string; detail: string }

const ROLLBACK_WORDS = /\b(roll\s?-?back|revert|undo)\b/i;

/** Whether a goal reads as a rollback even when "Ship a change" is selected. */
export function goalFromText(text: string, selected: PlanGoal): PlanGoal {
  return ROLLBACK_WORDS.test(text) ? "rollback" : selected;
}

/** Dev environments skip the change request; staging, production and anything unknown keep it. */
export function needsChangeRequest(environment: PlanEnvironment): boolean {
  const tier = (environment.tier ?? "").toLowerCase();
  return tier !== "dev" && tier !== "development";
}

// Dots, slashes and dashes belong inside names (acme/checkout-web, v1.2), not at a word's ends:
// "Deploy to Development." must still name Development.
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9._/-]+/).map((word) => word.replace(/^[._/-]+|[._/-]+$/g, "")).filter(Boolean);
const PROD_WORDS = new Set(["prod", "production", "live"]);
const STAGE_WORDS = new Set(["stage", "staging", "preprod", "pre-prod", "uat"]);
const DEV_WORDS = new Set(["dev", "development", "sandbox"]);

/**
 * The environments the goal could mean, best evidence first: its full name as a phrase ("V19 development"; the
 * longest matching name wins over a shorter one inside it), else its slug, else a tier word ("prod" finds the
 * production-tier ones). Several candidates mean the goal is not clear on its own.
 */
export function environmentCandidates<T extends PlanEnvironment>(text: string, environments: readonly T[]): T[] {
  const typed = words(text);
  const phrase = ` ${typed.join(" ")} `;
  const nameWords = (environment: T) => words(environment.name).join(" ");
  const byName = environments.filter((environment) => nameWords(environment) && phrase.includes(` ${nameWords(environment)} `));
  // "V19 development" also contains "development"; the longer name is what was typed.
  const longest = byName.filter((environment) => !byName.some((other) => other !== environment
    && nameWords(other).length > nameWords(environment).length && ` ${nameWords(other)} `.includes(` ${nameWords(environment)} `)));
  if (longest.length) return longest;
  const bySlug = environments.filter((environment) => typed.includes(environment.slug.toLowerCase()));
  if (bySlug.length) return bySlug;
  const tiers = [[PROD_WORDS, "production"], [STAGE_WORDS, "staging"], [DEV_WORDS, "dev"]] as const;
  for (const [vocabulary, tier] of tiers) {
    if (!typed.some((word) => vocabulary.has(word))) continue;
    return environments.filter((environment) => (environment.tier ?? "").toLowerCase() === tier
      || (tier === "dev" && (environment.tier ?? "").toLowerCase() === "development"));
  }
  return [];
}

/** The environment the goal names, by name, slug or tier word. Only an unambiguous match. */
export function environmentFromText<T extends PlanEnvironment>(text: string, environments: readonly T[]): T | undefined {
  const candidates = environmentCandidates(text, environments);
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** True when the goal names an environment (any slug, name or tier word) even if not one V19 can pick out
 *  uniquely. Then the plan must not quietly fall back to another chosen environment. */
export function environmentMentioned(text: string, environments: readonly PlanEnvironment[]): boolean {
  if (environmentCandidates(text, environments).length) return true;
  return words(text).some((word) => PROD_WORDS.has(word) || STAGE_WORDS.has(word) || DEV_WORDS.has(word));
}

/** The repository the goal names by its full name or its short name. Only an unambiguous match. */
export function repositoryFromText(text: string, repositories: readonly string[]): string | undefined {
  const typed = words(text);
  const matches = repositories.filter((repository) => {
    const full = repository.toLowerCase();
    return typed.includes(full) || typed.includes(full.split("/").pop() ?? full);
  });
  if (matches.length) return matches.length === 1 ? matches[0] : undefined;
  // "checkout" finds acme/checkout-web when no other repository has that part in its name.
  const partial = repositories.filter((repository) => {
    const parts = (repository.toLowerCase().split("/").pop() ?? "").split(/[-_.]/).filter((part) => part.length > 2);
    return parts.some((part) => typed.includes(part));
  });
  return partial.length === 1 ? partial[0] : undefined;
}

const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

/** What to deploy: a version tag ("v1.4.0"), "branch X" or "from X"; otherwise main. */
export function sourceFromText(text: string): { sourceRef: string; sourceKind: "branch" | "tag" } {
  const tag = text.match(/\b(v\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.]+)?)\b/);
  if (tag && SAFE_REF.test(tag[1])) return { sourceRef: tag[1], sourceKind: "tag" };
  const branch = text.match(/\b(?:branch|from)\s+([A-Za-z0-9][A-Za-z0-9._/-]*)/i);
  if (branch && SAFE_REF.test(branch[1]) && !["the", "a", "an", "my", "our"].includes(branch[1].toLowerCase())) {
    return { sourceRef: branch[1].replace(/[.]+$/, ""), sourceKind: "branch" };
  }
  return { sourceRef: "main", sourceKind: "branch" };
}

/** The ordered steps for a target. The change request appears for every non-dev environment. */
export function planSteps(target: PlanTarget): PlanStepDefinition[] {
  const env = target.environment.name;
  const changeRequest: PlanStepDefinition[] = needsChangeRequest(target.environment)
    ? [{ id: "change_request", title: "Record a change request", detail: `Saves this goal as a change request for ${env}, so the change has a record before anything runs.` }]
    : [];
  const agent: PlanStepDefinition = { id: "agent", title: "Hand off to the Agent", detail: "Sends the goal and what happened so far to the Agent, which can explain blockers or continue the work." };
  if (target.goal === "rollback") return [
    ...changeRequest,
    { id: "find_version", title: "Find the last good version", detail: `Reads the deployments recorded for ${target.repository} in ${env} and picks the last successful version before the current one.` },
    { id: "rollback", title: "Roll back", detail: `Redeploys that exact commit and build to ${env}. Policy, change window and approvals still apply.` },
    { id: "watch", title: "Watch the rollback", detail: "Follows the run until it finishes." },
    agent,
  ];
  return [
    ...changeRequest,
    { id: "checks", title: "Run deployment checks", detail: `Checks ${target.repository}@${target.sourceRef ?? "main"} against ${env}'s policy, required checks, change window and approvals. Nothing is deployed.` },
    { id: "approval", title: "Get approval", detail: `Asks ${env}'s approvers to approve this exact commit, when its policy needs approval.` },
    { id: "deploy", title: `Deploy to ${env}`, detail: "Starts the governed deployment. If the change window is closed, it waits for the window instead." },
    { id: "watch", title: "Watch the deployment", detail: "Follows the run until it finishes." },
    agent,
  ];
}

export interface PlanOutcome { step: PlanStepId; summary: string }

/** The message the Agent receives: goal, scope, and the outcome of each step so far. Plain text. */
export function handoffText(target: PlanTarget, outcomes: readonly PlanOutcome[]): string {
  const goal = target.text.trim().slice(0, 1500);
  const scope = [
    `Repository: ${JSON.stringify(target.repository)}`,
    `Environment: ${JSON.stringify(target.environment.slug)}`,
    ...(target.goal === "ship" && target.sourceRef ? [`Source: ${target.sourceKind ?? "branch"} ${JSON.stringify(target.sourceRef)}`] : []),
  ];
  const progress = outcomes.length
    ? ["What V19 has done for this plan:", ...outcomes.map((outcome) => `- ${outcome.summary}`)]
    : ["No plan steps have run yet."];
  const ask = target.goal === "rollback"
    ? "Help me finish this rollback. Explain any blocker, and say what to check after it completes."
    : "Help me finish shipping this. Explain any blocker and the fastest governed way past it, and say what to verify after the deploy.";
  return [`Goal (${target.goal === "rollback" ? "roll back" : "ship a change"}): ${goal}`, scope.join("\n"), progress.join("\n"), ask].join("\n\n");
}

/** Deployment run status in plain words. */
export function runStatusText(status: string, conclusion: string | null): { text: string; finished: boolean; ok: boolean | null } {
  if (status === "completed") {
    if (conclusion === "success") return { text: "Finished successfully.", finished: true, ok: true };
    if (conclusion === "cancelled") return { text: "Cancelled.", finished: true, ok: false };
    return { text: `Finished with ${conclusion ? conclusion.replaceAll("_", " ") : "an unknown result"}.`, finished: true, ok: false };
  }
  if (status === "queued" || status === "pending" || status === "requested" || status === "waiting") return { text: "Queued, waiting to start.", finished: false, ok: null };
  return { text: "Running.", finished: false, ok: null };
}
