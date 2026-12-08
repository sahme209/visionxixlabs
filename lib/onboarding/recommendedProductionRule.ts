/**
 * The recommended Production deploy rule a new workspace gets from "Get set up" (desktop Home and
 * the cockpit's setup guide) and from the one-click fix when Production refuses for a missing rule.
 *
 * Production deploys are fail-closed (lib/releaseops/deploymentPolicyGuard.ts): they need a rule for
 * the repository that requires a merged pull request, passing tests and promotion of the same commit
 * from an earlier environment. This builds exactly that rule, never a weaker one: the repository's
 * default branch only, a merged PR, passing tests, promoted from Staging. Pure.
 */

export interface RuleRepository { id: string; defaultBranch?: string | null }
export interface RuleEnvironment { id: string; name: string; tier: string; slug?: string | null }
export interface ExistingRule { repositoryId: string; environmentId: string }

export interface RecommendedProductionRule {
  repositoryId: string;
  environmentId: string;
  branchPattern: string;
  requirePrLink: true;
  requireTestsPassing: true;
  requirePromotionFromEnvironmentId: string;
}

/** The environment Production promotes from: a stage-tier environment, preferring one named Staging. */
export function promotionSourceFor(environments: readonly RuleEnvironment[]): RuleEnvironment | null {
  const stage = environments.filter((e) => e.tier === "stage");
  return stage.find((e) => e.slug === "staging" || e.name.trim().toLowerCase() === "staging") ?? stage[0] ?? null;
}

const SAFE_BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$/;

/**
 * One rule per (repository, production environment) pair that has no rule yet. A pair that already
 * has any rule is left alone: changing an existing rule is the owner's call in Settings. Empty when
 * there is no Staging to promote from (create it first) or no repository yet.
 */
export function recommendedProductionRules(input: {
  repositories: readonly RuleRepository[];
  environments: readonly RuleEnvironment[];
  existing: readonly ExistingRule[];
  only?: { repositoryId?: string; environmentId?: string };
}): RecommendedProductionRule[] {
  const from = promotionSourceFor(input.environments);
  if (!from) return [];
  const taken = new Set(input.existing.map((r) => `${r.repositoryId}\u0000${r.environmentId}`));
  const rules: RecommendedProductionRule[] = [];
  for (const env of input.environments) {
    if (env.tier !== "prod") continue;
    if (input.only?.environmentId && env.id !== input.only.environmentId) continue;
    for (const repo of input.repositories) {
      if (input.only?.repositoryId && repo.id !== input.only.repositoryId) continue;
      if (taken.has(`${repo.id}\u0000${env.id}`)) continue;
      const branch = repo.defaultBranch && SAFE_BRANCH.test(repo.defaultBranch) ? repo.defaultBranch : "main";
      rules.push({ repositoryId: repo.id, environmentId: env.id, branchPattern: branch, requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: from.id });
    }
  }
  return rules;
}

/** One sentence describing the rule, shown beside the button that applies it. */
export function describeRecommendedRule(branch: string, fromName: string): string {
  return `Deploys only ${branch}, from a merged pull request with passing tests, after the same commit succeeded in ${fromName}.`;
}
