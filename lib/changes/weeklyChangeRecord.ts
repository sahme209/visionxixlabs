/**
 * The Monday change record (pure). Once a week each workspace owner gets one plain email: what went
 * through V19 in the last 7 days, what the cloud audit logs saw, how many changes nobody approved and
 * which watches went quiet, with one link back. A workspace with nothing to say gets nothing.
 *
 * It states counts only. It never says the team did well or badly, and it never invents urgency: a
 * week with no unexplained change says so plainly.
 */

export const WEEKLY_RECORD_ACTION = "change_record.weekly_sent";
export const RECORD_UNSUBSCRIBED_ACTION = "change_record.unsubscribed";
export const RECORD_RESUBSCRIBED_ACTION = "change_record.resubscribed";

export interface WeekFacts {
  organizationId: string;
  deploys: { total: number; succeeded: number; failed: number };
  governed: { total: number; refused: number; halted: number };
  observed: { total: number; unexplained: number };
  /** Unexplained changes nobody has reviewed yet, whenever they happened. */
  waitingForReview: number;
  watches: { watched: number; quiet: number };
}

/** Records go out on Mondays (UTC). */
export function isRecordDay(now: Date): boolean { return now.getUTCDay() === 1; }

/** The Monday (UTC date) of the week `now` is in: one record per workspace per key. */
export function weekKey(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

export function hasSomethingToSay(f: WeekFacts): boolean {
  return f.deploys.total + f.governed.total + f.observed.total + f.waitingForReview + f.watches.watched > 0;
}

export function composeWeeklyRecord(f: WeekFacts, links: { origin: string; unsubscribeUrl: string }): { subject: string; body: string } | null {
  if (!hasSomethingToSay(f)) return null;
  const subject = f.observed.unexplained > 0
    ? `${n(f.observed.unexplained, "production change")} nobody approved in the last 7 days`
    : f.watches.watched === 0
      ? `Your change record: ${n(f.deploys.total, "deployment")}, production not watched yet`
      : `Your change record: every production change seen traced to an approval`;
  const lines: string[] = ["Your V19 change record for the last 7 days.", ""];
  const dep = f.deploys.total
    ? `${n(f.deploys.total, "deployment")} (${f.deploys.succeeded.toLocaleString("en-US")} succeeded, ${f.deploys.failed.toLocaleString("en-US")} failed)`
    : "no deployments";
  const gov = f.governed.total
    ? `${n(f.governed.total, "governed change")} (${f.governed.refused.toLocaleString("en-US")} refused at a gate, ${f.governed.halted.toLocaleString("en-US")} halted by a health check)`
    : "no governed changes";
  lines.push(`Through V19: ${dep}, ${gov}.`);
  if (f.watches.watched > 0) {
    lines.push(`Seen in your cloud audit logs: ${n(f.observed.total, "change")}; ${f.observed.unexplained === 0 ? "every one is explained by a deployment or approved change" : `${f.observed.unexplained.toLocaleString("en-US")} ${f.observed.unexplained === 1 ? "is" : "are"} explained by no deployment or approved change`}.`);
    if (f.waitingForReview > 0) lines.push(`Waiting for someone to review: ${n(f.waitingForReview, "unexplained change")}.`);
    if (f.watches.quiet > 0) lines.push(`${f.watches.watched === 1 ? "Your watched account" : `${f.watches.quiet} of ${f.watches.watched} watched accounts`} sent nothing in the last 7 days. A silent watch looks just like a safe account.`);
    lines.push("", `Open the record: ${links.origin}/control/changes`);
  } else {
    lines.push("Production isn't watched, so changes made outside V19 (console edits, scripts, hand-run pipelines) aren't counted here.");
    lines.push("", `See the last 90 days of your cloud in five minutes, no setup: ${links.origin}/check`);
    lines.push(`Watch an account from now on: ${links.origin}/control/changes`);
  }
  lines.push("", "You get this because you own a V19 workspace with activity this week.", `Stop these weekly emails: ${links.unsubscribeUrl}`);
  return { subject, body: lines.join("\n") };
}

/** Users whose latest choice was to stop the weekly record. */
export function unsubscribedUsers(events: ReadonlyArray<{ userId: string; action: string; at: Date }>): Set<string> {
  const latest = new Map<string, { action: string; at: Date }>();
  for (const e of events) {
    const prev = latest.get(e.userId);
    if (!prev || e.at > prev.at) latest.set(e.userId, { action: e.action, at: e.at });
  }
  return new Set([...latest].filter(([, v]) => v.action === RECORD_UNSUBSCRIBED_ACTION).map(([k]) => k));
}
