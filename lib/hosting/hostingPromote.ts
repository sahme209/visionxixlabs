/**
 * Promote and redeploy from the terminal (pure): the rules behind POST /api/v1/hosting/apps/{app}/releases, which
 * `vxl host promote` and `vxl host redeploy` call with a `deploy:request` key. IO: hostingPromoteStore.ts.
 *
 * Rules:
 * - Both start an ordinary governed deploy as the key's owner. Every gate a person meets in the cockpit applies
 *   (approvals for exactly this commit, change windows and freezes, change tickets, branch policies, checks, the
 *   production guard); the emergency bypass never does, and the key's owner can't approve their own key's deploy.
 * - Promote runs the release live in one environment in another: the same commit, the same built image when the
 *   server has it. With no source named, it is the nearest environment below the target that has a live release.
 *   If the branch has moved on since, V19 refuses rather than ship something the source never ran.
 * - Redeploy runs the branch live in an environment again (or another branch), so changed variables apply.
 * - Nothing here rolls back: rollbacks stay in the desktop app and cockpit, where a person sees what they undo.
 */

export const TIER_ORDER = ["prod", "preprod", "stage", "uat", "qa", "test", "dev"] as const;

export function tierRank(tier: string | null | undefined): number {
  const i = (TIER_ORDER as readonly string[]).indexOf(String(tier ?? "").toLowerCase());
  return i < 0 ? TIER_ORDER.length : i;
}

export interface EnvStanding {
  id: string;
  slug: string;
  name: string;
  tier: string;
  /** The release serving this environment now, if any. */
  live: { releaseId: string; executionId: string | null; commitSha: string; branch: string | null } | null;
}

export type ReleaseAsk =
  | { kind: "promote"; to: string; from: string | null }
  | { kind: "redeploy"; environment: string; ref: string | null };

export interface ReleasePlan {
  kind: "promote" | "redeploy";
  environmentId: string;
  environmentName: string;
  ref: string;
  /** Promote: the deployment that ran this release in the source environment. */
  promotedFromExecutionId?: string;
  commitSha?: string;
  fromName?: string;
}

export type ReleasePlanError =
  | "environment_required"
  | "environment_not_found"
  | "source_environment_not_found"
  | "same_environment"
  | "nothing_to_promote"
  | "nothing_live"
  | "no_branch"
  | "already_live";

const REF_RE = /^[A-Za-z0-9._/-]{1,250}$/;

function findEnv(envs: readonly EnvStanding[], ref: string): EnvStanding | undefined {
  const lower = ref.trim().toLowerCase();
  return envs.find((e) => e.id === ref.trim() || e.slug.toLowerCase() === lower || e.name.toLowerCase() === lower);
}

/** Environments in promotion order: production first, then each tier below it. */
export function orderEnvironments<T extends { tier: string; name: string }>(envs: readonly T[]): T[] {
  return [...envs].sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.name.localeCompare(b.name));
}

export function planRelease(envs: readonly EnvStanding[], ask: ReleaseAsk):
  | { ok: true; plan: ReleasePlan }
  | { ok: false; error: ReleasePlanError; environment?: string; commitSha?: string } {
  if (ask.kind === "redeploy") {
    if (!ask.environment.trim()) return { ok: false, error: "environment_required" };
    const env = findEnv(envs, ask.environment);
    if (!env) return { ok: false, error: "environment_not_found", environment: ask.environment };
    const ref = ask.ref?.trim() || env.live?.branch || null;
    if (!ref) return { ok: false, error: env.live ? "no_branch" : "nothing_live", environment: env.name };
    if (!REF_RE.test(ref) || ref.includes("..")) return { ok: false, error: "no_branch", environment: env.name };
    return { ok: true, plan: { kind: "redeploy", environmentId: env.id, environmentName: env.name, ref } };
  }
  if (!ask.to.trim()) return { ok: false, error: "environment_required" };
  const target = findEnv(envs, ask.to);
  if (!target) return { ok: false, error: "environment_not_found", environment: ask.to };
  let source: EnvStanding | undefined;
  if (ask.from && ask.from.trim()) {
    source = findEnv(envs, ask.from);
    if (!source) return { ok: false, error: "source_environment_not_found", environment: ask.from };
    if (source.id === target.id) return { ok: false, error: "same_environment", environment: target.name };
  } else {
    // The nearest environment below the target, in promotion order, that has something live.
    const ordered = orderEnvironments(envs);
    const below = ordered.slice(ordered.findIndex((e) => e.id === target.id) + 1);
    source = below.find((e) => e.live?.executionId);
    if (!source) return { ok: false, error: "nothing_to_promote", environment: target.name };
  }
  const live = source.live;
  if (!live || !live.executionId) return { ok: false, error: "nothing_live", environment: source.name };
  if (!live.branch) return { ok: false, error: "no_branch", environment: source.name };
  if (target.live && target.live.commitSha === live.commitSha) return { ok: false, error: "already_live", environment: target.name, commitSha: live.commitSha };
  return {
    ok: true,
    plan: { kind: "promote", environmentId: target.id, environmentName: target.name, ref: live.branch, promotedFromExecutionId: live.executionId, commitSha: live.commitSha, fromName: source.name },
  };
}

/** The sentence the terminal prints for a planning refusal. */
export function planRefusalSentence(error: ReleasePlanError, environment?: string, commitSha?: string): string {
  const env = environment ?? "That environment";
  switch (error) {
    case "environment_required": return "Name the environment to deploy to.";
    case "environment_not_found": return `This app doesn't run in ${env}. \`vxl host apps\` lists its environments.`;
    case "source_environment_not_found": return `This app doesn't run in ${env}, so there is nothing to promote from there.`;
    case "same_environment": return `${env} is both the source and the target; name two different environments.`;
    case "nothing_to_promote": return `No environment below ${env} has a live release to promote. Deploy one there first, or name it with --from.`;
    case "nothing_live": return `Nothing is live in ${env} yet. Deploy a branch there first (vxl host redeploy --ref <branch>).`;
    case "no_branch": return `The release live in ${env} didn't come from a branch V19 can deploy again. Name one with --ref.`;
    case "already_live": return `${env} already runs ${String(commitSha ?? "").slice(0, 7)}; nothing to promote.`;
  }
}

/** Plain words for the governed deploy's refusals the terminal sees most, with what to do next. */
export function gateRefusalSentence(code: string, plan: ReleasePlan, facts: { commitSha?: string; requiredApprovals?: number } = {}): string | null {
  const sha = (facts.commitSha ?? plan.commitSha ?? "").slice(0, 7);
  switch (code) {
    case "deploy_approval_required":
      return `${plan.environmentName} needs ${facts.requiredApprovals ?? 1} approval${(facts.requiredApprovals ?? 1) === 1 ? "" : "s"} for ${sha || "this commit"}. Approvers were asked in V19 → Deployments → Approvals; you can't approve your own key's deploy.`;
    case "branch_policy_promotion_commit_mismatch":
      return `${plan.ref} has moved on since ${String(plan.commitSha ?? "").slice(0, 7)} went live in ${plan.fromName ?? "the source"}, so promoting now would ship something ${plan.fromName ?? "it"} never ran. Deploy ${plan.ref} to ${plan.fromName ?? "that environment"} first, then promote.`;
    case "branch_policy_promotion_not_successful":
      return `The release in ${plan.fromName ?? "the source environment"} didn't finish successfully, so it can't be promoted.`;
    case "outside_change_window":
      return `${plan.environmentName} is outside its change window. Try again when the window opens.`;
    case "deployment_freeze_active":
      return `Deploys to ${plan.environmentName} are frozen right now. Try again after the freeze ends.`;
    case "change_ticket_required":
    case "change_ticket_missing":
      return `${plan.environmentName} needs an approved change ticket for this deploy. Pass it with --change-ticket.`;
    case "previous_ring_not_deployed":
      return `${plan.environmentName} only takes a commit that already went out to the environment before it. Promote from there.`;
    case "hosting_server_not_connected":
      return `${plan.environmentName}'s hosting server has no connected agent. Reconnect it in V19 → Hosting → Servers.`;
    case "github_not_connected":
      return "Connect the V19 GitHub App to this workspace before deploying.";
    default:
      return null;
  }
}
