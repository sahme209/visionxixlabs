import "server-only";
/**
 * Status page incidents and subscribers (IO). Pure rules in ./watchPageIncidents.
 * A missing table (P2021) reads as no incidents and no subscribers, so pages keep working before the migration.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { SITE } from "@/lib/supportAgent/replies";
import { supportTokenSecret } from "@/lib/supportAgent/tokens";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { issuePageToken, verifyPageToken } from "./watchPageTokens";
import {
  confirmEmailText, decideSubscribe, HISTORY_DAYS, incidentEmailText, MAX_OPEN_PER_PAGE, MAX_SUBSCRIBERS_PER_PAGE, normalizeEmail, publicIncidents, readUpdates,
  validateIncident, validateUpdate, type IncidentImpact, type IncidentUpdate, type PublicIncident,
} from "./watchPageIncidents";

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SEND_BUDGET_MS = 40_000;
const missingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";
const pageUrl = (slug: string) => `${SITE}/watch/${slug}`;

async function audit(organizationId: string, actorUserId: string | null, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "watch_status_page", subjectId, summary, actorUserId, ...(detailJson ? { detailJson } : {}) }); } catch { /* best-effort */ }
}

export interface CockpitIncident { id: string; pageId: string; title: string; impact: IncidentImpact; state: string; serviceIds: string[]; startedAt: string; resolvedAt: string | null; updates: IncidentUpdate[] }

/** The workspace's incidents for the cockpit: open ones and the last HISTORY_DAYS. null when unreadable (never "none"). */
export async function readPageIncidents(organizationId: string, now = new Date()): Promise<{ incidents: CockpitIncident[]; subscribers: Record<string, number> } | null> {
  try {
    const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
    const [rows, subs] = await Promise.all([
      prisma.watchPageIncident.findMany({ where: { organizationId, OR: [{ resolvedAt: null }, { resolvedAt: { gte: since } }] }, orderBy: { startedAt: "desc" }, take: 100 }),
      prisma.watchPageSubscriber.groupBy({ by: ["pageId"], where: { organizationId, confirmedAt: { not: null }, unsubscribedAt: null }, _count: { _all: true } }),
    ]);
    return {
      incidents: rows.map((r) => ({ id: r.id, pageId: r.pageId, title: r.title, impact: r.impact === "major" ? "major" : "minor", state: r.state, serviceIds: r.serviceIds, startedAt: r.startedAt.toISOString(), resolvedAt: r.resolvedAt?.toISOString() ?? null, updates: readUpdates(r.updates) })),
      subscribers: Object.fromEntries(subs.map((s) => [s.pageId, s._count._all])),
    };
  } catch (e) {
    return missingTable(e) ? { incidents: [], subscribers: {} } : null;
  }
}

/** Public incidents for a published page. null when unreadable, so the page can say so. */
export async function loadPublicIncidents(pageId: string, serviceNames: ReadonlyMap<string, string>, now = new Date()): Promise<{ open: PublicIncident[]; past: PublicIncident[] } | null> {
  try {
    const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
    const rows = await prisma.watchPageIncident.findMany({ where: { pageId, OR: [{ resolvedAt: null }, { resolvedAt: { gte: since } }] }, orderBy: { startedAt: "desc" }, take: 50 });
    return publicIncidents(rows, serviceNames, now);
  } catch (e) {
    return missingTable(e) ? { open: [], past: [] } : null;
  }
}

export type IncidentResult = { ok: true; id: string; emailed: number } | { ok: false; error: string };

export async function postIncident(ctx: Ctx, pageId: string, raw: Record<string, unknown>, now = new Date()): Promise<IncidentResult> {
  if (!ID_RE.test(pageId)) return { ok: false, error: "not_found" };
  const page = await prisma.watchStatusPage.findFirst({ where: { id: pageId, organizationId: ctx.organizationId } });
  if (!page) return { ok: false, error: "not_found" };
  const v = validateIncident(raw, page.serviceIds);
  if (!v.ok) return v;
  let id: string;
  try {
    if ((await prisma.watchPageIncident.count({ where: { pageId, resolvedAt: null } })) >= MAX_OPEN_PER_PAGE) return { ok: false, error: "too_many" };
    const update: IncidentUpdate = { at: now.toISOString(), state: v.value.state, body: v.value.body };
    const created = await prisma.watchPageIncident.create({ data: { organizationId: ctx.organizationId, pageId, title: v.value.title, impact: v.value.impact, state: v.value.state, serviceIds: v.value.serviceIds, updates: [update] as object, startedAt: now, resolvedAt: v.value.state === "resolved" ? now : null, createdBy: ctx.userId } });
    id = created.id;
    await audit(ctx.organizationId, ctx.userId, "watch.incident_posted", pageId, `Posted "${v.value.title}" on /watch/${page.slug}`, { incidentId: id, impact: v.value.impact, state: v.value.state });
    const emailed = page.published ? await emailSubscribers(page, { title: v.value.title, impact: v.value.impact, serviceIds: v.value.serviceIds }, update, true) : 0;
    return { ok: true, id, emailed };
  } catch (e) {
    return { ok: false, error: missingTable(e) ? "incidents_not_installed" : "incident_not_saved" };
  }
}

export async function updateIncident(ctx: Ctx, incidentId: string, raw: Record<string, unknown>, now = new Date()): Promise<IncidentResult> {
  if (!ID_RE.test(incidentId)) return { ok: false, error: "not_found" };
  try {
    const row = await prisma.watchPageIncident.findFirst({ where: { id: incidentId, organizationId: ctx.organizationId } });
    if (!row) return { ok: false, error: "not_found" };
    const updates = readUpdates(row.updates);
    const v = validateUpdate(raw, { resolved: Boolean(row.resolvedAt), updates: updates.length });
    if (!v.ok) return v;
    const update: IncidentUpdate = { at: now.toISOString(), state: v.value.state, body: v.value.body };
    // Guarded on updatedAt so two people answering at once can't drop one update.
    const saved = await prisma.watchPageIncident.updateMany({ where: { id: row.id, updatedAt: row.updatedAt, resolvedAt: null }, data: { state: update.state, updates: [...updates, update] as object, resolvedAt: update.state === "resolved" ? now : null } });
    if (saved.count !== 1) return { ok: false, error: "changed_meanwhile" };
    await audit(ctx.organizationId, ctx.userId, update.state === "resolved" ? "watch.incident_resolved" : "watch.incident_updated", row.pageId, `${update.state === "resolved" ? "Resolved" : "Updated"} "${row.title}"`, { incidentId: row.id, state: update.state });
    const page = await prisma.watchStatusPage.findUnique({ where: { id: row.pageId } });
    const emailed = page?.published ? await emailSubscribers(page, { title: row.title, impact: row.impact === "major" ? "major" : "minor", serviceIds: row.serviceIds }, update, false) : 0;
    return { ok: true, id: row.id, emailed };
  } catch (e) {
    return { ok: false, error: missingTable(e) ? "incidents_not_installed" : "incident_not_saved" };
  }
}

/** Confirmed subscribers of the page, within a time budget. Never throws; returns how many got it. */
async function emailSubscribers(page: { id: string; slug: string; title: string; organizationId: string; serviceIds: string[] }, incident: { title: string; impact: IncidentImpact; serviceIds: string[] }, update: IncidentUpdate, opened: boolean): Promise<number> {
  const secret = supportTokenSecret();
  if (!secret) return 0;
  try {
    const subs = await prisma.watchPageSubscriber.findMany({ where: { pageId: page.id, confirmedAt: { not: null }, unsubscribedAt: null }, select: { email: true }, take: MAX_SUBSCRIBERS_PER_PAGE });
    const names = new Map((await prisma.watchService.findMany({ where: { organizationId: page.organizationId, id: { in: incident.serviceIds } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
    const services = incident.serviceIds.flatMap((id) => names.get(id) ?? []);
    const started = Date.now();
    let sent = 0;
    for (const s of subs) {
      if (Date.now() - started > SEND_BUDGET_MS) break;
      const unsub = `${SITE}/api/watch/subscription?unsubscribe=${encodeURIComponent(issuePageToken(secret, "unsubscribe", page.id, s.email))}`;
      const msg = incidentEmailText({ pageTitle: page.title, pageUrl: pageUrl(page.slug), incident: { title: incident.title, impact: incident.impact, services }, update, opened, unsubscribeUrl: unsub });
      if (await sendSupportEmail({ to: s.email, subject: msg.subject, text: msg.text, headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } })) sent++;
    }
    await audit(page.organizationId, null, "watch.incident_emailed", page.id, `Emailed ${sent} of ${subs.length} subscribers of /watch/${page.slug}`, { sent, subscribers: subs.length });
    return sent;
  } catch {
    return 0;
  }
}

export type SubscribeResult = "check_email" | "invalid_email" | "not_found" | "unavailable";

/** Same answer whether or not the address already follows the page. */
export async function requestPageSubscription(slug: string, rawEmail: unknown, now = new Date()): Promise<SubscribeResult> {
  const email = normalizeEmail(rawEmail);
  if (!email) return "invalid_email";
  const secret = supportTokenSecret();
  if (!secret) return "unavailable";
  try {
    const page = await prisma.watchStatusPage.findUnique({ where: { slug } });
    if (!page?.published) return "not_found";
    const row = await prisma.watchPageSubscriber.findUnique({ where: { pageId_email: { pageId: page.id, email } } });
    if (!row && (await prisma.watchPageSubscriber.count({ where: { pageId: page.id } })) >= MAX_SUBSCRIBERS_PER_PAGE) return "check_email";
    if (decideSubscribe(row, now) === "quiet") return "check_email";
    const url = `${SITE}/api/watch/subscription?confirm=${encodeURIComponent(issuePageToken(secret, "confirm", page.id, email, now))}`;
    const msg = confirmEmailText({ pageTitle: page.title, confirmUrl: url });
    if (!(await sendSupportEmail({ to: email, subject: msg.subject, text: msg.text }))) return "unavailable";
    try {
      await prisma.watchPageSubscriber.upsert({ where: { pageId_email: { pageId: page.id, email } }, create: { organizationId: page.organizationId, pageId: page.id, email, confirmSentAt: now }, update: { confirmSentAt: now } });
    } catch { /* the link works on its own */ }
    return "check_email";
  } catch {
    return "unavailable";
  }
}

export type TokenResult = { result: "confirmed" | "unsubscribed"; slug: string } | { result: "invalid" | "unavailable" };

export async function applySubscriptionToken(kind: "confirm" | "unsubscribe", token: unknown, now = new Date()): Promise<TokenResult> {
  const secret = supportTokenSecret();
  if (!secret) return { result: "unavailable" };
  const claims = verifyPageToken(secret, kind, token, now);
  if (!claims) return { result: "invalid" };
  try {
    const page = await prisma.watchStatusPage.findUnique({ where: { id: claims.pageId }, select: { id: true, slug: true, organizationId: true } });
    if (!page) return { result: "invalid" };
    const key = { pageId_email: { pageId: page.id, email: claims.email } };
    if (kind === "confirm") {
      await prisma.watchPageSubscriber.upsert({ where: key, create: { organizationId: page.organizationId, pageId: page.id, email: claims.email, confirmedAt: now }, update: { confirmedAt: now, unsubscribedAt: null } });
      return { result: "confirmed", slug: page.slug };
    }
    await prisma.watchPageSubscriber.updateMany({ where: { pageId: page.id, email: claims.email }, data: { unsubscribedAt: now } });
    return { result: "unsubscribed", slug: page.slug };
  } catch {
    return { result: "unavailable" };
  }
}
