/**
 * Status email subscriptions: subscribe (sends a confirm link), confirm, unsubscribe, and the
 * incident emails sent to confirmed subscribers when an incident opens, updates or resolves.
 * Responses never reveal whether an address is already subscribed.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { SITE } from "@/lib/supportAgent/replies";
import { issueStatusToken, supportTokenSecret, verifyStatusToken } from "@/lib/supportAgent/tokens";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import {
  confirmEmail, decideSubscribe, incidentEmail, isActive, normalizeEmail, readComponentChoice, readSubscriber, unsubscribeHeaders, wantsNotice,
  fairBatch, NOTIFY_BATCH_MAX, NOTIFY_TIME_BUDGET_MS, STATUS_SUBSCRIBER_SOURCE, SUBSCRIBER_PAGE, type IncidentEmailKind, type SubscriberState,
} from "./subscriptions";
import { incidentEventData } from "./statusWebhooks";
import { queueStatusWebhooks } from "./statusWebhooks.server";

/**
 * The settings page link (choose components or unsubscribe) and the RFC 8058 one-click POST
 * target, from one long-lived token that only ever reached the subscriber's own inbox.
 */
export function unsubscribeLinks(secret: string, email: string, now = new Date()): { page: string; oneClick: string } {
  const t = encodeURIComponent(issueStatusToken(secret, "unsubscribe", email, now));
  return { page: `${SITE}/status/subscription?manage=${t}`, oneClick: `${SITE}/api/status/unsubscribe?token=${t}` };
}

async function findSubscriber(email: string) {
  return prisma.lead.findFirst({ where: { source: STATUS_SUBSCRIBER_SOURCE, email }, select: { id: true, fullPayload: true }, orderBy: { createdAt: "asc" } });
}

async function saveState(id: string | null, email: string, patch: Partial<SubscriberState>) {
  if (!id) {
    await prisma.lead.create({ data: { email, source: STATUS_SUBSCRIBER_SOURCE, status: "created", fullPayload: { statusSubscription: { confirmedAt: null, unsubscribedAt: null, confirmSentAt: null, components: null, ...patch } } } });
    return;
  }
  const row = await prisma.lead.findUnique({ where: { id }, select: { fullPayload: true } });
  const payload = (row?.fullPayload as Record<string, unknown> | null) ?? {};
  await prisma.lead.update({ where: { id }, data: { fullPayload: { ...payload, statusSubscription: { ...readSubscriber(payload), ...patch } } as object } });
}

export type SubscribeResult = "check_email" | "invalid_email" | "unavailable";

/** Same answer whether or not the address is already subscribed. */
export async function requestSubscription(rawEmail: unknown, now = new Date()): Promise<SubscribeResult> {
  const email = normalizeEmail(rawEmail);
  if (!email) return "invalid_email";
  const secret = supportTokenSecret();
  if (!secret) return "unavailable";
  const row = await findSubscriber(email);
  const decision = decideSubscribe(row ? readSubscriber(row.fullPayload) : null, now);
  if (decision !== "send_confirm") return "check_email";
  const url = `${SITE}/status/subscription?confirm=${encodeURIComponent(issueStatusToken(secret, "confirm", email, now))}`;
  const msg = confirmEmail(url);
  const sent = await sendSupportEmail({ to: email, subject: msg.subject, text: msg.text });
  if (!sent) return "unavailable";
  // The email is out and its link works on its own, so a failed save of the resend window must
  // not turn into "couldn't send"; at worst a quick retry sends one more confirm email.
  try { await saveState(row?.id ?? null, email, { confirmSentAt: now.toISOString() }); } catch { /* best-effort */ }
  return "check_email";
}

export type TokenResult = "done" | "invalid" | "unavailable";

export async function confirmSubscription(token: unknown, now = new Date()): Promise<TokenResult> {
  const secret = supportTokenSecret();
  if (!secret) return "unavailable";
  const email = verifyStatusToken(secret, "confirm", token, now);
  if (!email) return "invalid";
  const row = await findSubscriber(email);
  if (row && isActive(readSubscriber(row.fullPayload))) return "done";
  await saveState(row?.id ?? null, email, { confirmedAt: now.toISOString() });
  try { await logAudit({ action: "status_subscription_confirmed", actor: "system", metadata: { subscriberId: row?.id ?? null } }); } catch { /* best-effort */ }
  return "done";
}

export async function unsubscribe(token: unknown, now = new Date()): Promise<TokenResult> {
  const secret = supportTokenSecret();
  if (!secret) return "unavailable";
  const email = verifyStatusToken(secret, "unsubscribe", token, now);
  if (!email) return "invalid";
  const row = await findSubscriber(email);
  if (!row || !isActive(readSubscriber(row.fullPayload))) return "done";
  await saveState(row.id, email, { unsubscribedAt: now.toISOString() });
  try { await logAudit({ action: "status_subscription_ended", actor: "system", metadata: { subscriberId: row.id } }); } catch { /* best-effort */ }
  return "done";
}

export type PreferencesResult = { ok: true; subscribed: boolean; components: string[] | null } | { ok: false; error: "invalid" | "unavailable" };

/** What the settings page shows for the address in a manage/unsubscribe link. Reading changes nothing. */
export async function readPreferences(token: unknown, now = new Date()): Promise<PreferencesResult> {
  const secret = supportTokenSecret();
  if (!secret) return { ok: false, error: "unavailable" };
  const email = verifyStatusToken(secret, "unsubscribe", token, now);
  if (!email) return { ok: false, error: "invalid" };
  const row = await findSubscriber(email);
  const state = row ? readSubscriber(row.fullPayload) : null;
  return { ok: true, subscribed: state ? isActive(state) : false, components: state?.components ?? null };
}

/** Saves which components an active subscriber hears about. Unknown ids are dropped; none or all means every one. */
export async function savePreferences(token: unknown, rawComponents: unknown, now = new Date()): Promise<TokenResult> {
  const secret = supportTokenSecret();
  if (!secret) return "unavailable";
  const email = verifyStatusToken(secret, "unsubscribe", token, now);
  if (!email) return "invalid";
  const row = await findSubscriber(email);
  // Choosing components never re-subscribes an address that left; that needs a fresh confirm.
  if (!row || !isActive(readSubscriber(row.fullPayload))) return "invalid";
  const components = readComponentChoice(rawComponents);
  await saveState(row.id, email, { components });
  try { await logAudit({ action: "status_subscription_preferences", actor: "system", metadata: { subscriberId: row.id, components } }); } catch { /* best-effort */ }
  return "done";
}

/**
 * What one notice did: emails sent, refused, and left out (over NOTIFY_BATCH_MAX or past the time
 * budget). `unread` is true when V19 could not read every subscriber (or the incident itself), so
 * some people may not have got it; the counts then cover only what was read.
 */
export type Fanout = { sent: number; failed: number; skipped: number; unread: boolean };
const NOTHING: Fanout = { sent: 0, failed: 0, skipped: 0, unread: false };

/** Every subscriber row, a page at a time. A failed page keeps the rows read before it and says so. */
async function readSubscriberRows(): Promise<{ rows: Array<{ email: string; fullPayload: unknown }>; unread: boolean }> {
  const rows: Array<{ email: string; fullPayload: unknown }> = [];
  let cursor: string | null = null;
  try {
    for (;;) {
      const page: Array<{ id: string; email: string; fullPayload: unknown }> = await prisma.lead.findMany({
        where: { source: STATUS_SUBSCRIBER_SOURCE },
        select: { id: true, email: true, fullPayload: true },
        orderBy: { id: "asc" },
        take: SUBSCRIBER_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      rows.push(...page);
      if (page.length < SUBSCRIBER_PAGE) return { rows, unread: false };
      cursor = page[page.length - 1].id;
    }
  } catch {
    return { rows, unread: true };
  }
}

/**
 * Records what a notice did, best-effort: status_subscribers_unread when some subscribers (or the
 * incident) could not be read, else status_subscribers_notified when anything was attempted.
 */
export async function recordFanout(metadata: Record<string, unknown>, out: Fanout): Promise<void> {
  const action = out.unread ? "status_subscribers_unread" : "status_subscribers_notified";
  if (!out.unread && out.sent + out.failed + out.skipped === 0) return;
  try { await logAudit({ action, actor: "system", metadata: { ...metadata, sent: out.sent, failed: out.failed, skipped: out.skipped } }); } catch { /* best-effort */ }
}

/**
 * Sends one composed email to every confirmed subscriber who wants notices about `affected`
 * (see wantsNotice), each with its own one-click unsubscribe. Best-effort: a failed send is
 * counted, never thrown; addresses over NOTIFY_BATCH_MAX (chosen fairly per notice by `noticeKey`)
 * or left when the time budget runs out are counted as skipped; a failed read is reported as
 * `unread`, never as nobody to tell. Honours STATUS_EMAILS=off.
 */
export async function emailActiveSubscribers(compose: (unsubscribeUrl: string) => { subject: string; text: string }, now = new Date(), budgetMs = NOTIFY_TIME_BUDGET_MS, affected: readonly string[] = [], noticeKey = ""): Promise<Fanout> {
  const out: Fanout = { ...NOTHING };
  const started = Date.now();
  if (process.env.STATUS_EMAILS === "off") return out;
  const secret = supportTokenSecret();
  if (!secret) return out;
  const { rows, unread } = await readSubscriberRows();
  out.unread = unread;
  const wanted = [...new Set(rows.filter((r) => { const st = readSubscriber(r.fullPayload); return isActive(st) && wantsNotice(st, affected); }).map((r) => r.email))].sort();
  const { batch, over } = fairBatch(wanted, NOTIFY_BATCH_MAX, noticeKey);
  out.skipped += over;
  for (const email of batch) {
    // Stay inside the function's time limit; the rest are counted as skipped and recorded.
    if (Date.now() - started > budgetMs) { out.skipped++; continue; }
    const unsub = unsubscribeLinks(secret, email, now);
    const msg = compose(unsub.page);
    const ok = await sendSupportEmail({ to: email, subject: msg.subject, text: msg.text, headers: unsubscribeHeaders(unsub.oneClick) });
    if (ok) out.sent++; else out.failed++;
  }
  return out;
}

/**
 * Tells everyone who follows the status page about the incident's latest update: queues the
 * status.incident_updated webhook for subscribed workspaces, then emails every confirmed
 * subscriber who wants this component. Audited as status_subscribers_notified.
 */
export async function notifyStatusSubscribers(incidentId: string, kind: IncidentEmailKind, now = new Date(), budgetMs = NOTIFY_TIME_BUDGET_MS): Promise<Fanout> {
  const emailsOff = process.env.STATUS_EMAILS === "off" || !supportTokenSecret();
  if (emailsOff && process.env.STATUS_WEBHOOKS === "off") return { ...NOTHING };
  let incident;
  try {
    incident = await prisma.statusIncident.findUnique({
      where: { id: incidentId },
      select: { id: true, title: true, impact: true, status: true, startedAt: true, components: true, updates: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, body: true, createdAt: true } } },
    });
  } catch {
    // Nobody was told; say so rather than let the notice vanish without a record.
    const out = { ...NOTHING, unread: true };
    await recordFanout({ incidentId, kind, unreadPart: "incident" }, out);
    return out;
  }
  const update = incident?.updates[0];
  if (!incident || !update) return { ...NOTHING };
  const components = Array.isArray(incident.components) ? incident.components.filter((c): c is string => typeof c === "string") : [];
  await queueStatusWebhooks("status.incident_updated", incidentEventData({
    notice: kind,
    incident: { id: incident.id, title: incident.title, impact: incident.impact, status: incident.status, components, startedAt: incident.startedAt.toISOString() },
    update: { status: update.status, body: update.body, at: update.createdAt.toISOString() },
    siteUrl: SITE,
  }), { incidentId, notice: kind }).catch(() => undefined);
  if (emailsOff) return { ...NOTHING };
  const out = await emailActiveSubscribers((unsubscribeUrl) => incidentEmail({
    kind,
    incident: { id: incident.id, title: incident.title, impact: incident.impact, status: incident.status, startedAt: incident.startedAt.toISOString() },
    update: { status: update.status, body: update.body, at: update.createdAt.toISOString() },
    siteUrl: SITE,
    unsubscribeUrl,
  }), now, budgetMs, components, `${incidentId}:${kind}:${update.createdAt.toISOString()}`);
  await recordFanout({ incidentId, kind, ...(out.unread ? { unreadPart: "subscribers" } : {}) }, out);
  return out;
}
