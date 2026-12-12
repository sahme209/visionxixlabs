import "server-only";
/**
 * V19 Watch outages, stored and delivered. Composes watchOutages.ts (pure) with Prisma and the shared alert
 * delivery (email to owners and admins, Slack incoming webhook, signed webhook). Every entry point the check
 * run calls is best-effort: an alert that cannot be stored or delivered never stops a check run.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { deliverAlert, type AlertDestinations } from "@/lib/hosting/hostingAlertsStore";
import { destinationHint } from "@/lib/hosting/hostingAlerts";
import { AFTER_FAILURES_DEFAULT, MUTE_MINUTES, muted, outageStep, renderOutage, uptimePercent, validateAlertSettings, type AlertSettingsError, type OutageMessageInput } from "./watchOutages";

const DAY = 86_400_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const USER_AGENT = "V19-Watch-Alerts";
type Ctx = { organizationId: string; userId: string };
type SealedKey = "slackUrl" | "webhookUrl" | "webhookSecret";

/** Bound to the workspace and the exact setting, so a copied value never opens as another workspace's or setting's. */
const context = (organizationId: string, key: SealedKey) => `watch_alerts:${organizationId}:${key}`;
const seal = (organizationId: string, key: SealedKey, value: string) => encryptSecretValue(organizationId, value, context(organizationId, key));
async function open(organizationId: string, key: SealedKey, stored: string | null): Promise<string | null> {
  if (!stored) return null;
  try { return await decryptSecretValue(organizationId, stored, context(organizationId, key)); } catch { return null; }
}

function origin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}
function hostOf(url: string): string { try { return new URL(url).hostname; } catch { return "the address"; } }

async function audit(organizationId: string, actorUserId: string | null, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>, outcome?: "success" | "error") {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "watch_service", subjectId, summary, actorUserId, ...(outcome ? { outcome } : {}), ...(detailJson ? { detailJson } : {}) }); } catch { /* best-effort */ }
}

/** Delivers, and says so when email is on but no owner or admin has a verified address (otherwise it would read as "no destination"). */
async function tell(organizationId: string, settings: AlertDestinations, message: Parameters<typeof deliverAlert>[2]): Promise<string[]> {
  const out = await deliverAlert(organizationId, settings, message, USER_AGENT);
  if (settings.email && !out.some((d) => d.startsWith("email"))) out.unshift("email:0");
  return out;
}

// ---------- settings ----------

interface PlainSettings extends AlertDestinations { afterFailures: number }

/** Settings with destinations opened, for delivery only. A workspace that never saved any gets email on, after 2 failures. */
async function plainSettings(organizationId: string): Promise<PlainSettings> {
  const row = await prisma.watchAlertSettings.findUnique({ where: { organizationId } });
  if (!row) return { email: true, slackUrl: null, webhookUrl: null, webhookSecret: null, afterFailures: AFTER_FAILURES_DEFAULT };
  const [slackUrl, webhookUrl, webhookSecret] = await Promise.all([open(organizationId, "slackUrl", row.slackUrl), open(organizationId, "webhookUrl", row.webhookUrl), open(organizationId, "webhookSecret", row.webhookSecret)]);
  return { email: row.email, slackUrl, webhookUrl, webhookSecret, afterFailures: row.afterFailures };
}

/** What the cockpit may see: no URLs or secrets, only hints. */
export async function alertSettingsView(organizationId: string) {
  const s = await plainSettings(organizationId);
  return { email: s.email, slack: destinationHint(s.slackUrl), webhook: destinationHint(s.webhookUrl), afterFailures: s.afterFailures };
}

/** Saves the alert form. A new webhook address gets a new signing secret, returned once and never again. */
export async function saveAlertSettings(ctx: Ctx, raw: Record<string, unknown>): Promise<{ ok: true; webhookSecret?: string } | { ok: false; error: AlertSettingsError }> {
  const v = validateAlertSettings(raw);
  if (!v.ok) return v;
  const current = await prisma.watchAlertSettings.findUnique({ where: { organizationId: ctx.organizationId } });
  const data: { email: boolean; afterFailures: number; slackUrl?: string | null; webhookUrl?: string | null; webhookSecret?: string | null } = { email: v.value.email, afterFailures: v.value.afterFailures };
  if (v.value.slackUrl !== undefined) data.slackUrl = v.value.slackUrl ? await seal(ctx.organizationId, "slackUrl", v.value.slackUrl) : null;
  let webhookSecret: string | undefined;
  if (v.value.webhookUrl !== undefined) {
    if (!v.value.webhookUrl) { data.webhookUrl = null; data.webhookSecret = null; }
    else {
      const before = await open(ctx.organizationId, "webhookUrl", current?.webhookUrl ?? null);
      data.webhookUrl = await seal(ctx.organizationId, "webhookUrl", v.value.webhookUrl);
      if (before !== v.value.webhookUrl || !current?.webhookSecret) {
        webhookSecret = `whsec_${randomBytes(24).toString("base64url")}`;
        data.webhookSecret = await seal(ctx.organizationId, "webhookSecret", webhookSecret);
      }
    }
  }
  await prisma.watchAlertSettings.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, ...data }, update: data });
  // Field names only: addresses and the secret never reach the audit log.
  await audit(ctx.organizationId, ctx.userId, "watch.alerts_updated", ctx.organizationId, `Changed V19 Watch alerts: email ${v.value.email ? "on" : "off"}, a check is down after ${v.value.afterFailures} failed ${v.value.afterFailures === 1 ? "run" : "runs"} in a row`, { fields: Object.keys(raw).filter((k) => k !== "action").sort() });
  return { ok: true, ...(webhookSecret ? { webhookSecret } : {}) };
}

/** Sends a test through every destination that is set, and says which ones took it. */
export async function sendTestAlert(ctx: Ctx, now = new Date()): Promise<{ ok: true; delivered: string[] } | { ok: false; error: "no_destination" }> {
  const s = await plainSettings(ctx.organizationId);
  if (!s.email && !s.slackUrl && !(s.webhookUrl && s.webhookSecret)) return { ok: false, error: "no_destination" };
  const message = renderOutage({ id: `test_${now.getTime()}`, state: "test", service: "Your service", environment: "production", check: "Your check", host: "example.com", failure: null, statusCode: null, failedRuns: 0, startedAt: now, resolvedAt: null, commitSha: null, url: `${origin()}/control/watch`, at: now });
  const delivered = await tell(ctx.organizationId, s, message);
  await audit(ctx.organizationId, ctx.userId, "watch.alert_test_sent", ctx.organizationId, "Sent a V19 Watch test alert", { delivered });
  return { ok: true, delivered };
}

/** Quiet a service's outage alerts for planned work (60, 240 or 1440 minutes), or turn them back on (0). Outages are still recorded. */
export async function muteService(ctx: Ctx, serviceId: string, minutes: number, now = new Date()): Promise<{ ok: true; alertsMutedUntil: Date | null } | { ok: false; error: "not_found" | "invalid_payload" }> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  if (!(MUTE_MINUTES as readonly number[]).includes(minutes)) return { ok: false, error: "invalid_payload" };
  const until = minutes ? new Date(now.getTime() + minutes * 60_000) : null;
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { name: true } });
  if (!service) return { ok: false, error: "not_found" };
  if (until) await prisma.watchAlertMute.upsert({ where: { serviceId }, create: { serviceId, organizationId: ctx.organizationId, until }, update: { until } });
  else await prisma.watchAlertMute.deleteMany({ where: { serviceId, organizationId: ctx.organizationId } });
  await audit(ctx.organizationId, ctx.userId, "watch.alerts_muted", serviceId, minutes ? `Muted V19 Watch alerts for ${service.name} for ${minutes >= 1440 ? "a day" : `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`}` : `Turned V19 Watch alerts for ${service.name} back on`, { minutes });
  return { ok: true, alertsMutedUntil: until };
}

/**
 * Deliver another Watch alert (heartbeats) through the workspace's destinations, respecting the service's mute.
 * Returns where it went ("muted" when quiet, "failed" when delivery threw). Never throws.
 */
export async function deliverWatchMessage(organizationId: string, serviceId: string, message: Parameters<typeof deliverAlert>[2], now = new Date()): Promise<string[]> {
  try {
    const [settings, mute] = await Promise.all([plainSettings(organizationId), prisma.watchAlertMute.findUnique({ where: { serviceId }, select: { until: true } }).catch(() => null)]);
    if (muted(mute?.until, now)) return ["muted"];
    return await tell(organizationId, settings, message);
  } catch { return ["failed"]; }
}

// ---------- opening and closing ----------

interface CheckRow { id: string; organizationId: string; serviceId: string; name: string; url: string }
interface ServiceRow { id: string; organizationId: string; name: string; environmentId: string }

async function announce(outage: { id: string; checkName: string; failure: string | null; statusCode: number | null; failedRuns: number; startedAt: Date; resolvedAt: Date | null; executionId: string | null }, check: CheckRow, service: ServiceRow, state: "down" | "recovered", now: Date) {
  const [environment, execution, settings, mute] = await Promise.all([
    prisma.environment.findFirst({ where: { id: service.environmentId, organizationId: service.organizationId }, select: { name: true } }).catch(() => null),
    outage.executionId ? prisma.deploymentExecution.findFirst({ where: { id: outage.executionId, organizationId: service.organizationId }, select: { sourceCommitSha: true } }).catch(() => null) : null,
    plainSettings(service.organizationId),
    prisma.watchAlertMute.findUnique({ where: { serviceId: service.id }, select: { until: true } }).catch(() => null),
  ]);
  const input: OutageMessageInput = {
    id: outage.id, state, service: service.name, environment: environment?.name ?? "an environment", check: outage.checkName, host: hostOf(check.url),
    failure: outage.failure, statusCode: outage.statusCode, failedRuns: outage.failedRuns, startedAt: outage.startedAt, resolvedAt: outage.resolvedAt,
    commitSha: execution?.sourceCommitSha ?? null, url: `${origin()}/control/watch#watch-${service.id}`, at: now,
  };
  const message = renderOutage(input);
  // A muted service still records its outage, marked "muted". Whether each end alerts depends on the mute at that moment.
  const quiet = muted(mute?.until, now);
  const delivered = quiet ? ["muted"] : await tell(service.organizationId, settings, message).catch(() => ["failed"]);
  await prisma.watchOutage.update({ where: { id: outage.id }, data: { delivered: { push: delivered.map((d) => (state === "recovered" ? `resolved:${d}` : d)) } } }).catch(() => undefined);
  try {
    await dispatchWebhookEvent({ organizationId: service.organizationId, eventKind: state === "down" ? "watch.check_down" : "watch.check_recovered", fireImmediately: true, data: message.webhook });
  } catch { /* best-effort */ }
  await audit(service.organizationId, null, state === "down" ? "watch.check_down" : "watch.check_recovered", service.id, message.subject, { outageId: outage.id, checkId: check.id, failure: outage.failure, statusCode: outage.statusCode, delivered }, state === "down" ? "error" : "success");
}

/**
 * After a run of a check was stored: open an outage once it failed enough times in a row, close it at the first
 * good run. Never throws.
 */
export async function trackOutage(check: CheckRow, service: ServiceRow, executionId: string | null, now = new Date()): Promise<"opened" | "resolved" | "none"> {
  try {
    const settings = await prisma.watchAlertSettings.findUnique({ where: { organizationId: check.organizationId }, select: { afterFailures: true } });
    const afterFailures = settings?.afterFailures ?? AFTER_FAILURES_DEFAULT;
    const [openOutage, recent] = await Promise.all([
      prisma.watchOutage.findFirst({ where: { checkId: check.id, resolvedAt: null } }),
      prisma.watchSample.findMany({ where: { checkId: check.id }, orderBy: { at: "desc" }, take: 5, select: { at: true, ok: true, failure: true, statusCode: true } }),
    ]);
    const step = outageStep({ hasOpen: Boolean(openOutage), recentOk: recent.map((r) => r.ok), afterFailures });
    if (step === "none") {
      if (openOutage && recent[0] && !recent[0].ok) await prisma.watchOutage.update({ where: { id: openOutage.id }, data: { failedRuns: { increment: 1 } } });
      return "none";
    }
    if (step === "open") {
      const streak = recent.slice(0, afterFailures);
      const first = streak[streak.length - 1]!;
      // The partial unique index (one open outage per check) makes an overlapping run's create fail: that run stays quiet.
      const created = await prisma.watchOutage.create({ data: { organizationId: check.organizationId, serviceId: service.id, checkId: check.id, checkName: check.name, startedAt: first.at, failure: recent[0]!.failure, statusCode: recent[0]!.statusCode, failedRuns: streak.length, executionId } }).catch(() => null);
      if (!created) return "none";
      await announce(created, check, service, "down", now);
      return "opened";
    }
    const moved = await prisma.watchOutage.updateMany({ where: { id: openOutage!.id, resolvedAt: null }, data: { resolvedAt: recent[0]!.at, closedBy: "recovered" } });
    if (moved.count !== 1) return "none";
    await announce({ ...openOutage!, resolvedAt: recent[0]!.at }, check, service, "recovered", now);
    return "resolved";
  } catch { return "none"; }
}

/** Close outages whose check was deleted or paused: nothing will ever run to close them. No alert: a person did it. */
export async function closeOrphanOutages(now = new Date()): Promise<number> {
  try {
    const open = await prisma.watchOutage.findMany({ where: { resolvedAt: null }, select: { id: true, checkId: true }, take: 500 });
    if (!open.length) return 0;
    const live = new Set((await prisma.watchCheck.findMany({ where: { id: { in: open.map((o) => o.checkId) }, enabled: true }, select: { id: true } })).map((c) => c.id));
    const gone = open.filter((o) => !live.has(o.checkId)).map((o) => o.id);
    if (!gone.length) return 0;
    return (await prisma.watchOutage.updateMany({ where: { id: { in: gone }, resolvedAt: null }, data: { resolvedAt: now, closedBy: "check_removed" } })).count;
  } catch { return 0; }
}

// ---------- reading ----------

/**
 * For the board: alert settings (hints only), outages of the last 30 days, muted services and 30-day uptime per check.
 * Null when it cannot be read (for example before the migration is applied): the board says so and everything else keeps working.
 */
export async function outageOverview(organizationId: string, now = new Date()) {
  try { return await readOutageOverview(organizationId, now); } catch { return null; }
}

async function readOutageOverview(organizationId: string, now: Date) {
  const since = new Date(now.getTime() - 30 * DAY);
  const [alerts, outages, runs, failed, mutes] = await Promise.all([
    alertSettingsView(organizationId),
    prisma.watchOutage.findMany({ where: { organizationId, OR: [{ resolvedAt: null }, { startedAt: { gte: since } }] }, orderBy: { startedAt: "desc" }, take: 50 }),
    prisma.watchSample.groupBy({ by: ["checkId"], where: { organizationId, at: { gte: since } }, _count: { _all: true } }),
    prisma.watchSample.groupBy({ by: ["checkId"], where: { organizationId, at: { gte: since }, ok: false }, _count: { _all: true } }),
    prisma.watchAlertMute.findMany({ where: { organizationId, until: { gt: now } }, select: { serviceId: true, until: true } }),
  ]);
  const failedBy = new Map(failed.map((f) => [f.checkId, f._count._all]));
  return {
    alerts,
    mutedUntil: Object.fromEntries(mutes.map((m) => [m.serviceId, m.until])) as Record<string, Date>,
    outages: outages.map((o) => ({ id: o.id, serviceId: o.serviceId, checkId: o.checkId, checkName: o.checkName, startedAt: o.startedAt, resolvedAt: o.resolvedAt, failure: o.failure, statusCode: o.statusCode, failedRuns: o.failedRuns, delivered: o.delivered, closedBy: o.closedBy })),
    uptime: Object.fromEntries(runs.map((r) => [r.checkId, { runs: r._count._all, failed: failedBy.get(r.checkId) ?? 0, percent: uptimePercent(r._count._all, failedBy.get(r.checkId) ?? 0) }])) as Record<string, { runs: number; failed: number; percent: number | null }>,
  };
}
