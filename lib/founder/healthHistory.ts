/**
 * Paying-customer health over time (pure). The daily health watch keeps one snapshot of every paying
 * workspace's band (`customer_health_snapshot`). This turns the last 30 days of snapshots into one
 * point per day and the changes over the last week: who slipped to "At risk", who came back, and who
 * has stayed at risk the whole time. A day with no snapshot is a gap, never a zero.
 */
import type { HealthBand } from "./operations";
import type { HealthSnapshot } from "./healthWatch";

export const HISTORY_DAYS = 30;
export const WEEK_DAYS = 7;
/** At risk in every snapshot for at least this many days counts as stuck. */
export const STUCK_DAYS = 14;
/** Most workspaces each change list names; the counts still cover all of them. */
export const HISTORY_LIST_MAX = 8;

const DAY_MS = 86_400_000;

export interface DatedSnapshot { at: Date; bands: HealthSnapshot }

export interface HealthDay {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  /** null when no snapshot was taken that day. */
  counts: Record<HealthBand, number> | null;
}

export interface HealthHistory {
  days: HealthDay[];
  /** Snapshots that fell inside the window. */
  snapshots: number;
  /** The latest snapshot's counts, or null with no snapshot. */
  latest: { at: Date; counts: Record<HealthBand, number>; paying: number } | null;
  /** Compared with the snapshot nearest to a week before the latest one (oldest available when the window is shorter). */
  week: {
    since: Date;
    slipped: string[];
    slippedCount: number;
    cameBack: string[];
    cameBackCount: number;
    /** At risk then and now, and in every snapshot since STUCK_DAYS ago. */
    stuck: string[];
    stuckCount: number;
    atRiskThen: number;
    atRiskNow: number;
  } | null;
  headline: string;
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const emptyCounts = (): Record<HealthBand, number> => ({ healthy: 0, watch: 0, at_risk: 0, new: 0 });

function countsOf(bands: HealthSnapshot): Record<HealthBand, number> {
  const c = emptyCounts();
  for (const b of Object.values(bands)) c[b] += 1;
  return c;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function healthHistory(snapshots: readonly DatedSnapshot[], now: Date): HealthHistory {
  const start = now.getTime() - (HISTORY_DAYS - 1) * DAY_MS;
  const firstDay = Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate());
  const inWindow = snapshots
    .filter((s) => s.at.getTime() >= firstDay && s.at.getTime() <= now.getTime())
    .slice()
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  // Latest snapshot of each UTC day.
  const perDay = new Map<string, DatedSnapshot>();
  for (const s of inWindow) perDay.set(dayOf(s.at), s);
  const days: HealthDay[] = [];
  for (let i = 0; i < HISTORY_DAYS; i++) {
    const day = dayOf(new Date(firstDay + i * DAY_MS));
    const s = perDay.get(day);
    days.push({ day, counts: s ? countsOf(s.bands) : null });
  }

  if (!inWindow.length) {
    return { days, snapshots: 0, latest: null, week: null, headline: "No health snapshot in the last 30 days. The daily health watch records one each day once it runs." };
  }

  const last = inWindow[inWindow.length - 1];
  const latestCounts = countsOf(last.bands);
  const paying = Object.keys(last.bands).length;
  const latest = { at: last.at, counts: latestCounts, paying };

  if (inWindow.length < 2) {
    return { days, snapshots: 1, latest, week: null, headline: `${plural(latestCounts.at_risk, "paying customer")} at risk of ${paying}. Changes show once there is more than one day of snapshots.` };
  }

  // The snapshot closest to a week before the latest, never the latest itself.
  const target = last.at.getTime() - WEEK_DAYS * DAY_MS;
  const earlier = inWindow.slice(0, -1);
  const then = earlier.reduce((best, s) => (Math.abs(s.at.getTime() - target) < Math.abs(best.at.getTime() - target) ? s : best), earlier[0]);

  const slippedAll = Object.entries(last.bands).filter(([id, b]) => b === "at_risk" && then.bands[id] !== "at_risk").map(([id]) => id).sort();
  const cameBackAll = Object.entries(then.bands).filter(([id, b]) => b === "at_risk" && last.bands[id] !== "at_risk").map(([id]) => id).sort();

  // Stuck: at risk in every snapshot of the last STUCK_DAYS, and the snapshots reach back that far.
  const stuckFrom = last.at.getTime() - STUCK_DAYS * DAY_MS;
  const span = inWindow.filter((s) => s.at.getTime() >= stuckFrom - DAY_MS / 2);
  const reachesBack = inWindow[0].at.getTime() <= stuckFrom + DAY_MS / 2;
  const stuckAll = reachesBack
    ? Object.entries(last.bands).filter(([id, b]) => b === "at_risk" && span.every((s) => s.bands[id] === "at_risk")).map(([id]) => id).sort()
    : [];

  const atRiskThen = Object.values(then.bands).filter((b) => b === "at_risk").length;
  const atRiskNow = latestCounts.at_risk;
  const days7 = Math.max(1, Math.round((last.at.getTime() - then.at.getTime()) / DAY_MS));
  const sinceText = days7 === 1 ? "since yesterday" : `over ${days7} days`;

  const parts: string[] = [];
  if (atRiskNow === atRiskThen) parts.push(`${plural(atRiskNow, "paying customer")} at risk, the same as ${days7 === 1 ? "yesterday" : `${days7} days ago`}`);
  else parts.push(`${plural(atRiskNow, "paying customer")} at risk, ${atRiskNow > atRiskThen ? "up" : "down"} from ${atRiskThen} ${sinceText}`);
  if (slippedAll.length || cameBackAll.length) parts.push(`${slippedAll.length} slipped and ${cameBackAll.length} came back`);
  if (stuckAll.length) parts.push(`${plural(stuckAll.length, "has", "have")} stayed at risk for ${STUCK_DAYS} days or more`);
  const headline = `${parts.join("; ")}.`;

  return {
    days,
    snapshots: inWindow.length,
    latest,
    week: {
      since: then.at,
      slipped: slippedAll.slice(0, HISTORY_LIST_MAX),
      slippedCount: slippedAll.length,
      cameBack: cameBackAll.slice(0, HISTORY_LIST_MAX),
      cameBackCount: cameBackAll.length,
      stuck: stuckAll.slice(0, HISTORY_LIST_MAX),
      stuckCount: stuckAll.length,
      atRiskThen,
      atRiskNow,
    },
    headline,
  };
}
