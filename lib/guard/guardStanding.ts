/**
 * Production guard round 5: the guard's standing on an environment, said where people deploy and in "Needs you".
 * Pure: it reads the environment-wide guard report (`guardOverview`), never a deploy's own report.
 *
 * - `guardStanding` is one line for the desktop Deploy header and a short tag for the environment button.
 * - `guardSetupGaps` lists guarded environments the guard holds because something is missing (no Watch on it,
 *   nobody on call). Those need an owner or admin; a fire is already in "Needs you" through Watch and On-call pages,
 *   and an unreadable fact is usually gone in a minute, so neither is listed here.
 */

export type StandingRuleStatus = "met" | "broken" | "unknown" | "not_applicable";
export interface StandingReport { verdict: "clear" | "blocked" | "unknown"; rules: Array<{ rule: string; status: StandingRuleStatus; why: string; fix: string | null }> }
export interface StandingRow { environmentId: string; name: string; on: boolean; soakMinutes: number; report: StandingReport | null }

export type GuardStandingTone = "clear" | "holding" | "checking" | "off";
export interface GuardStanding { tone: GuardStandingTone; /** Short tag for the environment button; null when nothing is worth a tag. */ tag: string | null; text: string }

/** Rules a person must set up; while one is broken the guard holds every deploy, fixes included. */
export const GUARD_SETUP_RULES = ["watched", "someone_on_call"] as const;
const ORDER = ["watched", "someone_on_call", "no_fire", "proven_below"];

const firstBroken = (report: StandingReport) =>
  report.rules.filter((r) => r.status === "broken").sort((a, b) => ORDER.indexOf(a.rule) - ORDER.indexOf(b.rule))[0] ?? null;

export function guardStanding(row: StandingRow): GuardStanding {
  if (!row.on) return { tone: "off", tag: null, text: "Production guard is off here. Owners and admins can switch it on in the cockpit, under Watch → Production guard." };
  const report = row.report;
  if (!report || report.verdict === "unknown") {
    const why = report?.rules.find((r) => r.status === "unknown")?.why ?? "V19 couldn't read this environment's facts.";
    return { tone: "checking", tag: "Guard checking", text: `Production guard can't check right now, so deploys here wait. ${why}` };
  }
  if (report.verdict === "clear") {
    return { tone: "clear", tag: "Guard on", text: `Production guard on: every rule holds right now. Each deploy still needs its commit to have run below production for ${row.soakMinutes} minutes.` };
  }
  const broken = firstBroken(report)!;
  const setup = report.rules.some((r) => r.status === "broken" && (GUARD_SETUP_RULES as readonly string[]).includes(r.rule));
  if (!setup && broken.rule === "no_fire") {
    return { tone: "holding", tag: "Fixes only", text: `Production guard: production is unhealthy, so only a rollback or a deploy with a stated fix goes out. ${broken.why}` };
  }
  return { tone: "holding", tag: "Guard holding", text: `Production guard is holding every deploy here. ${broken.why}${broken.fix ? ` ${broken.fix}` : ""}` };
}

export interface GuardSetupGap { id: string; environmentId: string; environment: string; rules: string[]; why: string; fix: string | null }

/**
 * Guarded environments held because something is missing. The id carries the missing rules, so the gap alerts
 * again only when what is missing changes.
 */
export function guardSetupGaps(rows: readonly StandingRow[]): GuardSetupGap[] {
  const gaps: GuardSetupGap[] = [];
  for (const row of rows) {
    if (!row.on || !row.report) continue;
    const missing = row.report.rules
      .filter((r) => r.status === "broken" && (GUARD_SETUP_RULES as readonly string[]).includes(r.rule))
      .sort((a, b) => ORDER.indexOf(a.rule) - ORDER.indexOf(b.rule));
    if (!missing.length) continue;
    gaps.push({ id: `guard:${row.environmentId}:${missing.map((r) => r.rule).join("+")}`, environmentId: row.environmentId, environment: row.name, rules: missing.map((r) => r.rule), why: missing[0]!.why, fix: missing[0]!.fix });
  }
  return gaps;
}
