import "server-only";

import { prisma } from "@/lib/db";
import { approvalsForRisk, localClock, scoreChangeRisk, type ChangeRisk } from "@/lib/changes/changeRisk";
import { readStabilityWarning, type StabilityRepo } from "@/lib/releaseops/stabilityWarning";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";

/**
 * Risk of a code deployment, scored by the same rules as every other change: environment tier,
 * whether there is anything to roll back to, failing recent releases, an open incident, a burning
 * error budget and the local time (weekend, Friday afternoon, outside working hours). It is shown on
 * every deploy and audited. An environment tagged `risk-gate:on` also turns risk into approvals:
 * high needs one approver, critical two, on top of (never below) the environment's own rule.
 */
export interface DeployRiskAssessment { risk: ChangeRisk; enforced: boolean; riskApprovals: number; complete: boolean }

type Env = { id: string; tier: string; tags?: readonly string[] | null; changeWindowRuleJson?: unknown };

export function riskGateEnabled(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes("risk-gate:on");
}

export async function assessDeployRisk(organizationId: string, environment: Env, now: Date): Promise<DeployRiskAssessment> {
  let complete = true;
  const lost = <T,>(fallback: T) => () => { complete = false; return fallback; };
  const [stability, openIncident, previousSuccess, budget] = await Promise.all([
    readStabilityWarning(prisma as unknown as StabilityRepo, organizationId, now).catch(lost(null)),
    Promise.resolve().then(() => prisma.deploymentIncident.count({ where: { organizationId, status: "open", severity: { in: ["high", "critical"] } } })).then((n) => n > 0, lost(true)),
    Promise.resolve().then(() => prisma.deploymentExecution.findFirst({ where: { organizationId, environmentId: environment.id, status: "completed", conclusion: "success" }, select: { id: true } })).then((r) => !!r, lost(false)),
    readErrorBudget(organizationId, environment, now).then((b) => (b === undefined ? lost(null)() : b), lost(null)),
  ]);
  const tz = (environment.changeWindowRuleJson as { timeZone?: string } | null | undefined)?.timeZone ?? null;
  const clock = localClock(now, tz);
  const risk = scoreChangeRisk({
    kind: "deployment", tier: environment.tier, blastRadiusPercent: 100, destructive: false,
    hasRollbackPlan: previousSuccess, noRollbackReason: "no earlier successful deploy here to roll back to", agentInitiated: false, stabilityElevated: stability?.level === "elevated", openIncident,
    errorBudgetBurning: !!budget && (budget.evaluation.verdict === "burning_fast" || budget.evaluation.verdict === "exhausted"),
    localHour: clock.hour, localWeekday: clock.weekday,
  });
  const enforced = riskGateEnabled(environment.tags);
  return { risk, enforced, riskApprovals: enforced ? approvalsForRisk(risk.level) : 0, complete };
}

/**
 * Approvals a deploy to this environment needs right now: the environment's rule, raised by risk
 * when the environment enforces it. -1 when either can't be read (callers fail closed).
 */
export async function deployApprovalsRequired(organizationId: string, environment: Env, now: Date): Promise<{ required: number; assessment: DeployRiskAssessment | null }> {
  const rule = await requiredApprovalsFor(organizationId, environment.id).catch(() => -1);
  if (rule < 0) return { required: -1, assessment: null };
  if (!riskGateEnabled(environment.tags)) return { required: rule, assessment: null };
  const assessment = await assessDeployRisk(organizationId, environment, now);
  if (!assessment.complete) return { required: -1, assessment };
  return { required: Math.max(rule, assessment.riskApprovals), assessment };
}
