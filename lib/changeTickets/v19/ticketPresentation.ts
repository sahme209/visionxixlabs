/**
 * Words and shapes shared by the cockpit and desktop change-ticket screens. Browser-safe.
 */
import type { TicketMetrics } from "./changeMetrics";
import { TICKET_ERROR_TEXT } from "./ticketKernel";

export { TICKET_ERROR_TEXT };

export interface TicketRow {
  id: string; key: string; title: string; summary: string | null; state: string; risk: string; riskReasons: string[];
  environmentId: string; environmentName: string; environmentSlug: string; windowStart: string; windowEnd: string;
  repositoryFullName: string | null; commitSha: string | null; rollbackPlan: string | null; testPlan: string | null; requiredApprovals: number;
  requestedBy: { id: string; name: string }; approvals: Array<{ userId: string; name: string; at: string; note?: string }>;
  decidedBy: string | null; decisionNote: string | null; createdAt: string;
  progress: { phase: string; deploymentId?: string; reviewEndsAt?: string; closure?: { outcome: string; closedAt: string; deploymentId: string | null; incidentIds: string[]; summary: string } };
  canDecide: boolean; canCancel: boolean;
  /** Round 3. Optional so an older server's answer still reads as a normal change. */
  changeType?: string; emergencyReason?: string | null; standardChange?: { id: string; name: string } | null;
  review?: { userId: string; name: string; at: string; note: string } | null; reviewDueAt?: string | null; canReview?: boolean;
  /** Last phase. The requester, an owner or an admin can move the window until a deploy is made under it. */
  canReschedule?: boolean;
}
export interface StandardChangeRow {
  id: string; name: string; description: string | null; environmentId: string; environmentName: string; repositoryFullName: string | null;
  maxMinutes: number; rollbackPlan: string | null; state: string; proposedBy: string; approvedBy: string | null; canApprove: boolean; canRetire: boolean;
}
export interface TicketEnvironment { id: string; name: string; slug: string; production: boolean; requiresV19Ticket: boolean }
export interface TicketList { now: string; me: string; environments: TicketEnvironment[]; tickets: TicketRow[]; needsYou: number; isAdmin?: boolean; standardChanges?: StandardChangeRow[]; metrics?: TicketMetrics }

export interface SlotData { environment: { id: string; name: string }; slots: Array<{ start: string; end: string; failureNote: string | null }>; quietest: { start: string; end: string; failureNote: string | null } | null; ruleUnreadable: boolean; historyDeploys: number }

/** Where a ticket is, in one short phrase, and the dot colour that keys it. */
export function phaseLabel(t: Pick<TicketRow, "progress" | "approvals" | "requiredApprovals">): { text: string; tone: "neutral" | "blue" | "green" | "red" | "amber" } {
  const p = t.progress;
  switch (p.phase) {
    case "awaiting_approval": return { text: `Waiting for approval (${t.approvals.length} of ${t.requiredApprovals})`, tone: "amber" };
    case "scheduled": return { text: "Approved, window not open yet", tone: "blue" };
    case "window_open": return { text: "Approved, window open now", tone: "green" };
    case "deploying": return { text: "Deploying", tone: "blue" };
    case "in_review": return { text: `Deployed, in review until ${shortTime(p.reviewEndsAt ?? "")}`, tone: "blue" };
    case "rejected": return { text: "Rejected", tone: "red" };
    case "cancelled": return { text: "Withdrawn", tone: "neutral" };
    case "closed": return { text: `Closed: ${OUTCOME_LABEL[p.closure?.outcome ?? ""] ?? "done"}`, tone: p.closure?.outcome === "successful" ? "green" : p.closure?.outcome === "not_implemented" ? "neutral" : "red" };
    default: return { text: p.phase.replaceAll("_", " "), tone: "neutral" };
  }
}

export const OUTCOME_LABEL: Record<string, string> = {
  successful: "successful", successful_with_issues: "deployed with issues", failed: "failed", not_implemented: "not implemented",
};
export const RISK_LABEL: Record<string, string> = { low: "Low risk", medium: "Medium risk", high: "High risk" };

export function shortTime(isoText: string): string {
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
export function windowText(start: string, end: string): string {
  const s = new Date(start), e = new Date(end);
  const sameDay = s.toDateString() === e.toDateString();
  return `${shortTime(start)} to ${sameDay ? e.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : shortTime(end)}`;
}

/** datetime-local value (local time) for an ISO instant, and back. */
export function toLocalInput(isoText: string): string {
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(value: string): string | null {
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function ticketError(code: string | undefined, fallback: string): string {
  return (code && TICKET_ERROR_TEXT[code]) || fallback;
}


/* ---------- Round 2: lanes, progress track, time cues, the person's next step ---------- */

export type TicketLane = "needs_you" | "now" | "next" | "done";
export const LANE_TITLE: Record<TicketLane, string> = {
  needs_you: "Needs your decision", now: "Happening now", next: "Coming up", done: "Finished",
};
const LIVE_PHASES = new Set(["window_open", "deploying", "in_review"]);

/** Which lane a ticket sits in: what you must decide first, then what is live, then what is booked, then the rest. */
export function ticketLane(t: Pick<TicketRow, "canDecide" | "canReview" | "progress">): TicketLane {
  if (t.canDecide || t.canReview) return "needs_you";
  if (LIVE_PHASES.has(t.progress.phase)) return "now";
  if (t.progress.phase === "awaiting_approval" || t.progress.phase === "scheduled") return "next";
  return "done";
}

/** Tickets grouped into lanes in reading order; empty lanes are left out. Soonest first, finished newest first. */
export function groupTickets<T extends TicketRow>(tickets: readonly T[]): Array<{ lane: TicketLane; title: string; tickets: T[] }> {
  const order: TicketLane[] = ["needs_you", "now", "next", "done"];
  const at = (s: string) => Date.parse(s) || 0;
  const closedAt = (t: T) => at(t.progress.closure?.closedAt ?? t.windowEnd);
  return order.flatMap((lane) => {
    const rows = tickets.filter((t) => ticketLane(t) === lane);
    if (!rows.length) return [];
    rows.sort(lane === "done" ? (a, b) => closedAt(b) - closedAt(a) : lane === "now" ? (a, b) => at(a.windowEnd) - at(b.windowEnd) : (a, b) => at(a.windowStart) - at(b.windowStart));
    // An emergency waiting on you comes before anything else you have to decide.
    if (lane === "needs_you") rows.sort((a, b) => Number(b.changeType === "emergency" && b.canDecide) - Number(a.changeType === "emergency" && a.canDecide));
    return [{ lane, title: LANE_TITLE[lane], tickets: rows }];
  });
}

export type TrackState = "done" | "current" | "todo" | "stopped" | "warn";
export interface TrackStep { id: "raised" | "approved" | "window" | "deployed" | "closed"; label: string; state: TrackState }
const STEP_LABEL: Record<TrackStep["id"], string> = { raised: "Raised", approved: "Approved", window: "Window open", deployed: "Deployed", closed: "Closed" };

/** Five steps from raised to closed, so a glance shows how far a ticket got and where it stopped. */
export function ticketTrack(t: Pick<TicketRow, "progress" | "approvals" | "requiredApprovals" | "changeType">): TrackStep[] {
  const ids: TrackStep["id"][] = ["raised", "approved", "window", "deployed", "closed"];
  const label = (id: TrackStep["id"]) => id === "approved" && t.changeType === "standard" ? "Pre-approved" : STEP_LABEL[id];
  const states = (reached: number, last: TrackState): TrackStep[] =>
    ids.map((id, i) => ({ id, label: label(id), state: i < reached ? "done" : i === reached ? last : "todo" }));
  const p = t.progress;
  switch (p.phase) {
    case "awaiting_approval": return states(1, "current");
    case "rejected": case "cancelled": return states(1, "stopped");
    case "scheduled": return states(2, "current");
    case "window_open": case "deploying": return states(3, "current");
    case "in_review": return states(4, "current");
    case "closed": {
      const o = p.closure?.outcome;
      if (o === "successful") return states(5, "done");
      if (o === "successful_with_issues") return states(4, "warn");
      if (o === "failed") return states(3, "stopped");
      // Not implemented: stopped at approval when it never got enough approvals, else at the deploy.
      return t.approvals.length < t.requiredApprovals ? states(1, "stopped") : states(3, "stopped");
    }
    default: return states(1, "current");
  }
}

/** "3 min", "5 h", "2 d": rounded, short, always positive. */
export function spanText(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

/** The one time that matters for this ticket right now, in words. Recomputed every tick, never stored. */
export function timeCue(t: Pick<TicketRow, "progress" | "windowStart" | "windowEnd">, nowMs: number): string {
  const start = Date.parse(t.windowStart), end = Date.parse(t.windowEnd);
  const p = t.progress;
  switch (p.phase) {
    case "awaiting_approval": return nowMs < start ? `Window opens in ${spanText(start - nowMs)}` : `Window open, ${spanText(end - nowMs)} left`;
    case "scheduled": return `Window opens in ${spanText(start - nowMs)}`;
    case "window_open": return `${spanText(end - nowMs)} left to deploy`;
    case "deploying": return "Deploying now";
    case "in_review": { const r = Date.parse(p.reviewEndsAt ?? ""); return Number.isFinite(r) ? `Closes itself in ${spanText(r - nowMs)}` : "In review"; }
    case "closed": { const c = Date.parse(p.closure?.closedAt ?? ""); return Number.isFinite(c) ? `Closed ${spanText(nowMs - c)} ago` : "Closed"; }
    default: return "";
  }
}

/**
 * What the person looking at it can do next, in one sentence, or null when the buttons already say
 * it. Approvers of a ticket can't deploy under it (the gate refuses), so they never get the deploy step.
 */
export function nextStep(t: Pick<TicketRow, "key" | "progress" | "approvals" | "requiredApprovals" | "requestedBy" | "windowEnd" | "canDecide" | "canReview" | "changeType" | "reviewDueAt">, me: string): string | null {
  if (t.canDecide || t.canReview) return null;
  if (t.reviewDueAt && t.requestedBy.id === me) return `Someone other than you reviews this emergency by ${shortTime(t.reviewDueAt)}.`;
  const approver = t.approvals.some((a) => a.userId === me);
  const mine = t.requestedBy.id === me;
  const until = new Date(t.windowEnd).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  switch (t.progress.phase) {
    case "awaiting_approval": {
      const more = t.requiredApprovals - t.approvals.length;
      if (approver) return `You approved it. It needs ${more} more approver${more === 1 ? "" : "s"}.`;
      return mine ? `Waiting for ${more} approval${more === 1 ? "" : "s"} from this environment's approvers.` : null;
    }
    case "scheduled": return approver ? "You approved it, so someone else deploys under it." : mine ? `Approved. Deploy under ${t.key} once the window opens.` : null;
    case "window_open": return approver ? "You approved it, so someone else deploys under it." : `Deploy under ${t.key} before ${until}.`;
    case "deploying": return "A deploy under it is running. It closes itself from the result.";
    case "in_review": return `If something breaks, raise an incident against the deploy; the ticket then closes as deployed with issues.`;
    default: return null;
  }
}

/** Shown on the deploy step: true when this person may deploy under the ticket now. */
export function canDeployUnder(t: Pick<TicketRow, "progress" | "approvals">, me: string): boolean {
  return t.progress.phase === "window_open" && !t.approvals.some((a) => a.userId === me);
}

export interface TicketPreview {
  risk: string; riskReasons: string[]; requiredApprovals: number; conflicts: { freeze: string | null; outsideWindows: boolean; overlapping: string[] };
  /** Round 3: the type it would be raised as, whether a standard change approves it at once, and why one doesn't fit. */
  changeType?: string; preApproved?: boolean; standardMisfit?: string[];
}

/* ---------- Round 3: standard and emergency changes ---------- */

/** The small label next to a ticket's title, or null for an ordinary change. */
export function typeBadge(t: Pick<TicketRow, "changeType">): { text: string; tone: "red" | "blue" } | null {
  if (t.changeType === "emergency") return { text: "Emergency", tone: "red" };
  if (t.changeType === "standard") return { text: "Standard", tone: "blue" };
  return null;
}

/** "Review due in 2 d" or "Review overdue by 5 h", for an emergency that still owes its review. */
export function reviewCue(t: Pick<TicketRow, "reviewDueAt">, nowMs: number): { text: string; overdue: boolean } | null {
  const due = Date.parse(t.reviewDueAt ?? "");
  if (!Number.isFinite(due)) return null;
  return due > nowMs ? { text: `Review due in ${spanText(due - nowMs)}`, overdue: false } : { text: `Review overdue by ${spanText(nowMs - due)}`, overdue: true };
}

/**
 * One honest line about emergencies on the list: how many were raised in the last 30 days and how
 * many reviews are past due. Null when there were none, so a calm team sees nothing.
 */
export function emergencySummary(tickets: ReadonlyArray<Pick<TicketRow, "changeType" | "windowStart" | "reviewDueAt">>, nowMs: number): { text: string; overdue: number } | null {
  const recent = tickets.filter((t) => t.changeType === "emergency" && nowMs - Date.parse(t.windowStart) <= 30 * 86_400_000);
  if (!recent.length) return null;
  const overdue = recent.filter((t) => { const due = Date.parse(t.reviewDueAt ?? ""); return Number.isFinite(due) && due <= nowMs; }).length;
  const base = `${recent.length} emergency change${recent.length === 1 ? "" : "s"} in the last 30 days`;
  return { text: overdue ? `${base} · ${overdue} review${overdue === 1 ? "" : "s"} overdue` : base, overdue };
}

/** The heading count: decisions and reviews waiting on this person. */
export function needsYouText(n: number): string | null {
  return n > 0 ? `${n} need${n === 1 ? "s" : ""} you` : null;
}

/** What a preview means for the person raising it, in one line. */
export function previewHeadline(p: TicketPreview): string {
  if (p.preApproved) return "Pre-approved: no approver needed. It is ready to deploy in its window as soon as you raise it.";
  if (p.standardMisfit?.length) return `It doesn't fit the standard change, so it goes for normal approval (${p.requiredApprovals} approver${p.requiredApprovals === 1 ? "" : "s"}).`;
  if (p.changeType === "emergency") return "Emergency: one approver decides now; it is reviewed after it is deployed.";
  return `Needs ${p.requiredApprovals} approver${p.requiredApprovals === 1 ? "" : "s"}.`;
}

/** The track in words, for screen readers and tooltips: "Raised, Approved done; now Window open". */
export function trackSummary(track: readonly TrackStep[]): string {
  const done = track.filter((s) => s.state === "done").map((s) => s.label);
  const at = track.find((s) => s.state !== "done" && s.state !== "todo");
  const tail = !at ? "" : at.state === "current" ? `now ${at.label}` : at.state === "warn" ? `${at.label} with issues` : `stopped at ${at.label}`;
  return [done.length ? `${done.join(", ")} done` : "", tail].filter(Boolean).join("; ");
}

/** What moving the window would do, as the server worked it out (POST action "reschedule" with preview). */
export interface ReschedulePreview {
  key: string; state: string; risk: string; riskReasons: string[]; requiredApprovals: number; changeType: string;
  approvalsKept: number; approvalsCleared: number; standardMisfit: string[];
  conflicts: { freeze: string | null; outsideWindows: boolean; overlapping: string[] };
}
/** One sentence on what a move does to the ticket's approval, said before the person presses Move. */
export function rescheduleHeadline(p: ReschedulePreview): string {
  const risk = RISK_LABEL[p.risk] ?? p.risk;
  if (p.conflicts.freeze) return `${risk}. That window overlaps a freeze (${p.conflicts.freeze}), so a deploy would be refused there.`;
  if (p.state === "approved") return p.changeType === "standard" ? `${risk}. It still fits its standard change, so it stays approved.` : `${risk}. The new window is inside the approved one, so it stays approved.`;
  const need = `${p.requiredApprovals} approval${p.requiredApprovals === 1 ? "" : "s"}`;
  if (p.approvalsCleared > 0) return `${risk}. The approval${p.approvalsCleared === 1 ? "" : "s"} given for the old window won't count: it will need ${need} again.`;
  if (p.standardMisfit.length) return `${risk}. It no longer fits its standard change, so it will need ${need}.`;
  return `${risk}. It will need ${need}${p.approvalsKept ? ` (${p.approvalsKept} already given)` : ""}.`;
}
/** What to say once the move is saved. */
export function rescheduledText(key: string, p: Pick<ReschedulePreview, "state" | "approvalsCleared">, start: string, end: string): string {
  return `Moved ${key} to ${windowText(start, end)}; its slot on the deploy calendar moved with it.${p.state === "approved" ? " It is still approved." : p.approvalsCleared > 0 ? " It needs approval again, and the approvers were told." : ""}`;
}
