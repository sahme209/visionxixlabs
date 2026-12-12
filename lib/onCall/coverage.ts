/**
 * Who gets paged over the next days (pure, no I/O). For each severity that pages people about production
 * (critical and high), V19 walks the escalation policy through the coming window and finds the stretches where
 * a page would reach nobody at all ("nobody") or only after the first step had found nobody ("late"). It reads
 * the schedules, covers (overrides) and memberships as they stand now: a later edit changes the answer, so it is
 * a forecast of the current setup, never a promise that someone will answer.
 */
import { onCallAt, parseSteps, policyFor, stepTargets, type OverrideShape, type PolicyStep, type ScheduleShape } from "./onCallKernel";

export const COVERAGE_DAYS = 14;
export const COVERAGE_SEVERITIES = ["critical", "high"] as const;
export type CoverageSeverity = (typeof COVERAGE_SEVERITIES)[number];

export type GapKind = "no_policy" | "nobody" | "late";

export interface CoverageGap {
  kind: GapKind;
  from: Date;
  until: Date;
  /** For "late": minutes after the page before anyone is reached. */
  lateMinutes?: number;
  /** The person a schedule names who is no longer a member, when that is why a step reaches nobody. */
  formerMemberIds?: string[];
}

export interface SeverityCoverage {
  severities: CoverageSeverity[];
  policyId: string | null;
  policyName: string | null;
  gaps: CoverageGap[];
  /** Hours in the window with nobody reached at all. */
  nobodyHours: number;
  /** Hours in the window where the first step reaches nobody and a later step does. */
  lateHours: number;
}

export interface CoverageReport {
  from: Date;
  until: Date;
  days: number;
  bySeverity: SeverityCoverage[];
  /** One sentence for the cockpit. */
  line: string;
  clear: boolean;
}

interface PolicyShape { id: string; name: string; severities: readonly string[]; stepsJson: unknown; repeatTimes: number; createdAt: Date }

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** Never walk more change points than this (a 1-hour shift over 14 days is 336). */
const MAX_POINTS = 4000;

/** Every instant in [from, until) where the answer can change: shift handoffs, cover starts and ends. */
function changePoints(schedules: readonly ScheduleShape[], overrides: readonly OverrideShape[], from: Date, until: Date): number[] {
  const a = from.getTime();
  const b = until.getTime();
  const points = new Set<number>([a]);
  for (const s of schedules) {
    const start = s.rotationStartAt.getTime();
    if (start > a && start < b) points.add(start);
    const step = Math.max(1, s.shiftHours) * HOUR_MS;
    let t = start > a ? start : start + Math.ceil((a - start) / step) * step;
    while (t < b && points.size < MAX_POINTS) {
      if (t > a) points.add(t);
      t += step;
    }
  }
  for (const o of overrides) {
    for (const t of [o.startsAt.getTime(), o.endsAt.getTime()]) if (t > a && t < b) points.add(t);
  }
  return [...points].sort((x, y) => x - y);
}

/** Who a step reaches at `at`, and the former member a schedule names when it reaches nobody. */
function stepReach(step: PolicyStep, schedules: readonly ScheduleShape[], overrides: readonly OverrideShape[], memberIds: ReadonlySet<string>, at: Date): { reached: boolean; formerMemberId: string | null } {
  let formerMemberId: string | null = null;
  // A step that pages several targets reaches someone as soon as one of them does.
  for (const target of stepTargets(step)) {
    if (target.kind === "user") {
      if (memberIds.has(target.id)) return { reached: true, formerMemberId: null };
      formerMemberId ??= target.id;
      continue;
    }
    const schedule = schedules.find((s) => s.id === target.id);
    const who = schedule ? onCallAt(schedule, overrides, at).userId : null;
    if (!who) continue;
    if (memberIds.has(who)) return { reached: true, formerMemberId: null };
    formerMemberId ??= who;
  }
  return { reached: false, formerMemberId };
}

/**
 * At one instant: reached at once, reached after N minutes, or nobody. Each step is checked when it would fire
 * (a page at `at` reaches step k at at + afterMinutes), one pass through the steps (repeats page the same people).
 */
function reachAt(steps: readonly PolicyStep[], schedules: readonly ScheduleShape[], overrides: readonly OverrideShape[], memberIds: ReadonlySet<string>, at: Date):
  { kind: "ok" } | { kind: "late"; minutes: number; former: string[] } | { kind: "nobody"; former: string[] } {
  const former: string[] = [];
  for (const step of steps) {
    const when = new Date(at.getTime() + step.afterMinutes * MINUTE_MS);
    const r = stepReach(step, schedules, overrides, memberIds, when);
    if (r.reached) return step.afterMinutes === 0 ? { kind: "ok" } : { kind: "late", minutes: step.afterMinutes, former };
    if (r.formerMemberId && !former.includes(r.formerMemberId)) former.push(r.formerMemberId);
  }
  return { kind: "nobody", former };
}

function sameGap(a: CoverageGap, kind: GapKind, minutes: number | undefined): boolean {
  return a.kind === kind && a.lateMinutes === minutes;
}

function coverageFor(policy: PolicyShape | null, schedules: readonly ScheduleShape[], overrides: readonly OverrideShape[], memberIds: ReadonlySet<string>, from: Date, until: Date): { gaps: CoverageGap[]; policyName: string | null } {
  if (!policy) return { policyName: null, gaps: [{ kind: "no_policy", from, until }] };
  const parsed = parseSteps(policy.stepsJson);
  if (!parsed.ok || !parsed.value.length) return { policyName: policy.name, gaps: [{ kind: "nobody", from, until }] };
  const steps = parsed.value;
  // A step fires up to its delay after the page, so its change points are shifted back by that delay.
  const shifted = steps.flatMap((s) => {
    const back = s.afterMinutes * MINUTE_MS;
    return changePoints(schedules, overrides, new Date(from.getTime() + back), new Date(until.getTime() + back)).map((t) => t - back);
  });
  const points = [...new Set([from.getTime(), ...shifted.filter((t) => t >= from.getTime() && t < until.getTime())])].sort((x, y) => x - y).slice(0, MAX_POINTS);
  const gaps: CoverageGap[] = [];
  points.forEach((t, i) => {
    const end = i + 1 < points.length ? points[i + 1] : until.getTime();
    const r = reachAt(steps, schedules, overrides, memberIds, new Date(t));
    if (r.kind === "ok") return;
    const minutes = r.kind === "late" ? r.minutes : undefined;
    const last = gaps[gaps.length - 1];
    if (last && last.until.getTime() === t && sameGap(last, r.kind, minutes)) {
      last.until = new Date(end);
      for (const id of r.former) if (!last.formerMemberIds?.includes(id)) last.formerMemberIds = [...(last.formerMemberIds ?? []), id];
      return;
    }
    gaps.push({ kind: r.kind, from: new Date(t), until: new Date(end), ...(minutes !== undefined ? { lateMinutes: minutes } : {}), ...(r.former.length ? { formerMemberIds: [...r.former] } : {}) });
  });
  return { policyName: policy.name, gaps };
}

const hoursOf = (gaps: readonly CoverageGap[], kinds: readonly GapKind[]) =>
  Math.round(gaps.filter((g) => kinds.includes(g.kind)).reduce((sum, g) => sum + (g.until.getTime() - g.from.getTime()), 0) / HOUR_MS * 10) / 10;

const SEVERITY_WORD: Record<CoverageSeverity, string> = { critical: "critical", high: "high" };

function hoursText(h: number): string {
  if (h >= 24 && Number.isInteger(h / 24)) return `${h / 24} day${h === 24 ? "" : "s"}`;
  return `${h} hour${h === 1 ? "" : "s"}`;
}

/** Coverage of the critical and high escalation policies over [now, now + days). */
export function coverageReport(input: {
  policies: readonly PolicyShape[];
  schedules: readonly ScheduleShape[];
  overrides: readonly OverrideShape[];
  memberIds: ReadonlySet<string>;
  now: Date;
  days?: number;
}): CoverageReport {
  const days = input.days ?? COVERAGE_DAYS;
  const from = input.now;
  const until = new Date(from.getTime() + days * 24 * HOUR_MS);
  const results: SeverityCoverage[] = [];
  for (const severity of COVERAGE_SEVERITIES) {
    const policy = policyFor(input.policies, severity);
    // Critical and high usually share a policy: say it once.
    const same = results.find((r) => r.policyId === (policy?.id ?? null));
    if (same) { same.severities.push(severity); continue; }
    const { gaps, policyName } = coverageFor(policy, input.schedules, input.overrides, input.memberIds, from, until);
    results.push({ severities: [severity], policyId: policy?.id ?? null, policyName, gaps, nobodyHours: hoursOf(gaps, ["no_policy", "nobody"]), lateHours: hoursOf(gaps, ["late"]) });
  }
  const clear = results.every((r) => !r.gaps.length);
  const parts = results.filter((r) => r.gaps.length).map((r) => {
    const who = r.severities.map((s) => SEVERITY_WORD[s]).join(" or ");
    if (r.gaps.some((g) => g.kind === "no_policy")) return `no escalation policy pages for ${who} incidents`;
    const bits = [
      r.nobodyHours > 0 ? `a ${who} page would reach nobody for ${hoursText(r.nobodyHours)}` : null,
      r.lateHours > 0 ? `${r.nobodyHours > 0 ? "and" : `a ${who} page`} would reach someone only after the first step for ${hoursText(r.lateHours)}` : null,
    ].filter(Boolean);
    return bits.join(" ");
  });
  const line = clear
    ? `For the next ${days} days, every critical and high page reaches someone at once, as the schedules stand now.`
    : `In the next ${days} days, ${parts.join("; ")}, as the schedules stand now.`;
  return { from, until, days, bySeverity: results, line: line.charAt(0).toUpperCase() + line.slice(1), clear };
}
