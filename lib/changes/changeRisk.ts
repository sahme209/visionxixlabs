/**
 * Change risk scoring (pure). One scorer for every change V19 governs: code deployments and
 * non-code changes (config, flags, policy, database, IAM, network, infrastructure).
 *
 * The score is computed from facts about the change and its environment. A caller may DECLARE a
 * higher risk, never a lower one: lowering a risk score to skip approvals is how the 2022 Rogers
 * outage got through (its change was re-rated from High to Low and skipped staged testing).
 */

export const CHANGE_KINDS = ["config", "feature_flag", "secret", "policy", "database", "iam", "network", "infrastructure", "deployment", "deploy_process", "other"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
/** Kinds submitted through /api/v1/changes (deployments have their own route). */
export const SUBMITTABLE_KINDS = ["config", "feature_flag", "policy", "database", "iam", "network", "infrastructure", "other"] as const;
export const RISK_LEVELS = ["low", "medium", "high", "critical"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export interface ChangeRiskInput {
  kind: ChangeKind;
  /** Environment tier: dev | staging | prod (anything else counts as dev). */
  tier: string;
  blastRadiusPercent: number;
  destructive: boolean;
  hasRollbackPlan: boolean;
  /** How to describe a missing rollback path; defaults to "no rollback plan". */
  noRollbackReason?: string;
  /** Submitted by an AI agent or automation acting for one. */
  agentInitiated: boolean;
  /** Recent changes are failing far more often than usual (stability warning elevated). */
  stabilityElevated: boolean;
  /** An incident is open for this environment. */
  openIncident: boolean;
  /** A service in this environment is burning or has spent its error budget. */
  errorBudgetBurning?: boolean;
  /** Local hour (0-23) and weekday (0 = Sunday) where the environment's people work. */
  localHour: number;
  localWeekday: number;
  /** Risk the submitter states. Can only raise the computed level. */
  declaredRisk?: RiskLevel;
}

export interface ChangeRisk { level: RiskLevel; score: number; reasons: string[]; declaredRaised: boolean }

const KIND_WEIGHT: Record<ChangeKind, number> = { iam: 3, network: 3, database: 3, policy: 2, infrastructure: 2, config: 2, secret: 2, deployment: 1, deploy_process: 2, feature_flag: 1, other: 2 };

export function levelRank(level: RiskLevel): number { return RISK_LEVELS.indexOf(level); }

export function scoreChangeRisk(input: ChangeRiskInput): ChangeRisk {
  const reasons: string[] = [];
  let score = 0;
  const add = (points: number, reason: string) => { score += points; reasons.push(reason); };
  if (input.tier === "prod") add(3, "production environment"); else if (["staging", "stage", "preprod", "uat"].includes(input.tier)) add(1, "pre-production environment");
  const kw = KIND_WEIGHT[input.kind];
  if (kw >= 2) add(kw, `${input.kind.replace("_", " ")} change`);
  if (input.destructive) add(3, "destructive (deletes or overwrites data or access)");
  if (input.blastRadiusPercent >= 100) add(3, "reaches the whole fleet at once");
  else if (input.blastRadiusPercent >= 50) add(2, `reaches ${input.blastRadiusPercent}% of the fleet`);
  else if (input.blastRadiusPercent > 10) add(1, `reaches ${input.blastRadiusPercent}% of the fleet`);
  if (!input.hasRollbackPlan) add(2, input.noRollbackReason ?? "no rollback plan");
  if (input.agentInitiated) add(1, "made by an AI agent");
  if (input.stabilityElevated) add(2, "recent changes are failing more than usual");
  if (input.openIncident) add(2, "an incident is open");
  if (input.errorBudgetBurning) add(2, "a service is burning its error budget");
  const weekend = input.localWeekday === 0 || input.localWeekday === 6;
  const lateFriday = input.localWeekday === 5 && input.localHour >= 15;
  const offHours = input.localHour < 7 || input.localHour >= 19;
  if (weekend || lateFriday || offHours) add(1, weekend ? "weekend" : lateFriday ? "Friday afternoon" : "outside working hours");
  const computed: RiskLevel = score <= 3 ? "low" : score <= 6 ? "medium" : score <= 9 ? "high" : "critical";
  const declaredRaised = !!input.declaredRisk && levelRank(input.declaredRisk) > levelRank(computed);
  if (declaredRaised) reasons.push(`declared ${input.declaredRisk} by the submitter`);
  return { level: declaredRaised ? input.declaredRisk! : computed, score, reasons, declaredRaised };
}

/** Approvals the risk alone requires: high needs one person, critical needs two. */
export function approvalsForRisk(level: RiskLevel): number {
  return level === "critical" ? 2 : level === "high" ? 1 : 0;
}

/** Local hour and weekday for an IANA time zone (falls back to UTC on an unknown zone). */
export function localClock(now: Date, timeZone: string | null | undefined): { hour: number; weekday: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || "UTC", hour: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? now.getUTCHours());
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.find((p) => p.type === "weekday")?.value ?? "");
    return { hour: hour % 24, weekday: wd >= 0 ? wd : now.getUTCDay() };
  } catch {
    return { hour: now.getUTCHours(), weekday: now.getUTCDay() };
  }
}

/**
 * Content that deletes or overwrites data or access, whatever the submitter declared: SQL DROP/TRUNCATE,
 * a DELETE or UPDATE without WHERE, and common destructive infrastructure verbs.
 */
export function looksDestructive(content: string | undefined | null): boolean {
  if (!content) return false;
  const sql = content.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
  if (/\b(drop\s+(table|database|schema|index|view|column)|truncate(\s+table)?\s+\w|alter\s+table\s+\S+\s+drop\b)/i.test(sql)) return true;
  for (const stmt of sql.split(";")) {
    if (/\b(delete\s+from|update)\s+\S+/i.test(stmt) && !/\bwhere\b/i.test(stmt)) return true;
  }
  return /\b(terraform\s+destroy|kubectl\s+delete|aws\s+\S+\s+delete-|gcloud\s+\S+.*\sdelete\b|rm\s+-rf)\b/i.test(content);
}
