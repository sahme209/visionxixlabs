import type { CustomerView } from "../App";
import type { NeedsYouCounts } from "./needsYouCounts";
import type { NavigationIntent } from "./navigationIntent";

/** A "needs you" count shown beside a navigation item. Hidden when unknown or zero. */
export interface NeedsYouBadge { key: string; count: number; label: string; tone: "amber" | "red"; intent: NavigationIntent }

export function needsYouBadges(view: CustomerView, counts?: NeedsYouCounts): NeedsYouBadge[] {
  if (!counts) return [];
  const badges: NeedsYouBadge[] = [];
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  // Most urgent first: the tab count and the top-bar bell take the first badge's colour.
  if (view === "deployment-requests" && counts.watch) badges.push({ key: "watch", count: counts.watch, tone: "red",
    label: plural(counts.watch, "live release V19 Watch says is unhealthy", "live releases V19 Watch says are unhealthy"), intent: { view, filter: "runs" } });
  if (view === "deployment-requests" && counts.failedRuns) badges.push({ key: "failed", count: counts.failedRuns, tone: "red",
    label: plural(counts.failedRuns, "failed deploy in the last day", "failed deploys in the last day"), intent: { view, filter: "failed_runs" } });
  if (view === "deployment-requests" && counts.guard) badges.push({ key: "guard", count: counts.guard, tone: "amber",
    label: plural(counts.guard, "production environment the production guard holds until something is set up", "production environments the production guard holds until something is set up"), intent: { view, filter: "deploy" } });
  if (view === "deployment-requests" && counts.approvals) badges.push({ key: "approvals", count: counts.approvals, tone: "amber",
    label: plural(counts.approvals, "approval waiting on you", "approvals waiting on you"), intent: { view, filter: "approvals_waiting" } });
  // Decisions other V19 services wait on, each where it is decided.
  const decisions = (queue: string) => counts.items.filter(item => item.kind === "decision" && item.queue === queue).length;
  const tickets = decisions("change_ticket"), batch = decisions("batch"), access = decisions("access"), pauses = decisions("release_pause");
  if (view === "deployment-requests" && pauses) badges.push({ key: "release_pauses", count: pauses, tone: "amber",
    label: plural(pauses, "release paused until you continue or stop it", "releases paused until you continue or stop them"), intent: { view, filter: "approvals_waiting" } });
  if (view === "deployment-requests" && tickets) badges.push({ key: "change_tickets", count: tickets, tone: "amber",
    label: plural(tickets, "change ticket waiting for your approval", "change tickets waiting for your approval"), intent: { view, filter: "change_requests" } });
  if (view === "airflow-automation" && batch) badges.push({ key: "batch", count: batch, tone: "amber",
    label: plural(batch, "batch flow change waiting for your approval", "batch flow changes waiting for your approval"), intent: { view, filter: "v19_batch" } });
  if (view === "settings" && access) badges.push({ key: "access", count: access, tone: "amber",
    label: plural(access, "privileged access request waiting on you", "privileged access requests waiting on you"), intent: { view, filter: "access" } });
  if (view === "settings" && counts.health) badges.push({ key: "health", count: counts.health, tone: "amber",
    label: plural(counts.health, "workspace health area that needs you now", "workspace health areas that need you now"), intent: { view, filter: "audit" } });
  if (view === "tickets" && counts.pages) badges.push({ key: "pages", count: counts.pages, tone: "red",
    label: plural(counts.pages, "on-call page waiting on you", "on-call pages waiting on you"), intent: { view, filter: "on_call" } });
  if (view === "tickets" && counts.coverage) badges.push({ key: "coverage", count: counts.coverage, tone: "amber",
    label: "on-call gap ahead: a critical or high page would reach nobody", intent: { view, filter: "on_call" } });
  if (view === "tickets" && counts.tickets) badges.push({ key: "tickets", count: counts.tickets, tone: "amber",
    label: plural(counts.tickets, "open ticket assigned to you", "open tickets assigned to you"), intent: { view, filter: "assigned_to_me" } });
  if (view === "changes" && counts.changes) badges.push({ key: "changes", count: counts.changes, tone: "red",
    label: plural(counts.changes, "unexplained production change to review", "unexplained production changes to review"), intent: { view, filter: "review" } });
  return badges;
}

