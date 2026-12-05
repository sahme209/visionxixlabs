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
  confirmEmail, decideSubscribe, incidentEmail, isActive, normalizeEmail, readSubscriber, unsubscribeHeaders,
  NOTIFY_BATCH_MAX, NOTIFY_TIME_BUDGET_MS, STATUS_SUBSCRIBER_SOURCE, type IncidentEmailKind, type SubscriberState,
} from "./subscriptions";

/** The page link (shows a button) and the RFC 8058 one-click POST target, from one token. */
export function unsubscribeLinks(secret: string, email: string, now = new Date()): { page: string; oneClick: string } {
  const t = encodeURIComponent(issueStatusToken(secret, "unsubscribe", email, now));
  return { page: `${SITE}/status/subscription?unsubscribe=${t}`, oneClick: `${SITE}/api/status/unsubscribe?token=${t}` };
}

async function findSubscriber(email: string) {
  return prisma.lead.findFirst({ where: { source: STATUS_SUBSCRIBER_SOURCE, email }, select: { id: true, fullPayload: true }, orderBy: { createdAt: "asc" } });
}

async function saveState(id: string | null, email: string, patch: Partial<SubscriberState>) {
  if (!id) {
    await prisma.lead.create({ data: { email, source: STATUS_SUBSCRIBER_SOURCE, status: "created", fullPayload: { statusSubscription: { confirmedAt: null, unsubscribedAt: null, confirmSentAt: null, ...patch } } } });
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
  await saveState(row?.id ?? null, email, { confirmSentAt: now.toISOString() });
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

type Fanout = { sent: number; failed: number; skipped: number };

/**
 * Sends one composed email to every confirmed subscriber, each with its own one-click
 * unsubscribe. Best-effort: a failed send is counted, never thrown; addresses left when the
 * time budget runs out are counted as skipped. Honours STATUS_EMAILS=off.
 */
export async function emailActiveSubscribers(compose: (unsubscribeUrl: string) => { subject: string; text: string }, now = new Date(), budgetMs = NOTIFY_TIME_BUDGET_MS): Promise<Fanout> {
  const out: Fanout = { sent: 0, failed: 0, skipped: 0 };
  const started = Date.now();
  if (process.env.STATUS_EMAILS === "off") return out;
  const secret = supportTokenSecret();
  if (!secret) return out;
  const rows = await prisma.lead.findMany({ where: { source: STATUS_SUBSCRIBER_SOURCE }, select: { email: true, fullPayload: true }, orderBy: { createdAt: "asc" }, take: 20_000 });
  const emails = [...new Set(rows.filter((r) => isActive(readSubscriber(r.fullPayload))).map((r) => r.email))].slice(0, NOTIFY_BATCH_MAX);
  for (const email of emails) {
    // Stay inside the function's time limit; the rest are counted and get the next notice.
    if (Date.now() - started > budgetMs) { out.skipped++; continue; }
    const unsub = unsubscribeLinks(secret, email, now);
    const msg = compose(unsub.page);
    const ok = await sendSupportEmail({ to: email, subject: msg.subject, text: msg.text, headers: unsubscribeHeaders(unsub.oneClick) });
    if (ok) out.sent++; else out.failed++;
  }
  return out;
}

/** Emails every confirmed subscriber about the incident's latest update. Audited as status_subscribers_notified. */
export async function notifyStatusSubscribers(incidentId: string, kind: IncidentEmailKind, now = new Date(), budgetMs = NOTIFY_TIME_BUDGET_MS): Promise<Fanout> {
  if (process.env.STATUS_EMAILS === "off" || !supportTokenSecret()) return { sent: 0, failed: 0, skipped: 0 };
  const incident = await prisma.statusIncident.findUnique({
    where: { id: incidentId },
    select: { id: true, title: true, impact: true, status: true, startedAt: true, updates: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, body: true, createdAt: true } } },
  });
  const update = incident?.updates[0];
  if (!incident || !update) return { sent: 0, failed: 0, skipped: 0 };
  const out = await emailActiveSubscribers((unsubscribeUrl) => incidentEmail({
    kind,
    incident: { id: incident.id, title: incident.title, impact: incident.impact, status: incident.status, startedAt: incident.startedAt.toISOString() },
    update: { status: update.status, body: update.body, at: update.createdAt.toISOString() },
    siteUrl: SITE,
    unsubscribeUrl,
  }), now, budgetMs);
  if (out.sent + out.failed + out.skipped > 0) {
    try { await logAudit({ action: "status_subscribers_notified", actor: "system", metadata: { incidentId, kind, ...out } }); } catch { /* best-effort */ }
  }
  return out;
}
