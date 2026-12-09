/**
 * Email subscriptions to the public status page (pure). Anyone can ask for incident emails;
 * nothing is sent until they open the confirm link (double opt-in), every email carries a
 * one-click unsubscribe, and the wording only reports what was measured or published.
 * Subscribers are stored as Lead rows with source "status_subscriber".
 */

import { STATUS_COMPONENT_IDS } from "./statusComponents";

export const STATUS_SUBSCRIBER_SOURCE = "status_subscriber";
/** At most one confirm email per address in this window, so the form can't be used to flood an inbox. */
export const CONFIRM_RESEND_MS = 10 * 60 * 1000;
/**
 * Most subscribers one notice goes to in one run. Anyone over it does not get this notice; it is
 * counted as skipped and recorded, and `fairBatch` starts each notice at a different subscriber
 * so the same people are never the ones left out every time.
 */
export const NOTIFY_BATCH_MAX = 2_000;
/** Subscriber rows read per database page when sending a notice. */
export const SUBSCRIBER_PAGE = 1_000;

/**
 * Which subscribers one notice goes to when there are more than `max`: a window of `max`
 * addresses starting at a place worked out from the notice (FNV-1a of `key`), wrapping round.
 * The same notice always picks the same window; different notices pick different ones. Pure.
 */
export function fairBatch(emails: readonly string[], max: number, key: string): { batch: string[]; over: number } {
  const n = emails.length;
  if (n <= max) return { batch: [...emails], over: 0 };
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  const start = h % n;
  const batch: string[] = [];
  for (let i = 0; i < max; i++) batch.push(emails[(start + i) % n]);
  return { batch, over: n - max };
}
/** Time one run may spend sending, so it finishes inside the cron or request time limit. */
export const NOTIFY_TIME_BUDGET_MS = 45_000;

/**
 * `components` narrows which notices an address gets: null means every component. Notices that
 * name no component (a general incident) still go to everyone, so nobody misses a broad outage.
 */
export interface SubscriberState { confirmedAt: string | null; unsubscribedAt: string | null; confirmSentAt: string | null; components: string[] | null }

export function readSubscriber(raw: unknown): SubscriberState {
  const s = raw && typeof raw === "object" ? (raw as { statusSubscription?: unknown }).statusSubscription : null;
  const o = s && typeof s === "object" && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
  const iso = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);
  return { confirmedAt: iso(o.confirmedAt), unsubscribedAt: iso(o.unsubscribedAt), confirmSentAt: iso(o.confirmSentAt), components: readComponentChoice(o.components) };
}

/** Known component ids only, deduped and in page order; null for "all" (missing, invalid, empty or every one). */
export function readComponentChoice(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const picked = STATUS_COMPONENT_IDS.filter((id) => raw.includes(id));
  return picked.length === 0 || picked.length === STATUS_COMPONENT_IDS.length ? null : picked;
}

/** Whether an address should get a notice about these components. */
export function wantsNotice(state: Pick<SubscriberState, "components">, affected: readonly string[]): boolean {
  if (state.components === null) return true;
  const named = affected.filter((c) => (STATUS_COMPONENT_IDS as readonly string[]).includes(c));
  return named.length === 0 || named.some((c) => state.components!.includes(c));
}

/** Subscribed when the latest confirm is after the latest unsubscribe. */
export const isActive = (s: SubscriberState) => s.confirmedAt !== null && (s.unsubscribedAt === null || s.confirmedAt > s.unsubscribedAt);

/** Lower-cased, trimmed address, or null when it is not a plausible single email address. */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(e) ? e : null;
}

export type SubscribeDecision = "send_confirm" | "already_subscribed" | "recently_sent";

export function decideSubscribe(state: SubscriberState | null, now: Date): SubscribeDecision {
  if (state && isActive(state)) return "already_subscribed";
  if (state?.confirmSentAt && now.getTime() - Date.parse(state.confirmSentAt) < CONFIRM_RESEND_MS) return "recently_sent";
  return "send_confirm";
}

export function confirmEmail(confirmUrl: string): { subject: string; text: string } {
  return {
    subject: "Confirm V19 status emails",
    text: [
      "Someone (hopefully you) asked for emails when V19 has an incident.",
      "",
      `Confirm here: ${confirmUrl}`,
      "",
      "The link works for 7 days. If you didn't ask for this, ignore this email and nothing will be sent.",
    ].join("\n"),
  };
}

export type IncidentEmailKind = "opened" | "updated" | "resolved";
const STATUS_TEXT: Record<string, string> = { investigating: "Investigating", identified: "Identified", monitoring: "Monitoring", resolved: "Resolved" };
const IMPACT_TEXT: Record<string, string> = { minor: "Minor", major: "Major", critical: "Critical" };

export interface IncidentEmailInput {
  kind: IncidentEmailKind;
  incident: { id: string; title: string; impact: string; status: string; startedAt: string };
  update: { status: string; body: string; at: string };
  siteUrl: string;
  unsubscribeUrl: string;
}

export function incidentEmail(i: IncidentEmailInput): { subject: string; text: string } {
  const prefix = i.kind === "resolved" ? "Resolved" : i.kind === "opened" ? "New incident" : "Update";
  const status = STATUS_TEXT[i.update.status] ?? i.update.status;
  const lines = [
    `${i.incident.title}`,
    `Status: ${status}. Impact: ${IMPACT_TEXT[i.incident.impact] ?? i.incident.impact}. Started ${i.incident.startedAt.replace("T", " ").slice(0, 16)} UTC.`,
    "",
    i.update.body.trim().slice(0, 4_000),
    "",
    `Full timeline: ${i.siteUrl}/status/incidents/${encodeURIComponent(i.incident.id)}`,
    "",
    `You get these because you subscribed on ${i.siteUrl}/status. Choose which components you hear about, or unsubscribe in one click: ${i.unsubscribeUrl}`,
  ];
  return { subject: `[V19 status] ${prefix}: ${i.incident.title}`.slice(0, 200), text: lines.join("\n") };
}

/** RFC 8058 one-click unsubscribe headers, so mail apps show their own unsubscribe button. */
export const unsubscribeHeaders = (unsubscribeUrl: string): Record<string, string> => ({
  "List-Unsubscribe": `<${unsubscribeUrl}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});
