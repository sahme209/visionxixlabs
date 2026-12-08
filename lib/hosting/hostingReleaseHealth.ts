/**
 * V19 Hosting release health, like Vercel's and Sentry's release comparison: for each release that served an
 * environment on its own, how many error lines an hour the app printed and what share of requests failed with a
 * 5xx while it was live, next to the release that served before it, plus the kinds of error that first appeared in
 * it. Pure; hostingReleaseHealthStore.ts reads the numbers.
 *
 * Honesty: error lines are capped at 60 a minute per environment (errors first), so a rate is "at least" and two
 * very noisy releases can look alike; 5xx counts are the whole environment's while the release was live; numbers
 * older than the logs (3 days) or the traffic (7 days) are not known, never zero.
 */

/** A release must have served this long before it is compared. */
export const HEALTH_MIN_MS = 15 * 60_000;
/** Fewer requests than this say nothing about a 5xx share. */
export const HEALTH_MIN_REQUESTS = 50;
/** At most this many releases get numbers per app (newest first). */
export const HEALTH_RELEASES = 12;

export interface HealthRollout {
  id: string;
  environmentId: string | null;
  commitSha: string;
  status: string;
  canaryState: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  canaryEndedAt: Date | null;
}

export interface ReleaseWindow { releaseId: string; environmentId: string; commitSha: string; from: Date; to: Date; current: boolean; previousId: string | null }

/** When a release started serving the environment on its own: after its gradual rollout if it had one. */
function servedFrom(r: HealthRollout): Date | null {
  if (r.canaryState === "promoted") return r.canaryEndedAt ?? r.finishedAt;
  return r.finishedAt ?? r.startedAt;
}

/**
 * Each release that went live and served its environment on its own, from when it took over until the next one
 * did (or now). Failed releases, ones replaced before they started and gradual rollouts that were rolled back
 * never served alone, so they get no window.
 */
export function releaseWindows(rollouts: HealthRollout[], now: Date): ReleaseWindow[] {
  const byEnv = new Map<string, Array<{ r: HealthRollout; from: Date }>>();
  for (const r of rollouts) {
    if (!r.environmentId || r.status !== "healthy" || r.canaryState === "running" || r.canaryState === "rolled_back") continue;
    const from = servedFrom(r);
    if (!from || from > now) continue;
    const list = byEnv.get(r.environmentId) ?? [];
    list.push({ r, from });
    byEnv.set(r.environmentId, list);
  }
  const out: ReleaseWindow[] = [];
  for (const [environmentId, list] of byEnv) {
    list.sort((a, b) => a.from.getTime() - b.from.getTime());
    list.forEach(({ r, from }, i) => {
      const next = list[i + 1];
      out.push({ releaseId: r.id, environmentId, commitSha: r.commitSha, from, to: next ? next.from : now, current: !next, previousId: i > 0 ? list[i - 1]!.r.id : null });
    });
  }
  return out.sort((a, b) => b.from.getTime() - a.from.getTime());
}

/** The part of a window still covered by data kept for `keepMs`, or null when none of it is. */
export function coveredSpan(w: { from: Date; to: Date }, now: Date, keepMs: number): { from: Date; to: Date } | null {
  const from = new Date(Math.max(w.from.getTime(), now.getTime() - keepMs));
  return from < w.to ? { from, to: w.to } : null;
}

export interface WindowNumbers {
  /** How long the release served alone. */
  liveMs: number;
  /** Error lines while live and how long that count covers (0 when the logs are gone). */
  errorLines: number;
  errorMs: number;
  /** Requests and 5xx answers while live (null when the traffic is gone). */
  requests: number | null;
  status5xx: number | null;
  newIssues: number;
}

/** Error lines an hour, or null when the release hasn't been live long enough (or its logs are gone). */
export function errorRate(n: WindowNumbers): number | null {
  return n.errorMs >= HEALTH_MIN_MS ? (n.errorLines * 3_600_000) / n.errorMs : null;
}

/** Share of requests that got a 5xx (0..1), or null with too few requests to say. */
export function serverErrorShare(n: WindowNumbers): number | null {
  return n.requests !== null && n.status5xx !== null && n.requests >= HEALTH_MIN_REQUESTS ? n.status5xx / n.requests : null;
}

export type HealthVerdict = "worse" | "better" | "similar" | "first" | "too_soon" | "not_known";

export interface ReleaseHealth {
  verdict: HealthVerdict;
  /** Short words for the deployments list, or null when there is nothing to flag. */
  pill: string | null;
  sentence: string;
  errorRate: number | null;
  previousErrorRate: number | null;
  serverErrorShare: number | null;
  previousServerErrorShare: number | null;
  liveMs: number;
  newIssues: number;
}

/** Clearly more errors: at least twice as many and at least one every ten minutes more. */
function clearlyMore(cur: number, prev: number, minGap: number): boolean { return cur >= prev * 2 && cur - prev >= minGap; }

const ERROR_GAP = 6; // lines an hour
const SHARE_GAP = 0.005; // half a percentage point

export function compareRelease(cur: WindowNumbers, prev: WindowNumbers | null, prevSha: string | null, envName: string): ReleaseHealth {
  const rate = errorRate(cur);
  const share = serverErrorShare(cur);
  const prevRate = prev ? errorRate(prev) : null;
  const prevShare = prev ? serverErrorShare(prev) : null;
  const base = { errorRate: rate, previousErrorRate: prevRate, serverErrorShare: share, previousServerErrorShare: prevShare, liveMs: cur.liveMs, newIssues: cur.newIssues };
  const kinds = cur.newIssues > 0 ? ` ${cur.newIssues === 1 ? "1 kind of error" : `${cur.newIssues.toLocaleString("en-US")} kinds of error`} first appeared in this release.` : "";
  const newPill = cur.newIssues > 0 ? `${cur.newIssues.toLocaleString("en-US")} new error${cur.newIssues === 1 ? "" : "s"}` : null;

  if (rate === null && share === null) {
    if (cur.liveMs < HEALTH_MIN_MS) return { ...base, verdict: "too_soon", pill: newPill, sentence: `Live for ${span(cur.liveMs)}; numbers appear once it has served for 15 minutes.${kinds}` };
    return { ...base, verdict: "not_known", pill: newPill, sentence: `Not known: its logs are kept 3 days and its traffic 7, and there is too little left to say.${kinds}` };
  }
  const mine = describe(rate, share);
  const before = prevSha ? `release ${prevSha.slice(0, 7)} before it` : "";
  if (!prev || (prevRate === null && prevShare === null)) {
    return { ...base, verdict: "first", pill: newPill, sentence: `${cap(mine)} over ${span(cur.liveMs)} live.${prev ? ` There is nothing to compare with: ${before ? `${before} has` : "the release before it has"} no numbers left.` : ` It is the first release V19 has numbers for in ${envName}.`}${kinds}` };
  }
  const theirs = describe(prevRate, prevShare);
  const errorsUp = rate !== null && prevRate !== null && clearlyMore(rate, prevRate, ERROR_GAP);
  const fiveUp = share !== null && prevShare !== null && clearlyMore(share, prevShare, SHARE_GAP);
  const errorsDown = rate !== null && prevRate !== null && clearlyMore(prevRate, rate, ERROR_GAP);
  const fiveDown = share !== null && prevShare !== null && clearlyMore(prevShare, share, SHARE_GAP);
  const head = `${cap(mine)} over ${span(cur.liveMs)} live, against ${theirs} for ${before}.`;
  if (errorsUp || fiveUp) {
    const what = errorsUp ? (prevRate! > 0 ? `errors up ${times(rate! / prevRate!)}` : "errors up") : (prevShare! > 0 ? `5xx up ${times(share! / prevShare!)}` : "5xx up");
    return { ...base, verdict: "worse", pill: newPill ? `${newPill} · ${what}` : what, sentence: `${head} That is clearly worse.${kinds}` };
  }
  if ((errorsDown || fiveDown) && !errorsUp && !fiveUp) return { ...base, verdict: "better", pill: newPill, sentence: `${head} That is clearly better.${kinds}` };
  return { ...base, verdict: "similar", pill: newPill, sentence: `${head} About the same.${kinds}` };
}

function describe(rate: number | null, share: number | null): string {
  const parts: string[] = [];
  if (rate !== null) parts.push(`${perHour(rate)} error line${Math.round(rate) === 1 ? "" : "s"} an hour`);
  if (share !== null) parts.push(`${percent(share)} of requests answered 5xx`);
  return parts.join(" and ") || "no numbers";
}

export function perHour(rate: number): string { return rate >= 10 ? Math.round(rate).toLocaleString("en-US") : rate >= 1 ? (Math.round(rate * 10) / 10).toString() : rate > 0 ? "under 1" : "0"; }
export function percent(share: number): string { const p = share * 100; return `${p >= 10 ? Math.round(p) : p >= 0.1 ? Math.round(p * 10) / 10 : p > 0 ? "under 0.1" : 0}%`; }
function times(r: number): string { return r >= 10 ? `${Math.round(r)}×` : `${Math.round(r * 10) / 10}×`; }
function cap(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }
export function span(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.round(h / 24);
  return `${d} days`;
}

/** A release is checked for the "looks worse" alert half an hour after it took over, while it still serves. */
export const RELEASE_CHECK_AFTER_MS = 30 * 60_000;
/** After this the release is no longer checked (the check runs every 5 minutes, so it gets several chances). */
export const RELEASE_CHECK_UNTIL_MS = 60 * 60_000;

export function releaseCheckDue(w: Pick<ReleaseWindow, "from" | "current" | "previousId">, now: Date): boolean {
  const live = now.getTime() - w.from.getTime();
  return w.current && !!w.previousId && live >= RELEASE_CHECK_AFTER_MS && live < RELEASE_CHECK_UNTIL_MS;
}

export function worseReleaseSummary(commitSha: string, health: ReleaseHealth): string {
  return `Release ${commitSha.slice(0, 7)} looks worse than the one before it. ${health.sentence} If that isn't expected, roll back from Deployments.`;
}
