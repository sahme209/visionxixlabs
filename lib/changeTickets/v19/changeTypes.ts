/**
 * V19 change tickets, round 3: three kinds of change, the way change management already names them.
 *
 *   normal     raised, approved by the environment's approvers (two for high risk), deployed in its window.
 *   standard   a routine change an owner or admin described once and a second owner or admin approved
 *              (a "standard change"). A ticket raised from it is approved at once, but only when it fits:
 *              same environment, same repository when the template names one, no longer than the
 *              template allows, and no freeze, closed window or overlapping change. Anything that
 *              doesn't fit becomes a normal change, with the reasons shown before it is raised.
 *   emergency  something is broken now. One approver decides whatever the risk (never the requester),
 *              the window may start at once and lasts at most EMERGENCY_MAX_HOURS, and once it has
 *              been deployed someone other than the requester writes a short review within
 *              EMERGENCY_REVIEW_DAYS. It does not get past a freeze: that stays the break-glass path.
 *
 * Pure: no I/O, no clock reads.
 */
import type { Progress } from "./ticketKernel";

export const CHANGE_TYPES = ["normal", "standard", "emergency"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export const EMERGENCY_MAX_HOURS = 6;
export const EMERGENCY_REVIEW_DAYS = 3;
export const STANDARD_MIN_MINUTES = 15;
export const STANDARD_MAX_MINUTES = 240;
export const MAX_STANDARD_NAME = 80;
export const MAX_REASON = 1000;

export function parseChangeType(v: unknown): ChangeType {
  return (CHANGE_TYPES as readonly string[]).includes(v as string) ? (v as ChangeType) : "normal";
}

/* ---------- Standard changes (the templates) ---------- */

export const STANDARD_STATES = ["proposed", "active", "retired"] as const;
export type StandardState = (typeof STANDARD_STATES)[number];

export interface StandardChangeView {
  id: string; name: string; environmentId: string; repositoryFullName: string | null; maxMinutes: number;
  state: string; proposedBy: string; approvedBy: string | null;
}
export interface StandardInput { name: string; description: string | null; environmentId: string; repositoryFullName: string | null; maxMinutes: number; rollbackPlan: string | null }
export type StandardInputError = "standard_name_required" | "standard_name_too_long" | "text_too_long" | "environment_required" | "repository_invalid" | "standard_minutes_invalid";

const text = (v: unknown, max: number): string | null | "too_long" => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  return t.length > max ? "too_long" : t;
};

export function validateStandardInput(raw: Record<string, unknown> | null): { ok: true; value: StandardInput } | { ok: false; error: StandardInputError } {
  const name = text(raw?.name, MAX_STANDARD_NAME);
  if (name === null) return { ok: false, error: "standard_name_required" };
  if (name === "too_long") return { ok: false, error: "standard_name_too_long" };
  const description = text(raw?.description, 4000), rollbackPlan = text(raw?.rollbackPlan, 4000);
  if (description === "too_long" || rollbackPlan === "too_long") return { ok: false, error: "text_too_long" };
  if (typeof raw?.environmentId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(raw.environmentId)) return { ok: false, error: "environment_required" };
  const repo = text(raw?.repositoryFullName, 140);
  if (repo === "too_long" || (repo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))) return { ok: false, error: "repository_invalid" };
  const minutes = Number(raw?.maxMinutes);
  if (!Number.isInteger(minutes) || minutes < STANDARD_MIN_MINUTES || minutes > STANDARD_MAX_MINUTES) return { ok: false, error: "standard_minutes_invalid" };
  return { ok: true, value: { name, description, environmentId: raw.environmentId, repositoryFullName: repo, maxMinutes: minutes, rollbackPlan } };
}

export type StandardDecisionError = "standard_not_found" | "standard_not_proposed" | "own_standard" | "admins_only" | "standard_already_retired";

/** A second owner or admin turns a proposed standard change on. The one who proposed it never does. */
export function approveStandard(s: Pick<StandardChangeView, "state" | "proposedBy">, who: { userId: string; isAdmin: boolean }): { ok: true } | { ok: false; error: StandardDecisionError } {
  if (!who.isAdmin) return { ok: false, error: "admins_only" };
  if (s.state !== "proposed") return { ok: false, error: "standard_not_proposed" };
  if (s.proposedBy === who.userId) return { ok: false, error: "own_standard" };
  return { ok: true };
}

/** Any owner or admin can retire a standard change; tickets already raised from it keep their approval. */
export function retireStandard(s: Pick<StandardChangeView, "state">, who: { isAdmin: boolean }): { ok: true } | { ok: false; error: StandardDecisionError } {
  if (!who.isAdmin) return { ok: false, error: "admins_only" };
  if (s.state === "retired") return { ok: false, error: "standard_already_retired" };
  return { ok: true };
}

/** What V19 found about the window, the same facts the risk score uses. */
export interface WindowConflicts { freeze: string | null; outsideWindows: boolean; overlapping: number }

/**
 * Does this ticket fit the standard change it names? Every reason it doesn't is a sentence the
 * requester can act on; an empty list means it is approved on raising.
 */
export function standardFit(s: StandardChangeView, t: { environmentId: string; repositoryFullName: string | null; windowStart: Date; windowEnd: Date }, c: WindowConflicts): string[] {
  const out: string[] = [];
  if (s.state !== "active") out.push(s.state === "retired" ? `"${s.name}" has been retired.` : `"${s.name}" is still waiting for a second owner or admin to approve it.`);
  if (s.environmentId !== t.environmentId) out.push(`"${s.name}" covers a different environment.`);
  if (s.repositoryFullName && (t.repositoryFullName ?? "").toLowerCase() !== s.repositoryFullName.toLowerCase()) out.push(`"${s.name}" only covers ${s.repositoryFullName}.`);
  const minutes = Math.round((t.windowEnd.getTime() - t.windowStart.getTime()) / 60_000);
  if (minutes > s.maxMinutes) out.push(`The window is ${minutes} minutes; "${s.name}" allows at most ${s.maxMinutes}.`);
  if (c.freeze) out.push(`The window overlaps a freeze: ${c.freeze}.`);
  if (c.outsideWindows) out.push("Part of the window is outside this environment's change windows.");
  if (c.overlapping > 0) out.push(`${c.overlapping} other change${c.overlapping === 1 ? " is" : "s are"} booked here at the same time.`);
  return out;
}

/** The approval a fitting standard change records: it names the template, never a person, so no one is barred from deploying it. */
export const standardApprover = (id: string) => `standard:${id}`;
export const isStandardApprover = (userId: string) => userId.startsWith("standard:");

/* ---------- Emergency changes ---------- */

export type EmergencyError = "emergency_reason_required" | "emergency_reason_too_long" | "emergency_window_too_long";

/** An emergency needs a reason anyone can read later, and a short window. */
export function validateEmergency(reason: unknown, windowStart: Date, windowEnd: Date): { ok: true; reason: string } | { ok: false; error: EmergencyError } {
  const r = text(reason, MAX_REASON);
  if (r === null) return { ok: false, error: "emergency_reason_required" };
  if (r === "too_long") return { ok: false, error: "emergency_reason_too_long" };
  if (windowEnd.getTime() - windowStart.getTime() > EMERGENCY_MAX_HOURS * 3_600_000) return { ok: false, error: "emergency_window_too_long" };
  return { ok: true, reason: r };
}

/** Approvals a ticket needs by type: an emergency always one approver, whatever the risk. */
export function approvalsFor(type: ChangeType, riskApprovals: number): number {
  return type === "emergency" ? 1 : riskApprovals;
}

export interface EmergencyReview { userId: string; at: string; note: string }
export function parseReview(json: unknown): EmergencyReview | null {
  const x = json as Record<string, unknown> | null;
  return x && typeof x === "object" && typeof x.userId === "string" && typeof x.at === "string" && typeof x.note === "string" ? { userId: x.userId, at: x.at, note: x.note } : null;
}

/** When an emergency's review falls due: from when it closed, or from when it was deployed and is still in review. */
export function reviewDueAt(from: Date): Date {
  return new Date(from.getTime() + EMERGENCY_REVIEW_DAYS * 86_400_000);
}

/**
 * Is a review owed? Only for an emergency that was actually deployed (a closure or an in-review phase
 * with a deployment), and only until someone writes it.
 */
export function reviewOwed(t: { changeType: string; review: EmergencyReview | null; deployedAt: Date | null }): boolean {
  return t.changeType === "emergency" && !t.review && !!t.deployedAt;
}

/**
 * When the ticket's change went out, as far as its progress says: the point an emergency review
 * counts from. A successful closure is recorded at the end of the 24-hour watch, so the deploy
 * finished that long before; a failed one closes when the deploy finished.
 */
export function deployedAtOf(p: Progress, reviewHours: number): Date | null {
  if (p.phase === "in_review") return new Date(p.reviewEndsAt.getTime() - reviewHours * 3_600_000);
  if (p.phase !== "closed" || !p.closure.deploymentId) return null;
  const watched = p.closure.outcome === "successful" || p.closure.outcome === "successful_with_issues";
  return watched ? new Date(p.closure.closedAt.getTime() - reviewHours * 3_600_000) : p.closure.closedAt;
}

/** Is the emergency's review past its due date and still unwritten? */
export function reviewOverdue(t: { changeType: string; review: EmergencyReview | null; deployedAt: Date | null }, now: Date): boolean {
  return reviewOwed(t) && !!t.deployedAt && now.getTime() >= reviewDueAt(t.deployedAt).getTime();
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/**
 * The one reminder V19 sends when an emergency review is overdue. The requester is told it is
 * waiting on someone else (they can't write it); everyone who could write it is asked to.
 */
export function overdueReviewEmail(input: { key: string; title: string; reason: string | null; dueAt: Date; forRequester: boolean; url: string }): { subject: string; text: string; html: string } {
  const due = input.dueAt.toISOString().slice(0, 10);
  const subject = `Review overdue: emergency change ${input.key}`;
  const ask = input.forRequester
    ? `The review of your emergency change ${input.key} "${input.title}" was due on ${due} and nobody has written it yet. You can't review your own change, so ask an approver to.`
    : `The review of emergency change ${input.key} "${input.title}" was due on ${due}. You can write it: what happened, and what should change so this doesn't need an emergency next time.`;
  const why = input.reason ? `Why it was an emergency: ${input.reason}` : "";
  const where = `Open it in the V19 desktop app (Tickets → Change requests) or the cockpit: ${input.url}`;
  const text = [ask, why, where, "V19 sends this reminder once per emergency change."].filter(Boolean).join("\n\n");
  const html = `<p>${escapeHtml(ask)}</p>${why ? `<p>${escapeHtml(why)}</p>` : ""}<p><a href="${escapeHtml(input.url)}">Open the change tickets</a></p><p style="color:#666">V19 sends this reminder once per emergency change.</p>`;
  return { subject, text, html };
}

export type ReviewError = "not_emergency" | "nothing_to_review" | "already_reviewed" | "own_ticket" | "not_an_approver" | "review_note_required" | "note_too_long";

/** Someone other than the requester, who could have approved it, writes what happened and what changes. */
export function reviewEmergency(
  t: { changeType: string; requestedBy: string; review: EmergencyReview | null; deployedAt: Date | null },
  note: unknown, who: { userId: string; canApprove: boolean }, now: Date,
): { ok: true; review: EmergencyReview } | { ok: false; error: ReviewError } {
  if (t.changeType !== "emergency") return { ok: false, error: "not_emergency" };
  if (t.review) return { ok: false, error: "already_reviewed" };
  if (!t.deployedAt) return { ok: false, error: "nothing_to_review" };
  if (t.requestedBy === who.userId) return { ok: false, error: "own_ticket" };
  if (!who.canApprove) return { ok: false, error: "not_an_approver" };
  const n = text(note, MAX_REASON);
  if (n === null) return { ok: false, error: "review_note_required" };
  if (n === "too_long") return { ok: false, error: "note_too_long" };
  return { ok: true, review: { userId: who.userId, at: now.toISOString(), note: n } };
}

export const CHANGE_TYPE_ERROR_TEXT: Record<string, string> = {
  standard_name_required: "Name the standard change, for example \"Rotate the TLS certificate\".",
  standard_name_too_long: `Keep the name under ${MAX_STANDARD_NAME} characters.`,
  standard_minutes_invalid: `A standard change window is ${STANDARD_MIN_MINUTES} to ${STANDARD_MAX_MINUTES} minutes.`,
  standard_not_found: "That standard change no longer exists. Refresh and choose again.",
  standard_not_proposed: "This standard change isn't waiting for approval any more.",
  own_standard: "You proposed this standard change, so another owner or admin has to approve it.",
  admins_only: "Only owners and admins manage standard changes.",
  standard_already_retired: "This standard change is already retired.",
  emergency_reason_required: "Say what is broken, so the approver and the later review know why this couldn't wait.",
  emergency_reason_too_long: `Keep the reason under ${MAX_REASON} characters.`,
  emergency_window_too_long: `An emergency window can be at most ${EMERGENCY_MAX_HOURS} hours. Raise a normal change for longer work.`,
  not_emergency: "Only emergency changes get a review.",
  nothing_to_review: "Nothing was deployed under this emergency, so there is nothing to review yet.",
  already_reviewed: "Someone already reviewed this emergency.",
  review_note_required: "Write what happened and what should change, in a sentence or two.",
};
