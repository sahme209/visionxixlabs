/**
 * Checking security alerts: an owner or admin says what they found when they looked at an alert. Pure: no
 * I/O, no clock of its own. Used by lib/security/securityAlertService.ts and drawn by
 * components/auth/SecurityAlertsPanel.tsx.
 *
 * Each check is one audit event (kind `security.alert_reviewed`, subject the alert), so the record of who
 * looked, when and why sits in the same audit trail auditors already read, and nothing new is stored.
 *
 * Rules:
 *   - "expected" (I know about this change) or "acting" (it wasn't expected and someone is on it) on an
 *     alert nobody has checked; "resolved" only after "acting". Once expected or resolved, it's settled.
 *   - Every check needs a reason of 5 to 300 characters.
 *   - Separation of duties: the person whose change raised the alert can't check it, while the workspace
 *     has another owner or admin who can. A workspace's only owner or admin may, and the check says so.
 */

export const ALERT_REVIEW_KIND = "security.alert_reviewed";
export const ALERT_REVIEW_SUBJECT = "security_alert";
export const ALERT_REVIEW_OUTCOMES = ["expected", "acting", "resolved"] as const;
export type AlertReviewOutcome = (typeof ALERT_REVIEW_OUTCOMES)[number];
export const NOTE_MIN = 5;
export const NOTE_MAX = 300;
/** A high alert nobody has checked for this long is called out first. */
export const HIGH_UNCHECKED_HOURS = 24;

export const ALERT_REVIEW_LABEL: Record<AlertReviewOutcome, string> = {
  expected: "Expected",
  acting: "Not expected, being handled",
  resolved: "Handled",
};

export interface AlertReview { outcome: AlertReviewOutcome; note: string; byUserId: string; at: string; soleAdmin?: boolean }

export type AlertReviewError = "invalid_outcome" | "note_required" | "note_too_long" | "already_checked" | "not_being_handled" | "own_change";

export interface AlertReviewRequest {
  alert: { actorUserId: string | null };
  reviewerUserId: string;
  outcome: unknown;
  note: unknown;
  /** Accepted owners and admins other than the reviewer. */
  otherAdmins: number;
  /** The latest check of this alert, if any. */
  latest: AlertReview | null;
}

export type AlertReviewCheck =
  | { ok: true; outcome: AlertReviewOutcome; note: string; soleAdmin: boolean }
  | { ok: false; error: AlertReviewError };

export function isAlertReviewOutcome(v: unknown): v is AlertReviewOutcome {
  return typeof v === "string" && (ALERT_REVIEW_OUTCOMES as readonly string[]).includes(v);
}

export function checkAlertReview(r: AlertReviewRequest): AlertReviewCheck {
  if (!isAlertReviewOutcome(r.outcome)) return { ok: false, error: "invalid_outcome" };
  const note = typeof r.note === "string" ? r.note.trim().replace(/\s+/g, " ") : "";
  if (note.length < NOTE_MIN) return { ok: false, error: "note_required" };
  if (note.length > NOTE_MAX) return { ok: false, error: "note_too_long" };
  const last = r.latest?.outcome;
  if (last === "expected" || last === "resolved") return { ok: false, error: "already_checked" };
  if (r.outcome === "resolved" ? last !== "acting" : last === "acting") return { ok: false, error: last === "acting" ? "already_checked" : "not_being_handled" };
  const own = Boolean(r.alert.actorUserId) && r.alert.actorUserId === r.reviewerUserId;
  if (own && r.otherAdmins > 0) return { ok: false, error: "own_change" };
  return { ok: true, outcome: r.outcome, note, soleAdmin: own };
}

/** Reads one stored audit event back into a check; anything malformed is ignored, never guessed. */
export function reviewFromEvent(e: { actorUserId: string | null; createdAt: Date | string; detailJson: unknown }): AlertReview | null {
  const d = e.detailJson && typeof e.detailJson === "object" ? (e.detailJson as Record<string, unknown>) : null;
  if (!d || !isAlertReviewOutcome(d.outcome) || typeof d.note !== "string" || !e.actorUserId) return null;
  const at = new Date(e.createdAt);
  if (Number.isNaN(at.getTime())) return null;
  return { outcome: d.outcome, note: d.note, byUserId: e.actorUserId, at: at.toISOString(), ...(d.soleAdmin === true ? { soleAdmin: true } : {}) };
}

/** The latest check per alert id, from that alert's review events (any order). */
export function latestReviews(events: Array<{ subjectId: string; actorUserId: string | null; createdAt: Date | string; detailJson: unknown }>): Map<string, AlertReview> {
  const out = new Map<string, AlertReview>();
  for (const e of events) {
    const r = reviewFromEvent(e);
    if (!r) continue;
    const prev = out.get(e.subjectId);
    if (!prev || prev.at <= r.at) out.set(e.subjectId, r);
  }
  return out;
}

export interface AlertForSummary { severity: "high" | "medium"; occurredAt: string; review: AlertReview | null }
export interface AlertReviewSummary { unchecked: number; uncheckedHigh: number; staleHigh: number; beingHandled: number; line: string }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One plain sentence over the listed alerts: what is still unchecked and what is being handled. */
export function alertReviewSummary(alerts: readonly AlertForSummary[], now: Date): AlertReviewSummary {
  const unchecked = alerts.filter((a) => !a.review);
  const uncheckedHigh = unchecked.filter((a) => a.severity === "high");
  const staleHigh = uncheckedHigh.filter((a) => now.getTime() - Date.parse(a.occurredAt) > HIGH_UNCHECKED_HOURS * 3_600_000).length;
  const beingHandled = alerts.filter((a) => a.review?.outcome === "acting").length;
  const parts: string[] = [];
  if (unchecked.length) parts.push(`${plural(unchecked.length, "alert", "alerts")} not checked yet${uncheckedHigh.length ? `, ${uncheckedHigh.length} high` : ""}`);
  if (staleHigh) parts.push(`${plural(staleHigh, "high alert has", "high alerts have")} waited more than ${HIGH_UNCHECKED_HOURS} hours`);
  if (beingHandled) parts.push(`${beingHandled} being handled`);
  const line = alerts.length === 0 ? "" : parts.length ? `${parts.join(". ")}.` : "Every alert has been checked.";
  return { unchecked: unchecked.length, uncheckedHigh: uncheckedHigh.length, staleHigh, beingHandled, line };
}

export const ALERT_REVIEW_ERROR_TEXT: Record<AlertReviewError | "alert_not_found" | "workspace_admin_required" | "security_alerts_unavailable", string> = {
  invalid_outcome: "Choose what you found.",
  note_required: `Say what you found in at least ${NOTE_MIN} characters.`,
  note_too_long: `Keep it to ${NOTE_MAX} characters.`,
  already_checked: "Someone already checked this alert. Reload to see what they found.",
  not_being_handled: "Only an alert someone is handling can be marked handled.",
  own_change: "This alert is about your own change, so another owner or admin checks it.",
  alert_not_found: "This alert is no longer listed. Reload the page.",
  workspace_admin_required: "Only workspace owners and admins can check alerts.",
  security_alerts_unavailable: "Couldn't save. Try again.",
};
