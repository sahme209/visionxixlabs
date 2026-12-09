/**
 * Coverage gaps in the desktop app (guard round 11). Pure, no imports, so the desktop can use it.
 *
 * Input is the `coverage` JSON that `readOnCall` returns (`lib/onCall/onCallHttp.ts` coverageJson, forecast by
 * `lib/onCall/coverage.ts`). Only "nobody" and "no_policy" gaps make a Needs you item; a "late" gap (first step reaches
 * nobody, a later step does) is shown on the On-call page but is not urgent enough to interrupt anyone.
 * A forecast of the current setup, never a promise; null coverage means unreadable and is never treated as clear.
 */

export interface CoverageGapView { kind: "nobody" | "no_policy" | "late" | string; from: string; until: string; lateMinutes: number | null; formerMemberIds: string[] }
export interface CoverageSeverityView { severities: string[]; policyName: string | null; nobodyHours: number; lateHours: number; gaps: CoverageGapView[] }
export interface CoverageView { days: number; from: string; until: string; clear: boolean; line: string; bySeverity: CoverageSeverityView[] }

export interface CoverageAttention {
  /** Changes when the first unreached stretch or the number of them changes, so the bell alerts again only then. */
  id: string;
  title: string;
  detail: string;
  /** When the first stretch where a page reaches nobody starts. */
  firstFrom: string;
  stretches: number;
}

const HOUR = 3_600_000;

/** The Needs you item for owners and admins, or null when every critical and high page reaches someone (or only late). */
export function coverageAttention(coverage: CoverageView | null | undefined, now = Date.now()): CoverageAttention | null {
  if (!coverage || coverage.clear) return null;
  const unreached = coverage.bySeverity
    .flatMap((s) => s.gaps.filter((g) => g.kind === "nobody" || g.kind === "no_policy"))
    .filter((g) => Date.parse(g.until) > now)
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  const first = unreached[0];
  if (!first) return null;
  const noPolicy = unreached.every((g) => g.kind === "no_policy");
  const startsIn = Date.parse(first.from) - now;
  const when = startsIn <= 0 ? "right now" : startsIn < 24 * HOUR ? `in ${Math.max(1, Math.round(startsIn / HOUR))} h` : `in ${Math.round(startsIn / (24 * HOUR))} days`;
  return {
    id: `coverage:${first.kind}:${first.from}:${unreached.length}`,
    title: noPolicy ? "No escalation policy pages critical or high incidents" : `A critical or high page would reach nobody ${when}`,
    detail: coverage.line,
    firstFrom: first.from,
    stretches: unreached.length,
  };
}

/** One gap as a short sentence for the On-call page ("Thu 09:00 – Fri 09:00: nobody would be paged"). */
export function coverageGapLine(gap: CoverageGapView, timeZone: string): string {
  const fmt = (iso: string) => {
    try { return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso)); }
    catch { return iso.slice(0, 16).replace("T", " "); }
  };
  const span = `${fmt(gap.from)} – ${fmt(gap.until)}`;
  const former = gap.formerMemberIds.length ? ` (shifts of ${gap.formerMemberIds.length === 1 ? "someone who has left" : `${gap.formerMemberIds.length} people who have left`})` : "";
  if (gap.kind === "no_policy") return `${span}: no escalation policy pages these incidents`;
  if (gap.kind === "late") return `${span}: the first step reaches nobody, the step after ${gap.lateMinutes ?? 0} minutes reaches someone${former}`;
  return `${span}: a page would reach nobody${former}`;
}
