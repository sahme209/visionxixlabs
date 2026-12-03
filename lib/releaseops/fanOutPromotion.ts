/**
 * Promotion for fan-out (customer DP08c). Production-tier environments carry a branch policy that only
 * accepts a promotion from an earlier environment ("promotion from staging"). A ring rollout deploys
 * many environments at once and can't ask a person to pick the earlier deployment for each one, so
 * every production ring was refused with "This environment only accepts promotions".
 *
 * For one environment, ref and commit, this finds the policy the deploy route will apply (same
 * matching: enabled policies by priority, first whose pattern matches the ref) and, when it requires a
 * promotion, the most recent successful deployment of the same commit in the required source
 * environment. Among those it prefers one that recorded a build digest (the deploy route checks the
 * digest matches the build being promoted). Pure; the deploy route still re-checks everything.
 */
import { matchesPattern } from "./branchValidationEvaluator";

export interface PromotionPolicy { environmentId: string; branchPattern: string; priority: number; requirePromotionFromEnvironmentId: string | null }
export interface PromotionExecution { id: string; environmentId: string; status: string; conclusion: string | null; createdAt: Date; sourceCommitSha?: string | null; artifactDigest?: string | null }

/** null: no promotion needed. executionId null: needed, but the source environment hasn't run this commit successfully. */
export type PromotionSource = { fromEnvironmentId: string; fromEnvironmentName: string; executionId: string | null } | null;

export function choosePromotionSource(input: {
  environmentId: string;
  sourceRef: string;
  commitSha: string;
  policies: readonly PromotionPolicy[];
  executions: readonly PromotionExecution[];
  environmentNames: ReadonlyMap<string, string>;
}): PromotionSource {
  const policy = input.policies
    .filter((p) => p.environmentId === input.environmentId)
    .sort((a, b) => a.priority - b.priority)
    .find((p) => matchesPattern(input.sourceRef, p.branchPattern));
  const from = policy?.requirePromotionFromEnvironmentId;
  if (!from) return null;
  const candidates = input.executions
    .filter((e) => e.environmentId === from && e.status === "completed" && e.conclusion === "success" && e.sourceCommitSha === input.commitSha)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const chosen = candidates.find((e) => Boolean(e.artifactDigest)) ?? candidates[0] ?? null;
  return { fromEnvironmentId: from, fromEnvironmentName: input.environmentNames.get(from) ?? "the earlier environment", executionId: chosen?.id ?? null };
}

/** The sentence shown when a ring can't be promoted yet: names the environment to deploy first. */
export function promotionSourceMissingDetail(fromEnvironmentName: string, commitSha: string): string {
  return `This environment only accepts promotions from ${fromEnvironmentName}. Deploy ${commitSha.slice(0, 12)} to ${fromEnvironmentName} successfully first; the rollout then promotes that deployment here.`;
}
