/**
 * Privileged access health (pure): is the workspace's control over high access actually working.
 * Break-glass use nobody reviewed, requests left unanswered, access reviews past their due date or
 * not done in a year, a recurring review schedule that failed or stalled, and many standing owners
 * and admins while time-limited access is off. Facts are read by privilegedAccessHealthFacts.ts;
 * drawn by components/cockpit/PrivilegedAccessHealth.tsx at the top of cockpit Privileged access
 * (owners and admins). Read-only: it never reviews, decides or opens anything.
 */

/** Break-glass ended this long ago without a review makes the line red. */
export const BREAK_GLASS_BAD_HOURS = 24;
/** A request waiting this long is called out (it lapses at 24 hours). */
export const REQUEST_WAIT_HOURS = 4;
/** No completed review in this many days (and no schedule) is called out. */
export const REVIEW_YEAR_DAYS = 365;
/** A schedule whose next run is this late is called stalled. */
export const SCHEDULE_STALL_HOURS = 3;
/** More standing owners and admins than this, with time-limited access off, is called out. */
export const STANDING_LIMIT = 3;
/** Workspaces with fewer members than this aren't asked to run reviews. */
export const REVIEW_MIN_MEMBERS = 3;

export interface PahFacts {
  /** Break-glass grants that started and have no review: when each started and ended (null while running). */
  breakGlassUnreviewed: { startedAt: Date; endedAt: Date | null }[];
  /** Requests still pending (not lapsed): when each was asked. */
  pendingRequests: Date[];
  /** Open access reviews: due date and how many people are still undecided. */
  openReviews: { name: string; dueAt: Date | null; undecided: number }[];
  lastCompletedReviewAt: Date | null;
  schedule: { enabled: boolean; cadence: string; nextRunAt: Date | null; lastStatus: string | null } | null;
  policyEnabled: boolean;
  /** People holding owner or admin all the time, and all members. */
  standing: number;
  members: number;
}

export type PahKind = "break_glass_unreviewed" | "review_overdue" | "schedule_failed" | "requests_waiting" | "no_recent_review" | "standing_admins";
export interface PahNeed { kind: PahKind; tone: "bad" | "wait"; title: string; detail: string; href: string; action: string }
export interface PrivilegedAccessScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: PahNeed[] }

export const DECIDE_HREF = "/control/access?tab=decide";
export const REVIEWS_HREF = "/control/access?tab=reviews";
export const POLICY_HREF = "/control/access?tab=policy";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
const day = (d: Date) => d.toISOString().slice(0, 10);
const age = (ms: number) => { const h = Math.max(1, Math.floor(ms / HOUR)); return h < 48 ? plural(h, "hour") : plural(Math.floor(h / 24), "day"); };

export function privilegedAccessHealth(f: PahFacts, now: Date): PrivilegedAccessScene {
  const needs: PahNeed[] = [];
  const t = now.getTime();

  if (f.breakGlassUnreviewed.length) {
    const oldestEnd = f.breakGlassUnreviewed.filter((g) => g.endedAt).map((g) => g.endedAt!.getTime()).sort((a, b) => a - b)[0];
    const late = oldestEnd !== undefined && t - oldestEnd >= BREAK_GLASS_BAD_HOURS * HOUR;
    const n = f.breakGlassUnreviewed.length;
    needs.push({ kind: "break_glass_unreviewed", tone: late ? "bad" : "wait", title: `${plural(n, "break-glass use")} not reviewed yet`, detail: `Break-glass starts without an approval, so someone other than the person who used it checks the audit log afterwards and marks it reviewed.${late ? ` The oldest ended ${age(t - oldestEnd!)} ago.` : ""}`, href: DECIDE_HREF, action: "Review it" });
  }

  for (const r of f.openReviews) {
    if (r.dueAt && r.dueAt.getTime() < t) {
      needs.push({ kind: "review_overdue", tone: "bad", title: `"${r.name}" is ${age(t - r.dueAt.getTime())} past its due date`, detail: `${r.undecided ? `${people(r.undecided)} still ${r.undecided === 1 ? "has" : "have"} no decision.` : "Every person has a decision; it only needs completing."} Nothing is removed and no certification report exists until someone completes it.`, href: REVIEWS_HREF, action: "Finish the review" });
    }
  }

  const s = f.schedule;
  if (s?.enabled) {
    if (s.lastStatus === "failed") {
      needs.push({ kind: "schedule_failed", tone: "bad", title: "The recurring access review didn't open", detail: `V19 tried to open this ${s.cadence} review and failed; it retries every hour for a day, then waits for the next period. Start one by hand if the period matters for your audit.`, href: REVIEWS_HREF, action: "Start a review" });
    } else if (s.nextRunAt && t - s.nextRunAt.getTime() > SCHEDULE_STALL_HOURS * HOUR) {
      needs.push({ kind: "schedule_failed", tone: "bad", title: "The recurring access review is late to open", detail: `It was due to open on ${day(s.nextRunAt)} and hasn't yet. Start one by hand if the period matters for your audit.`, href: REVIEWS_HREF, action: "Start a review" });
    }
  }

  const waiting = f.pendingRequests.filter((d) => t - d.getTime() >= REQUEST_WAIT_HOURS * HOUR);
  if (waiting.length) {
    const oldest = Math.min(...waiting.map((d) => d.getTime()));
    needs.push({ kind: "requests_waiting", tone: "wait", title: `${plural(waiting.length, "access request")} waiting for a decision`, detail: `The oldest was asked ${age(t - oldest)} ago. Requests nobody decides lapse after 24 hours and the person has to ask again.`, href: DECIDE_HREF, action: "Decide" });
  }

  const reviewedRecently = f.lastCompletedReviewAt && t - f.lastCompletedReviewAt.getTime() < REVIEW_YEAR_DAYS * DAY;
  if (!reviewedRecently && !s?.enabled && !f.openReviews.length && f.members >= REVIEW_MIN_MEMBERS) {
    needs.push({ kind: "no_recent_review", tone: "wait", title: f.lastCompletedReviewAt ? `No access review completed since ${day(f.lastCompletedReviewAt)}` : "No access review has been completed", detail: "Auditors usually ask for a review of who has access at least once a year. A recurring schedule opens one on its own each period.", href: REVIEWS_HREF, action: "Schedule reviews" });
  }

  if (!f.policyEnabled && f.standing > STANDING_LIMIT && f.standing < f.members) {
    needs.push({ kind: "standing_admins", tone: "wait", title: `${people(f.standing)} hold Owner or Admin all the time`, detail: "Time-limited access is off, so nobody can ask for a higher role for an hour and then drop back. Turn it on and most of them can keep a lower role day to day.", href: POLICY_HREF, action: "Turn it on" });
  }

  const order: Record<PahKind, number> = { break_glass_unreviewed: 0, review_overdue: 1, schedule_failed: 2, requests_waiting: 3, no_recent_review: 4, standing_admins: 5 };
  needs.sort((a, b) => (a.tone === b.tone ? order[a.kind] - order[b.kind] : a.tone === "bad" ? -1 : 1));
  const tone: PrivilegedAccessScene["tone"] = needs.some((n) => n.tone === "bad") ? "bad" : needs.length ? "wait" : "ok";
  const headline = needs.length ? `${plural(needs.length, "access control problem")} to look at` : "Privileged access is under control";
  const sub = [
    f.policyEnabled ? "Time-limited access is on." : "Time-limited access is off.",
    f.lastCompletedReviewAt ? `Last access review completed ${day(f.lastCompletedReviewAt)}.` : "No access review completed yet.",
    s?.enabled ? `Reviews open ${s.cadence}.` : "",
  ].filter(Boolean).join(" ");
  return { tone, headline, sub, needs };
}
