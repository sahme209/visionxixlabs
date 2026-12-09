import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  configuredTrialRules,
  isTrialRule,
  TRIAL_RULE_LABEL,
  TRIAL_RULES,
  trialInsights,
  trialRulesFromTags,
  withTrialTag,
  type TrialInsight,
  type TrialRule,
} from "./ruleTrials";
import type { MergeCheckOutcome } from "./forgejoMergeCheckClient";
import { listV19CodeEnvironmentSwitches } from "./conversationRuleServer";

/**
 * Rules on trial for V19 Code ("Try rules before enforcing them"). Owners and
 * admins put one of an environment's V19 Code merge rules on trial or enforce it
 * again (tag `merge:trial:<rule>`, audit `forgejo.rule_trial_on|off`). The merge
 * check cron records each pull request head a rule on trial would have held
 * (`forgejo.rule_trial_held`, once per head and set of rules), and V19 merges
 * record the rules on trial that would have stopped them (`forgejo.pull_merged`
 * detail `trialRules`). The insights count those records over 30 days.
 */

export const TRIAL_INSIGHT_DAYS = 30;
const INSIGHT_ROWS = 2000;

export interface RuleTrialEnvironment {
  environmentId: string;
  environment: string;
  branches: string[];
  /** The V19 Code merge rules this environment has set up, each enforced or on trial. */
  rules: Array<{ rule: TrialRule; label: string; trial: boolean }>;
}

export interface RuleTrialOverview {
  environments: RuleTrialEnvironment[];
  /** Per rule on trial anywhere; null when the records couldn't be read (never shown as nothing). */
  insights: TrialInsight[] | null;
  /** True when the record limit was reached, so the counts may be low. */
  capped: boolean;
}

/** Environments V19 Code repositories deploy to, with their configured rules. */
async function v19CodeEnvironments(organizationId: string): Promise<RuleTrialEnvironment[]> {
  const rows = await listV19CodeEnvironmentSwitches(organizationId, () => false);
  if (rows.length === 0) return [];
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: rows.map((row) => row.environmentId) } }, select: { id: true, tags: true } });
  return rows.map((row) => {
    const tags = envs.find((env) => env.id === row.environmentId)?.tags ?? [];
    const trial = new Set(trialRulesFromTags(tags));
    // A rule left on trial after it was switched off is still listed, so it can be enforced (cleared) again.
    const listed = TRIAL_RULES.filter((rule) => trial.has(rule) || configuredTrialRules(tags).includes(rule));
    return { environmentId: row.environmentId, environment: row.environment, branches: row.branches, rules: listed.map((rule) => ({ rule, label: TRIAL_RULE_LABEL[rule], trial: trial.has(rule) })) };
  });
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export async function readRuleTrials(organizationId: string, now = new Date()): Promise<RuleTrialOverview> {
  const environments = await v19CodeEnvironments(organizationId);
  const onTrial = [...new Set(environments.flatMap((env) => env.rules.filter((rule) => rule.trial).map((rule) => rule.rule)))];
  if (onTrial.length === 0) return { environments, insights: [], capped: false };
  const since = new Date(now.getTime() - TRIAL_INSIGHT_DAYS * 86_400_000);
  try {
    const [held, merged] = await Promise.all([
      prisma.auditEvent.findMany({ where: { organizationId, kind: "forgejo.rule_trial_held", createdAt: { gte: since } }, select: { subjectId: true, detailJson: true }, orderBy: { createdAt: "desc" }, take: INSIGHT_ROWS }),
      prisma.auditEvent.findMany({ where: { organizationId, kind: "forgejo.pull_merged", createdAt: { gte: since } }, select: { detailJson: true }, orderBy: { createdAt: "desc" }, take: INSIGHT_ROWS }),
    ]);
    const checks = held.map((row) => {
      const detail = (row.detailJson ?? {}) as Record<string, unknown>;
      return { repository: row.subjectId, number: typeof detail.number === "number" ? detail.number : -1, trialRules: stringList(detail.trialRules) };
    });
    const merges = merged.map((row) => ({ trialRules: stringList(((row.detailJson ?? {}) as Record<string, unknown>).trialRules) }));
    return {
      environments,
      insights: trialInsights(checks, merges, onTrial.filter(isTrialRule)),
      capped: held.length >= INSIGHT_ROWS || merged.length >= INSIGHT_ROWS,
    };
  } catch {
    return { environments, insights: null, capped: false };
  }
}

export async function setRuleTrial(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  rule: TrialRule,
  trial: boolean,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" | "rule_not_set_up" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const current = trialRulesFromTags(env.tags).includes(rule);
  if (current === trial) return { ok: true, changed: false };
  // Only a rule the environment has set up can go on trial; enforcing one again is always allowed.
  if (trial && !configuredTrialRules(env.tags).includes(rule)) return { ok: false, error: "rule_not_set_up" };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withTrialTag(env.tags, rule, trial) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: trial ? "forgejo.rule_trial_on" : "forgejo.rule_trial_off",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: trial
        ? `Put "${TRIAL_RULE_LABEL[rule]}" on trial for V19 Code pull requests deploying to ${env.name}: it is checked and shown, but doesn't block merges`
        : `Enforced "${TRIAL_RULE_LABEL[rule]}" again for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, rule, trial },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}

/**
 * Records each pull request head a rule on trial would have held, once per head
 * and set of rules. Best-effort: a failed read or write never stops the merge check.
 */
export async function recordTrialHolds(organizationId: string, repositoryId: string, repositoryName: string, outcomes: readonly MergeCheckOutcome[], now = new Date()): Promise<void> {
  const holding = outcomes.filter((outcome) => (outcome.verdict.trial?.rules ?? []).length > 0);
  if (holding.length === 0) return;
  try {
    const since = new Date(now.getTime() - TRIAL_INSIGHT_DAYS * 86_400_000);
    const seen = await prisma.auditEvent.findMany({
      where: { organizationId, kind: "forgejo.rule_trial_held", subjectId: repositoryId, createdAt: { gte: since } },
      select: { detailJson: true },
      take: INSIGHT_ROWS,
    });
    const keys = new Set(seen.map((row) => {
      const detail = (row.detailJson ?? {}) as Record<string, unknown>;
      return `${String(detail.number)}:${String(detail.headSha)}:${stringList(detail.trialRules).join(",")}`;
    }));
    for (const outcome of holding) {
      const rules = outcome.verdict.trial?.rules ?? [];
      const key = `${outcome.number}:${outcome.headSha}:${rules.join(",")}`;
      if (keys.has(key)) continue;
      keys.add(key);
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId,
        kind: "forgejo.rule_trial_held",
        subjectKind: "repository",
        subjectId: repositoryId,
        outcome: "skipped",
        summary: `Rules on trial would have held ${repositoryName}#${outcome.number} (${outcome.headSha.slice(0, 12)}): ${rules.map((rule) => TRIAL_RULE_LABEL[rule]).join(", ")}. Not enforced.`,
        actorUserId: null,
        detailJson: { number: outcome.number, headSha: outcome.headSha, trialRules: rules, trialReasons: outcome.verdict.trial?.reasons ?? [], state: outcome.verdict.state },
      });
    }
  } catch { /* best-effort */ }
}
