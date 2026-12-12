/**
 * Status history (pure): daily uptime from hourly samples, incident input rules and the Atom feed.
 *
 * Honesty rule: an hour with no sample is "not checked". It is never counted as operational,
 * so an outage that also stopped the sampler cannot make uptime look better.
 */
import { z } from "zod";

export type Verdict = "operational" | "degraded" | "down" | "unknown";
export type DayState = "operational" | "partial" | "degraded" | "down" | "no_data";
export interface Sample { takenAt: Date; overall: Verdict }
export interface DayBar {
  date: string; state: DayState; checkedHours: number; operationalHours: number; incidentCount: number;
  /** UTC hour of the day's first counted check; absent on days with no checks. */
  firstCheckedHour?: number;
}

/** Days of history /status shows (bars, past incidents, median first update). */
export const STATUS_HISTORY_DAYS = 90;

const HOUR = 3_600_000, DAY = 24 * HOUR;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/** One bar per UTC day, oldest first, ending today. */
export function dailyBars(samples: readonly Sample[], incidents: readonly { startedAt: Date }[], now: Date, days = 90): DayBar[] {
  const byDay = new Map<string, Sample[]>();
  // At most one sample per hour counts, so a retried or doubled cron cannot inflate checked hours.
  const seen = new Set<string>();
  for (const s of samples) {
    const h = s.takenAt.toISOString().slice(0, 13);
    if (seen.has(h)) continue;
    seen.add(h);
    const k = dayKey(s.takenAt);
    (byDay.get(k) ?? byDay.set(k, []).get(k)!).push(s);
  }
  const incidentDays = new Map<string, number>();
  for (const i of incidents) incidentDays.set(dayKey(i.startedAt), (incidentDays.get(dayKey(i.startedAt)) ?? 0) + 1);
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const bars: DayBar[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = dayKey(new Date(todayStart - i * DAY));
    const list = byDay.get(date) ?? [];
    const count = (v: Verdict) => list.filter((s) => s.overall === v).length;
    const down = count("down"), degraded = count("degraded"), operational = count("operational");
    const state: DayState = list.length === 0 ? "no_data" : down ? "down" : degraded ? "degraded" : operational === list.length ? "operational" : "partial";
    const bar: DayBar = { date, state, checkedHours: list.length, operationalHours: operational, incidentCount: incidentDays.get(date) ?? 0 };
    if (list.length) bar.firstCheckedHour = Math.min(...list.map((x) => x.takenAt.getUTCHours()));
    bars.push(bar);
  }
  return bars;
}

/** Plain-English name for each day state, shared by the page, its tooltips and the CSV download. */
export const DAY_STATE_LABEL: Record<DayState, string> = { operational: "Operational", partial: "Partly checked", degraded: "Degraded", down: "Outage", no_data: "Not checked" };

/** Hours of a UTC day that have already happened: 24 for past days, fewer for today. */
export function dayElapsedHours(date: string, now: Date): number {
  return date === dayKey(now) ? now.getUTCHours() + 1 : 24;
}

export interface UptimeFigure {
  operationalPercent: number | null;
  uncheckedHours: number;
  elapsedHours: number;
  /** First day with a recorded check (YYYY-MM-DD), or null when nothing was ever checked. */
  since: string | null;
  /** True when the window reaches back before checks began, so the figure covers less time than asked. */
  partial: boolean;
}

/**
 * Share of elapsed hours that were checked and operational, from the start of the window or from the
 * hour checks began, whichever is later. Hours before the very first check are not part of the
 * service's record, so they are left out rather than counted as down. Every unchecked hour after
 * that still counts against the figure, so a sampler outage can never make uptime look better.
 */
export function uptimeSummary(bars: readonly DayBar[], now: Date): UptimeFigure {
  return windowUptime(bars, now, bars.length);
}

export function formatUtcDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export const INCIDENT_STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
export const INCIDENT_IMPACTS = ["minor", "major", "critical"] as const;
const componentIds = z.array(z.string().regex(/^[a-z0-9_]{1,40}$/)).max(12);

export const newIncidentSchema = z.object({
  title: z.string().trim().min(4).max(140),
  impact: z.enum(INCIDENT_IMPACTS),
  status: z.enum(INCIDENT_STATUSES).default("investigating"),
  components: componentIds.default([]),
  body: z.string().trim().min(4).max(4000),
}).strict();

export const incidentUpdateSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
  body: z.string().trim().min(4).max(4000),
}).strict();

/** A resolved incident stays resolved; reopening means publishing a new incident. */
export function canUpdate(current: string): boolean {
  return current !== "resolved";
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export interface FeedIncident { id: string; title: string; impact: string; status: string; startedAt: Date; updatedAt: Date; updates: { status: string; body: string; createdAt: Date }[] }

/** When an incident last changed: its own record or its newest update, whichever is later. */
function entryUpdated(i: FeedIncident): Date {
  return i.updates.reduce((latest, u) => (u.createdAt > latest ? u.createdAt : latest), i.updatedAt);
}

/**
 * The newest change to any incident in the feed, or undefined for an empty feed. Atom's feed-level
 * updated (RFC 4287 §4.2.15) is the latest time the feed changed, which is not the newest-started
 * incident's time: an older incident resolved after a newer one started is the latest change.
 */
export function feedLastModified(incidents: readonly FeedIncident[]): Date | undefined {
  let latest: Date | undefined;
  for (const i of incidents) {
    const at = entryUpdated(i);
    if (!latest || at > latest) latest = at;
  }
  return latest;
}

/** Atom feed of incidents, newest first, so customers can subscribe in any feed reader. */
export function incidentFeed(siteUrl: string, incidents: readonly FeedIncident[], now: Date): string {
  const updated = (feedLastModified(incidents) ?? now).toISOString();
  const entries = incidents.map((i) => {
    const content = i.updates.map((u) => `${u.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC · ${u.status}: ${u.body}`).join("\n\n");
    return `  <entry>
    <id>${xml(`${siteUrl}/status#incident-${i.id}`)}</id>
    <title>${xml(`${i.title} (${i.impact}, ${i.status})`)}</title>
    <link href="${xml(`${siteUrl}/status/incidents/${encodeURIComponent(i.id)}`)}"/>
    <published>${i.startedAt.toISOString()}</published>
    <updated>${entryUpdated(i).toISOString()}</updated>
    <content type="text">${xml(content)}</content>
  </entry>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${xml(`${siteUrl}/status`)}</id>
  <title>V19 status incidents</title>
  <link rel="self" href="${xml(`${siteUrl}/status/feed.xml`)}"/>
  <link href="${xml(`${siteUrl}/status`)}"/>
  <updated>${updated}</updated>
${entries}
</feed>
`;
}


/** Component ids shown for transparency that don't count toward the overall verdict. */
export const INFORMATIONAL_COMPONENTS: ReadonlySet<string> = new Set(["autonomy_loop"]);

/**
 * Recompute a stored hourly sample's overall verdict without informational components, so
 * hours recorded before that rule don't count an idle agent loop as unknown service health.
 */
export function sampleOverall(stored: Verdict, componentsJson: unknown): Verdict {
  if (!Array.isArray(componentsJson)) return stored;
  const verdicts = componentsJson
    .filter((c): c is { id: string; verdict: Verdict } => !!c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string")
    .filter((c) => !INFORMATIONAL_COMPONENTS.has(c.id))
    .map((c) => c.verdict);
  if (verdicts.length === 0) return stored;
  if (verdicts.includes("down")) return "down";
  if (verdicts.includes("degraded")) return "degraded";
  return verdicts.every((v) => v === "operational") ? "operational" : "unknown";
}

export interface ComponentSample { takenAt: Date; componentsJson: unknown }

/** One component's verdict in a stored sample, or null when the sample didn't record it. */
export function componentVerdict(componentsJson: unknown, componentId: string): Verdict | null {
  if (!Array.isArray(componentsJson)) return null;
  const hit = componentsJson.find((c): c is { id: string; verdict: unknown } => !!c && typeof c === "object" && (c as { id?: unknown }).id === componentId);
  const v = hit?.verdict;
  return v === "operational" || v === "degraded" || v === "down" || v === "unknown" ? v : null;
}

/**
 * Daily bars for one component. Hours where the component wasn't recorded count as not checked,
 * exactly like the overall bars; incidents count on a day only when they list the component.
 */
export function componentDailyBars(samples: readonly ComponentSample[], incidents: readonly { startedAt: Date; components: unknown }[], componentId: string, now: Date, days = 90): DayBar[] {
  const own: Sample[] = [];
  for (const s of samples) {
    const v = componentVerdict(s.componentsJson, componentId);
    if (v) own.push({ takenAt: s.takenAt, overall: v });
  }
  const mine = incidents.filter((i) => Array.isArray(i.components) && i.components.includes(componentId));
  return dailyBars(own, mine, now, days);
}

/** Uptime over the last `days` bars (for 7, 30 and 90-day figures), starting no earlier than the first check. */
export function windowUptime(bars: readonly DayBar[], now: Date, days: number): UptimeFigure {
  if (!bars.length) return { operationalPercent: null, uncheckedHours: 0, elapsedHours: 0, since: null, partial: false };
  const windowStart = bars.length - Math.max(1, Math.min(days, bars.length));
  const first = bars.findIndex((b) => b.checkedHours > 0);
  const hoursToday = now.getUTCHours() + 1;
  if (first < 0) {
    const elapsed = (bars.length - windowStart - 1) * 24 + hoursToday;
    return { operationalPercent: null, uncheckedHours: elapsed, elapsedHours: elapsed, since: null, partial: false };
  }
  const firstHour = bars[first].firstCheckedHour ?? 0;
  const partial = first > windowStart || (first === windowStart && firstHour > 0);
  const start = Math.max(first, windowStart);
  const skipHours = start === first ? firstHour : 0;
  const slice = bars.slice(start);
  const elapsedHours = Math.max(1, (slice.length - 1) * 24 + hoursToday - skipHours);
  const checked = slice.reduce((n, b) => n + b.checkedHours, 0);
  const operational = slice.reduce((n, b) => n + b.operationalHours, 0);
  const since = bars[first].date;
  if (checked === 0) return { operationalPercent: null, uncheckedHours: elapsedHours, elapsedHours, since, partial };
  return { operationalPercent: Math.floor((operational / elapsedHours) * 10000) / 100, uncheckedHours: Math.max(0, elapsedHours - checked), elapsedHours, since, partial };
}

/** Uptime windows shown on /status: overall and for each component. */
export const UPTIME_WINDOWS_DAYS = [7, 30, 90] as const;

/**
 * Windows that checks fully cover, plus one "since <first check>" figure while history is still
 * shorter than the longest window, e.g. [{ label: "7 days", ... }, { label: "since Nov 30", ... }].
 * The list grows to 30 and 90 days on its own as checks accrue.
 */
export function uptimeWindows(bars: readonly DayBar[], now: Date, windows: readonly number[] = UPTIME_WINDOWS_DAYS): Array<{ label: string; percent: number | null }> {
  const out: Array<{ label: string; percent: number | null }> = [];
  let sinceFigure: UptimeFigure | null = null;
  for (const d of windows) {
    const w = windowUptime(bars, now, d);
    if (w.partial) sinceFigure ??= w;
    else out.push({ label: `${d} days`, percent: w.operationalPercent });
  }
  if (sinceFigure?.since) out.push({ label: `since ${formatUtcDay(sinceFigure.since)}`, percent: sinceFigure.operationalPercent });
  return out;
}

/**
 * One line per component, such as "7 days 100% · 30 days 99.9% · 90 days 99.95% checked and
 * operational", or "7 days 100% · since Nov 30 100% ..." while history is shorter than 90 days.
 * A window with no checked hours says "no data" instead of a number.
 */
export function uptimeWindowsText(bars: readonly DayBar[], now: Date, windows: readonly number[] = UPTIME_WINDOWS_DAYS): string {
  const parts = uptimeWindows(bars, now, windows).map((w) => `${w.label} ${w.percent === null ? "no data" : `${w.percent}%`}`);
  return `${parts.join(" · ")} checked and operational`;
}

/** Plain duration such as "2 h 14 min" or "35 min"; ongoing incidents count to `now`. */
/**
 * For an incident still open: how long since the newest public update, so a visitor can tell at a
 * glance whether the page is fresh. Null once resolved. Says so plainly when nothing is posted yet.
 */
export function latestUpdateText(updates: ReadonlyArray<{ createdAt: Date }>, resolvedAt: Date | null, now: Date): string | null {
  if (resolvedAt) return null;
  const newest = updates.reduce<Date | null>((a, u) => (!a || u.createdAt > a ? u.createdAt : a), null);
  if (!newest) return "No public update posted yet";
  const mins = Math.max(0, Math.round((now.getTime() - newest.getTime()) / 60_000));
  return mins < 1 ? "Latest update just now" : `Latest update ${incidentDuration(newest, now, now)} ago`;
}

/**
 * Plain countdown for a maintenance window ("Starts in 5 h 30 min", "Ends in 40 min"). It follows
 * the stored status, so a window is never called finished before V19 marks it complete; null for
 * completed or cancelled windows.
 */
export function maintenanceTimingText(status: string, scheduledFor: Date, scheduledUntil: Date, now: Date): string | null {
  const minsTo = (d: Date) => Math.round((d.getTime() - now.getTime()) / 60_000);
  if (status === "scheduled") return minsTo(scheduledFor) < 1 ? "Starting now" : `Starts in ${incidentDuration(now, scheduledFor, now)}`;
  if (status === "in_progress") return minsTo(scheduledUntil) < 1 ? "Due to finish now" : `Ends in ${incidentDuration(now, scheduledUntil, now)}`;
  return null;
}

export function incidentDuration(startedAt: Date, resolvedAt: Date | null, now: Date): string {
  const mins = Math.max(0, Math.round(((resolvedAt ?? now).getTime() - startedAt.getTime()) / 60_000));
  if (mins < 60) return `${mins} min`;
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return [d ? `${d} d` : "", h ? `${h} h` : "", !d && m ? `${m} min` : ""].filter(Boolean).join(" ");
}
