/**
 * The founder's weekly autopilot report (pure). Once a week the ops watchdog emails the founder
 * what support and operations did without them: answers, hand-offs, customer ratings, reply
 * times, docs to write, unusual activity and repairs, each compared with the week before.
 *
 * Numbers only describe what happened. Nothing here promises response times or uptime.
 */
import type { KnowledgeGap } from "@/lib/supportAgent/feedback";

export const WEEKLY_REPORT_ACTION = "ops_weekly_report";
/** Monday, from 14:00 UTC (the same hour as the other weekly emails). */
export const WEEKLY_REPORT_DAY = 1;
export const WEEKLY_REPORT_HOUR_UTC = 14;
const DAY = 86_400_000;

export interface WeekNumbers {
  conversations: number; resolved: number; passedToYou: number;
  selfResolvedPercent: number | null;
  ratedSolved: number; ratedNotSolved: number; solvedRatingPercent: number | null;
  firstReplyMedianSeconds: number | null; firstReplyP90Seconds: number | null;
  signups: number;
}

export interface WeeklyReportInput {
  weekEnding: Date;
  thisWeek: WeekNumbers;
  lastWeek: WeekNumbers;
  /** Conversations passed to the founder and not yet marked answered (any age). */
  waitingOnYou: number;
  topTopics: Array<{ label: string; conversations: number }>;
  knowledgeGaps: KnowledgeGap[];
  notSolvedNotes: string[];
  ops: {
    repairs: number; failedRepairs: number;
    unusualActivity: string[];
    incidentFollowUps: number;
    customerNotices: number;
  };
  /** From the daily health snapshots; null before the first one. */
  customers?: { payingAtRisk: number; newlyAtRisk: number } | null;
}

/**
 * Due on the report day from the report hour when none went out in the last 6 days; also due
 * on any later day once 8 days have passed (the Monday run was missed).
 */
export function weeklyReportDue(lastSentAt: Date | null, now: Date): boolean {
  const since = lastSentAt ? now.getTime() - lastSentAt.getTime() : Infinity;
  if (since < 6 * DAY) return false;
  if (since >= 8 * DAY && lastSentAt) return true;
  return now.getUTCDay() === WEEKLY_REPORT_DAY && now.getUTCHours() >= WEEKLY_REPORT_HOUR_UTC;
}

const pct = (v: number | null) => (v === null ? "no data" : `${v}%`);

/** "12 (up 4 from 8)", "12 (same as last week)", "12" when last week had none to compare. */
export function compare(now: number, before: number): string {
  if (now === before) return `${now} (same as last week)`;
  if (before === 0) return `${now} (none last week)`;
  return `${now} (${now > before ? "up" : "down"} ${Math.abs(now - before)} from ${before})`;
}

function comparePercent(now: number | null, before: number | null): string {
  if (now === null) return "no data";
  if (before === null) return `${now}%`;
  if (now === before) return `${now}% (same as last week)`;
  return `${now}% (${now > before ? "up" : "down"} from ${before}%)`;
}

function duration(seconds: number | null): string {
  if (seconds === null) return "no data";
  if (seconds < 90) return `${seconds} sec`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} min`;
  const h = seconds / 3600;
  return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
}

/** The one line the founder should read first. */
export function headline(input: WeeklyReportInput): string {
  const t = input.thisWeek;
  if (input.ops.failedRepairs > 0) return `${input.ops.failedRepairs} automatic repair(s) failed this week. Check the founder console.`;
  if (input.waitingOnYou > 0) return `${input.waitingOnYou} conversation(s) are waiting on you.`;
  if (t.ratedNotSolved > t.ratedSolved && t.ratedNotSolved > 0) return "More customers said answers didn't help than said they did. Read their notes below.";
  if (t.conversations === 0) return "No support conversations this week. Nothing needed you.";
  return `V19 Support handled ${t.conversations} conversation(s); ${t.passedToYou === 0 ? "none needed you" : `${t.passedToYou} came to you`}.`;
}

export function composeWeeklyReport(input: WeeklyReportInput): { subject: string; text: string } {
  const { thisWeek: t, lastWeek: l, ops } = input;
  const date = input.weekEnding.toISOString().slice(0, 10);
  const lines: string[] = [
    headline(input),
    "",
    "SUPPORT (last 7 days)",
    `Conversations: ${compare(t.conversations, l.conversations)}`,
    `Answered by V19 Support: ${compare(t.resolved, l.resolved)}`,
    `Passed to you: ${compare(t.passedToYou, l.passedToYou)}`,
    `Closed without you: ${comparePercent(t.selfResolvedPercent, l.selfResolvedPercent)}`,
    `Customers who said it solved it: ${comparePercent(t.solvedRatingPercent, l.solvedRatingPercent)} (${t.ratedSolved} yes, ${t.ratedNotSolved} no)`,
    `Time to first reply: median ${duration(t.firstReplyMedianSeconds)}, slowest 10% ${duration(t.firstReplyP90Seconds)}`,
    `Waiting on you now: ${input.waitingOnYou}`,
  ];
  if (input.topTopics.length) {
    lines.push("", "WHAT CUSTOMERS ASKED ABOUT");
    for (const x of input.topTopics.slice(0, 5)) lines.push(`- ${x.label}: ${x.conversations}`);
  }
  if (input.notSolvedNotes.length) {
    lines.push("", "WHAT CUSTOMERS SAID DIDN'T HELP");
    for (const n of input.notSolvedNotes.slice(0, 5)) lines.push(`- "${n.replace(/\s+/g, " ").trim().slice(0, 200)}"`);
  }
  if (input.knowledgeGaps.length) {
    lines.push("", "DOCS TO WRITE NEXT");
    for (const g of input.knowledgeGaps.slice(0, 5)) lines.push(`- ${g.topic} (${g.questions} question${g.questions === 1 ? "" : "s"}), e.g. "${(g.examples[0] ?? "").slice(0, 120)}"`);
  }
  lines.push(
    "",
    "OPERATIONS",
    `New sign-ups: ${compare(t.signups, l.signups)}`,
    ...(input.customers ? [`Paying customers at risk: ${input.customers.payingAtRisk} (${input.customers.newlyAtRisk} slipped this week)`] : []),
    `Problems the watchdog fixed on its own: ${ops.repairs}`,
    `Repair failures reported to you: ${ops.failedRepairs}`,
    `"It's fixed" emails sent after outages: ${ops.incidentFollowUps}`,
    `Billing and onboarding emails sent: ${ops.customerNotices}`,
  );
  if (ops.unusualActivity.length) {
    lines.push("", "UNUSUAL ACTIVITY");
    for (const u of ops.unusualActivity.slice(0, 5)) lines.push(`- ${u}`);
  }
  lines.push("", "Nothing in this email needs a reply. Details: https://visionxixlabs.com/founder/support");
  return { subject: `[V19 weekly] ${headline(input).replace(/\.$/, "")} (week ending ${date})`, text: lines.join("\n") };
}
