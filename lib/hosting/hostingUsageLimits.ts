/**
 * V19 Hosting monthly usage limits, like Vercel's spend notifications but in requests and data sent, never a price:
 * a person sets how many requests and how much data an app may serve in a calendar month (UTC, all environments and
 * previews together) and V19 tells them when it reaches 50%, 75% and 100%, once each per month, with where the month
 * is heading at the current pace. A limit never stops traffic: it is a heads-up only. Pure; hostingUsageLimitsStore.ts
 * reads the numbers and raises the alert.
 */
import { bytesText, compactNumber } from "@/lib/hosting/hostingUsage";

export const USAGE_STEPS = [50, 75, 100] as const;
export type UsageStep = (typeof USAGE_STEPS)[number];
export type UsageMetric = "requests" | "data";
export const GB = 1024 ** 3;
/** A pace is only given after this much of the month has passed; earlier it would be a guess. */
export const PACE_MIN_MS = 2 * 86_400_000;

export interface UsageLimits { monthlyRequests: number | null; monthlyGb: number | null }
export interface MonthTotals { requests: number; bytesOut: number }

export function monthStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function monthEnd(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** Where the month ends up if the rest of it goes like the part so far; null too early in the month. */
export function paceToMonthEnd(sofar: number, now: number): number | null {
  const from = monthStart(now), to = monthEnd(now);
  const elapsed = now - from;
  if (elapsed < PACE_MIN_MS) return null;
  return (sofar * (to - from)) / elapsed;
}

/** The highest step a share has reached (0..), or null below the first. */
export function stepReached(used: number, limit: number): UsageStep | null {
  if (!(limit > 0)) return null;
  const share = (used / limit) * 100;
  let reached: UsageStep | null = null;
  for (const s of USAGE_STEPS) if (share >= s) reached = s;
  return reached;
}

const METRIC_WORD: Record<UsageMetric, string> = { requests: "Requests", data: "Data sent" };
const SENT_RE = /\b(Requests|Data sent) this month (?:reached|passed) (\d+)% of the limit/g;

/** Which steps an alert's text already told about, e.g. "requests:75". The text is V19's own (usageLimitSummary). */
export function stepsToldIn(summary: string): string[] {
  const out: string[] = [];
  for (const m of summary.matchAll(SENT_RE)) out.push(`${m[1] === "Requests" ? "requests" : "data"}:${m[2]}`);
  return out;
}

function monthName(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
}

function amount(metric: UsageMetric, n: number): string {
  return metric === "requests" ? compactNumber(n) : bytesText(n);
}

/**
 * What to tell now: for each metric with a limit, the highest step reached that was not told yet this month (a jump
 * from 40% to 110% says 100% once, not three times). Null when there is nothing new.
 */
export function usageLimitSummary(totals: MonthTotals, limits: UsageLimits, told: ReadonlySet<string>, now: number): { summary: string; steps: string[] } | null {
  const lines: string[] = [];
  const steps: string[] = [];
  const check = (metric: UsageMetric, used: number, limit: number | null) => {
    if (limit === null) return;
    const step = stepReached(used, limit);
    if (step === null) return;
    // Anything at or above this step already told means nothing new for this metric.
    if (USAGE_STEPS.some((s) => s >= step && told.has(`${metric}:${s}`))) return;
    const pace = paceToMonthEnd(used, now);
    const verb = step === 100 ? "passed" : "reached";
    const paceText = pace === null ? "" : ` At this pace about ${amount(metric, pace)} by the end of ${monthName(now)}.`;
    lines.push(`${METRIC_WORD[metric]} this month ${verb} ${step}% of the limit: ${amount(metric, used)} of ${amount(metric, limit)}.${paceText}`);
    steps.push(`${metric}:${step}`);
  };
  check("requests", totals.requests, limits.monthlyRequests);
  check("data", totals.bytesOut, limits.monthlyGb === null ? null : limits.monthlyGb * GB);
  if (!lines.length) return null;
  return { summary: `${lines.join(" ")} Nothing is stopped or slowed: a limit is a heads-up only. Change it under Settings → Alerts.`, steps };
}

export interface MonthMeter { metric: UsageMetric; used: number; limit: number | null; share: number | null; pace: number | null; paceShare: number | null; tone: "ok" | "warn" | "bad" | "idle" }

/** The Usage tab's "This month" bars: what was used, against the limit when there is one, and where it is heading. */
export function monthMeters(totals: MonthTotals, limits: UsageLimits, now: number): MonthMeter[] {
  const make = (metric: UsageMetric, used: number, limit: number | null): MonthMeter => {
    const pace = paceToMonthEnd(used, now);
    const share = limit ? used / limit : null;
    const paceShare = limit && pace !== null ? pace / limit : null;
    const tone = share === null ? "idle" : share >= 1 ? "bad" : share >= 0.75 || (paceShare !== null && paceShare >= 1) ? "warn" : "ok";
    return { metric, used, limit, share, pace, paceShare, tone };
  };
  return [make("requests", totals.requests, limits.monthlyRequests), make("data", totals.bytesOut, limits.monthlyGb === null ? null : limits.monthlyGb * GB)];
}

/** One plain line under a meter, e.g. "76% of the limit. At this pace about 11M by the end of December." */
export function meterSentence(m: MonthMeter, now: number): string {
  const head = m.limit === null
    ? "No limit set."
    : `${Math.round((m.share ?? 0) * 100)}% of the limit.`;
  const pace = m.pace === null ? " Too early in the month to say where it is heading." : ` At this pace about ${amount(m.metric, m.pace)} by the end of ${monthName(now)}${m.paceShare !== null && m.paceShare >= 1 && (m.share ?? 0) < 1 ? ", over the limit" : ""}.`;
  return `${head}${pace}`;
}
