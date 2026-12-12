/**
 * V19 change tickets: V19's own change requests, beside Jira and ServiceNow (those stay the default
 * for teams that already run them). Pure: no I/O, no clock reads.
 *
 * A ticket names one environment, a change window and, when known, the exact commit. It is approved
 * inside V19 by people other than the requester, an environment can require one for every deploy
 * (change-ticket rule provider "v19"), and it closes itself from what actually happened: the deploy
 * that ran under it, its outcome, and any incident raised against that deploy in the review period.
 */

import { CHANGE_TYPE_ERROR_TEXT } from "./changeTypes";

export const TICKET_STATES = ["awaiting_approval", "approved", "rejected", "cancelled", "closed"] as const;
export type TicketState = (typeof TICKET_STATES)[number];
export const RISKS = ["low", "medium", "high"] as const;
export type Risk = (typeof RISKS)[number];
export const OUTCOMES = ["successful", "successful_with_issues", "failed", "not_implemented"] as const;
export type TicketOutcome = (typeof OUTCOMES)[number];

/** Hours after a successful deploy before the ticket closes on its own (the post-implementation review). */
export const REVIEW_HOURS = 24;
export const MAX_WINDOW_HOURS = 72;
export const MAX_LEAD_DAYS = 180;
export const MAX_TITLE = 160;
export const MAX_TEXT = 4000;

const KEY = /^V19-([1-9]\d{0,8})$/;
export const ticketKey = (number: number) => `V19-${number}`;
export function parseTicketKey(key: string): number | null {
  const m = KEY.exec(key.trim().toUpperCase());
  return m ? Number(m[1]) : null;
}

export interface TicketApproval { userId: string; at: string; note?: string }

export interface TicketInput {
  title: string; summary?: string | null; environmentId: string;
  windowStart: string; windowEnd: string;
  repositoryFullName?: string | null; commitSha?: string | null;
  rollbackPlan?: string | null; testPlan?: string | null;
}
export interface ValidTicketInput {
  title: string; summary: string | null; environmentId: string; windowStart: Date; windowEnd: Date;
  repositoryFullName: string | null; commitSha: string | null; rollbackPlan: string | null; testPlan: string | null;
}
export type TicketInputError =
  | "title_required" | "title_too_long" | "text_too_long" | "environment_required" | "window_invalid"
  | "window_in_past" | "window_too_long" | "window_too_far" | "repository_invalid" | "commit_invalid";

const clean = (v: unknown, max: number): string | null | "too_long" => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  return t.length > max ? "too_long" : t;
};

/** Checks what a person typed. `now` lets a window start up to 15 minutes ago (forms take time). */
export function validateTicketInput(raw: Record<string, unknown> | null, now: Date): { ok: true; value: ValidTicketInput } | { ok: false; error: TicketInputError } {
  if (!raw) return { ok: false, error: "title_required" };
  const title = clean(raw.title, MAX_TITLE);
  if (title === null) return { ok: false, error: "title_required" };
  if (title === "too_long") return { ok: false, error: "title_too_long" };
  const texts = ["summary", "rollbackPlan", "testPlan"].map((k) => clean(raw[k], MAX_TEXT));
  if (texts.includes("too_long")) return { ok: false, error: "text_too_long" };
  const [summary, rollbackPlan, testPlan] = texts as Array<string | null>;
  if (typeof raw.environmentId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(raw.environmentId)) return { ok: false, error: "environment_required" };
  const s = Date.parse(String(raw.windowStart)), e = Date.parse(String(raw.windowEnd));
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return { ok: false, error: "window_invalid" };
  if (e <= now.getTime() || s < now.getTime() - 15 * 60_000) return { ok: false, error: "window_in_past" };
  if (e - s > MAX_WINDOW_HOURS * 3_600_000) return { ok: false, error: "window_too_long" };
  if (s > now.getTime() + MAX_LEAD_DAYS * 86_400_000) return { ok: false, error: "window_too_far" };
  const repo = clean(raw.repositoryFullName, 140);
  if (repo === "too_long" || (repo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))) return { ok: false, error: "repository_invalid" };
  const sha = clean(raw.commitSha, 40);
  if (sha === "too_long" || (sha && !/^[0-9a-f]{7,40}$/i.test(sha))) return { ok: false, error: "commit_invalid" };
  return { ok: true, value: {
    title, summary, environmentId: raw.environmentId, windowStart: new Date(s), windowEnd: new Date(e),
    repositoryFullName: repo, commitSha: sha ? sha.toLowerCase() : null, rollbackPlan, testPlan,
  } };
}

/** What V19 knows about the environment and the window when the ticket is raised. */
export interface RiskFacts {
  production: boolean;
  /** The window touches a freeze on this environment (reason of the first one). */
  freeze: string | null;
  /** Part of the window falls outside the environment's change windows. */
  outsideWindows: boolean;
  /** Other open tickets for this environment whose windows overlap this one. */
  overlapping: number;
  /** Deploys to this environment that finished in the last 30 days, and how many failed. */
  recentDeploys: number; recentFailures: number;
  hasRollbackPlan: boolean; hasCommit: boolean;
}
export interface RiskResult { risk: Risk; reasons: string[]; requiredApprovals: number }

/**
 * Explainable risk: each reason is a sentence a reviewer can check. High risk needs two approvers,
 * anything else one (an environment's approver group still decides who may approve).
 */
export function assessRisk(f: RiskFacts): RiskResult {
  let score = 0;
  const reasons: string[] = [];
  if (f.production) { score += 2; reasons.push("Goes to a production environment."); }
  if (f.freeze) { score += 3; reasons.push(`The window overlaps a freeze: ${f.freeze}. Deploys are refused while it lasts.`); }
  if (f.outsideWindows) { score += 2; reasons.push("Part of the window is outside this environment's change windows, so deploys are refused then."); }
  if (f.overlapping > 0) { score += 1; reasons.push(`${f.overlapping} other change${f.overlapping === 1 ? "" : "s"} booked for this environment at the same time.`); }
  if (f.recentDeploys >= 3 && f.recentFailures / f.recentDeploys >= 0.2) { score += 1; reasons.push(`${f.recentFailures} of the last ${f.recentDeploys} deploys here in 30 days failed.`); }
  if (!f.hasRollbackPlan) { score += 1; reasons.push("No rollback plan written."); }
  if (!f.hasCommit) reasons.push("No commit named yet, so any commit may be deployed under it.");
  const risk: Risk = score >= 5 ? "high" : score >= 2 ? "medium" : "low";
  return { risk, reasons, requiredApprovals: risk === "high" ? 2 : 1 };
}

export interface TicketView {
  id: string; number: number; state: string; requestedBy: string; requiredApprovals: number;
  approvals: TicketApproval[]; windowStart: Date; windowEnd: Date;
}

export function parseApprovals(json: unknown): TicketApproval[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((a) => {
    const x = a as Record<string, unknown> | null;
    return x && typeof x.userId === "string" && typeof x.at === "string" ? [{ userId: x.userId, at: x.at, ...(typeof x.note === "string" ? { note: x.note } : {}) }] : [];
  });
}

export type DecideError = "ticket_not_awaiting_approval" | "own_ticket" | "already_approved_by_you" | "not_an_approver" | "window_ended" | "note_too_long" | "reason_required";
export type Decision = { kind: "approve" | "reject"; note?: string | null };

/**
 * Approve or reject. The requester never decides their own ticket; when the environment has an
 * approver group only its members decide (null = owners and admins). Each approver counts once.
 */
export function decideTicket(t: TicketView, d: Decision, who: { userId: string; canApprove: boolean }, now: Date):
  { ok: true; state: TicketState; approvals: TicketApproval[] } | { ok: false; error: DecideError } {
  if (t.state !== "awaiting_approval") return { ok: false, error: "ticket_not_awaiting_approval" };
  if (t.windowEnd.getTime() <= now.getTime()) return { ok: false, error: "window_ended" };
  if (t.requestedBy === who.userId) return { ok: false, error: "own_ticket" };
  if (!who.canApprove) return { ok: false, error: "not_an_approver" };
  const note = typeof d.note === "string" ? d.note.trim() : "";
  if (note.length > 1000) return { ok: false, error: "note_too_long" };
  if (d.kind === "reject") {
    if (!note) return { ok: false, error: "reason_required" };
    return { ok: true, state: "rejected", approvals: t.approvals };
  }
  if (t.approvals.some((a) => a.userId === who.userId)) return { ok: false, error: "already_approved_by_you" };
  const approvals = [...t.approvals, { userId: who.userId, at: now.toISOString(), ...(note ? { note } : {}) }];
  return { ok: true, state: approvals.length >= t.requiredApprovals ? "approved" : "awaiting_approval", approvals };
}

/** The requester (or an admin) may withdraw a ticket until it is closed. */
export function canCancel(t: { state: string; requestedBy: string }, who: { userId: string; isAdmin: boolean }): boolean {
  return (t.state === "awaiting_approval" || t.state === "approved") && (t.requestedBy === who.userId || who.isAdmin);
}

/**
 * Moving a ticket's window. The requester, an owner or an admin can move it until a deploy is made
 * under it. Approvals were given for a window: they are kept only when the new window lies inside
 * the one that was approved (a shorter change is the same change). Any other move sends the ticket
 * back for approval, so nobody's approval covers hours they never saw.
 */
export type RescheduleError = "cannot_reschedule" | "deploy_started" | "window_unchanged";
export function rescheduleRefusal(t: { state: string; requestedBy: string; windowStart: Date; windowEnd: Date }, phase: Progress["phase"], next: { windowStart: Date; windowEnd: Date }, who: { userId: string; isAdmin: boolean }): RescheduleError | null {
  if (!canCancel(t, who)) return "cannot_reschedule";
  if (phase === "deploying" || phase === "in_review") return "deploy_started";
  if (phase !== "awaiting_approval" && phase !== "scheduled" && phase !== "window_open") return "cannot_reschedule";
  if (next.windowStart.getTime() === t.windowStart.getTime() && next.windowEnd.getTime() === t.windowEnd.getTime()) return "window_unchanged";
  return null;
}
export function rescheduleOutcome(t: { windowStart: Date; windowEnd: Date; approvals: readonly TicketApproval[] }, next: { windowStart: Date; windowEnd: Date; requiredApprovals: number }):
  { state: "awaiting_approval" | "approved"; approvals: TicketApproval[]; approvalsCleared: number } {
  const inside = next.windowStart.getTime() >= t.windowStart.getTime() && next.windowEnd.getTime() <= t.windowEnd.getTime();
  const approvals = inside ? [...t.approvals] : [];
  return { state: approvals.length >= next.requiredApprovals ? "approved" : "awaiting_approval", approvals, approvalsCleared: t.approvals.length - approvals.length };
}

/** A deploy made under the ticket, and incidents raised against it. */
export interface TicketDeployFact {
  id: string; status: string; conclusion: string | null; createdAt: Date; finishedAt: Date | null;
  incidents: Array<{ id: string; severity: string; reportedAt: Date }>;
}
export interface Closure {
  outcome: TicketOutcome; closedAt: Date;
  deploymentId: string | null; incidentIds: string[]; summary: string;
}
/** What the ticket is doing now, derived from its stored state and the deploys made under it. */
export type Progress =
  | { phase: "awaiting_approval" | "rejected" | "cancelled" }
  | { phase: "scheduled" }
  | { phase: "window_open" }
  | { phase: "deploying"; deploymentId: string }
  | { phase: "in_review"; deploymentId: string; reviewEndsAt: Date }
  | { phase: "closed"; closure: Closure };

const isDone = (d: TicketDeployFact) => d.status === "completed";

/**
 * Derive progress and, once due, the closure. A successful deploy closes the ticket REVIEW_HOURS
 * later as successful, or successful with issues when an incident was raised against it; a failed
 * deploy closes it at once as failed; a window that ends with no deploy closes it as not implemented.
 * The latest deploy decides (a failed deploy followed by a good one ends successful).
 */
export function ticketProgress(t: { state: string; windowStart: Date; windowEnd: Date }, deploys: readonly TicketDeployFact[], now: Date, stored?: Closure | null): Progress {
  if (stored) return { phase: "closed", closure: stored };
  if (t.state === "awaiting_approval") {
    if (now.getTime() >= t.windowEnd.getTime()) return { phase: "closed", closure: { outcome: "not_implemented", closedAt: t.windowEnd, deploymentId: null, incidentIds: [], summary: "The window ended before the ticket was approved." } };
    return { phase: "awaiting_approval" };
  }
  if (t.state === "rejected" || t.state === "cancelled") return { phase: t.state };
  const ordered = [...deploys].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const latest = ordered[0];
  if (latest && !isDone(latest)) return { phase: "deploying", deploymentId: latest.id };
  if (latest) {
    const finished = latest.finishedAt ?? latest.createdAt;
    if (latest.conclusion !== "success") {
      return { phase: "closed", closure: { outcome: "failed", closedAt: finished, deploymentId: latest.id, incidentIds: latest.incidents.map((i) => i.id), summary: `The deploy finished ${latest.conclusion ? latest.conclusion.replaceAll("_", " ") : "without a result"}.` } };
    }
    const reviewEndsAt = new Date(finished.getTime() + REVIEW_HOURS * 3_600_000);
    const incidents = latest.incidents.filter((i) => i.reportedAt.getTime() >= latest.createdAt.getTime() && i.reportedAt.getTime() < reviewEndsAt.getTime());
    if (now.getTime() < reviewEndsAt.getTime()) return { phase: "in_review", deploymentId: latest.id, reviewEndsAt };
    return { phase: "closed", closure: incidents.length
      ? { outcome: "successful_with_issues", closedAt: reviewEndsAt, deploymentId: latest.id, incidentIds: incidents.map((i) => i.id), summary: `Deployed, then ${incidents.length} incident${incidents.length === 1 ? " was" : "s were"} raised against it within ${REVIEW_HOURS} hours.` }
      : { outcome: "successful", closedAt: reviewEndsAt, deploymentId: latest.id, incidentIds: [], summary: `Deployed, and no incident was raised against it within ${REVIEW_HOURS} hours.` } };
  }
  if (now.getTime() >= t.windowEnd.getTime()) return { phase: "closed", closure: { outcome: "not_implemented", closedAt: t.windowEnd, deploymentId: null, incidentIds: [], summary: "The window ended with no deploy made under the ticket." } };
  return { phase: now.getTime() >= t.windowStart.getTime() ? "window_open" : "scheduled" };
}

export function parseClosure(json: unknown): Closure | null {
  const x = json as Record<string, unknown> | null;
  if (!x || typeof x !== "object" || !(OUTCOMES as readonly string[]).includes(x.outcome as string)) return null;
  const at = Date.parse(String(x.closedAt));
  if (!Number.isFinite(at)) return null;
  return {
    outcome: x.outcome as TicketOutcome, closedAt: new Date(at), deploymentId: typeof x.deploymentId === "string" ? x.deploymentId : null,
    incidentIds: Array.isArray(x.incidentIds) ? x.incidentIds.filter((v): v is string => typeof v === "string") : [],
    summary: typeof x.summary === "string" ? x.summary : "",
  };
}

export const closureJson = (c: Closure) => ({ outcome: c.outcome, closedAt: c.closedAt.toISOString(), deploymentId: c.deploymentId, incidentIds: c.incidentIds, summary: c.summary });

/**
 * The view the change-ticket gate checks. Only an approved ticket whose window is still open reads as
 * approved; closed, rejected or cancelled tickets never do.
 */
export function gateRecord(t: { number: number; state: string; environmentSlug: string; commitSha: string | null; windowStart: Date; windowEnd: Date; createdAt: Date; updatedAt: Date }) {
  return {
    provider: "v19", ticketKey: ticketKey(t.number), state: t.state === "approved" ? "approved" : t.state === "awaiting_approval" ? "pending" : t.state,
    environmentSlug: t.environmentSlug, commitSha: t.commitSha, windowStart: t.windowStart, windowEnd: t.windowEnd, createdAt: t.createdAt, sourceUpdatedAt: t.updatedAt,
  };
}

export const TICKET_ERROR_TEXT: Record<string, string> = {
  ...CHANGE_TYPE_ERROR_TEXT,
  title_required: "Give the change a title.",
  title_too_long: `Keep the title under ${MAX_TITLE} characters.`,
  text_too_long: `Keep each text field under ${MAX_TEXT} characters.`,
  environment_required: "Choose the environment the change goes to.",
  environment_not_found: "That environment isn't in this workspace any more. Refresh and choose again.",
  window_invalid: "Set a window start and a later end.",
  window_in_past: "The window has to end in the future.",
  window_too_long: `A change window can be at most ${MAX_WINDOW_HOURS} hours. Split a longer change into several tickets.`,
  window_too_far: `Book changes at most ${MAX_LEAD_DAYS} days ahead.`,
  repository_invalid: "Write the repository as owner/name.",
  commit_invalid: "A commit is 7 to 40 hexadecimal characters.",
  ticket_not_found: "That change ticket no longer exists.",
  ticket_not_awaiting_approval: "This ticket isn't waiting for approval any more.",
  own_ticket: "You raised this ticket, so someone else has to approve or reject it.",
  already_approved_by_you: "You already approved this ticket. It needs another approver.",
  not_an_approver: "Only this environment's approvers can decide this ticket.",
  window_ended: "The ticket's window has ended. Raise a new ticket with a new window.",
  note_too_long: "Keep the note under 1,000 characters.",
  reason_required: "Say why you're rejecting it, so the requester knows what to change.",
  cannot_cancel: "Only the person who raised it, or an owner or admin, can withdraw it before it closes.",
  cannot_reschedule: "Only the person who raised it, or an owner or admin, can move it, and only before it closes.",
  deploy_started: "A deploy has already been made under this ticket, so its window can't move. Raise a new ticket for the next change.",
  window_unchanged: "That is the window it already has.",
  ticket_changed: "Someone changed this ticket at the same time. Refresh and try again.",
  change_tickets_unavailable: "Change tickets couldn't be read. Try again shortly.",
  migration_pending: "Change tickets are being set up for this workspace. Try again after the next update.",
};
