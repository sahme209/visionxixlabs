import "server-only";
/**
 * V19 Hosting alerts, stored and delivered. Composes hostingAlerts.ts (pure) with Prisma, Resend, Slack incoming
 * webhooks and signed generic webhooks. Every entry point is best-effort: an alert that cannot be delivered never
 * blocks the agent report that raised it.
 */
import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { openHostingDestination, sealHostingDestination } from "@/lib/hosting/hostingDestinationSecret";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  applyAlertInput, deployLiveSummary, failingJobs, jobFailedSummary, jobMissedSummary, missedJobs, destinationHint, environmentWatched, evaluateSamples, isPrivateAddress, NOTICE_QUIET_MS, renderAlert, ruleEnabled, storedSettingsOf,
  webhookUrlOk, WINDOW_SAMPLES, type AlertKind, type AlertState, type RenderedAlert, type StoredAlertSettings,
} from "@/lib/hosting/hostingAlerts";
import { resendSendOptions } from "@/lib/email/resendSend";
import { jobsOf } from "@/lib/hosting/hostingOps";
import { diskLevel, diskLowSummary, diskOkSummary, type ServerStorage } from "@/lib/hosting/hostingStorage";

const MAX_EMAILS = 20;
const SEND_TIMEOUT_MS = 5000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function origin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

/** Settings with destinations decrypted, for delivery only. */
async function plainSettings(organizationId: string, appId: string, raw: unknown): Promise<StoredAlertSettings> {
  const s = storedSettingsOf(raw);
  const open = (key: "slackUrl" | "webhookUrl" | "webhookSecret") => openHostingDestination(organizationId, appId, "alerts", key, s[key]);
  const [slackUrl, webhookUrl, webhookSecret] = await Promise.all([open("slackUrl"), open("webhookUrl"), open("webhookSecret")]);
  return { ...s, slackUrl, webhookUrl, webhookSecret };
}

/** What the cockpit may see: no URLs or secrets, only hints. */
export async function alertSettingsView(organizationId: string, appId: string, raw: unknown) {
  const s = await plainSettings(organizationId, appId, raw);
  return { email: s.email, environments: s.environments, rules: s.rules, slack: destinationHint(s.slackUrl), webhook: destinationHint(s.webhookUrl) };
}

// ---------- delivery ----------

type Delivery = (to: { email?: string; slackUrl?: string; webhookUrl?: string; webhookSecret?: string; userAgent?: string }, message: RenderedAlert) => Promise<boolean>;

async function withTimeout(url: string, init: RequestInit): Promise<boolean> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, redirect: "manual", signal: ctrl.signal });
    return res.status >= 200 && res.status < 300;
  } catch { return false; } finally { clearTimeout(t); }
}

/** A webhook host must resolve only to public addresses (checked at send time, not just when saved). */
export async function publicHost(url: string): Promise<boolean> {
  if (!webhookUrlOk(url)) return false;
  try {
    const addrs = await lookup(new URL(url).hostname, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
  } catch { return false; }
}

const send: Delivery = async (to, message) => {
  if (to.email) {
    const key = process.env.RESEND_API_KEY;
    if (!key?.startsWith("re_")) return false;
    const r = await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: to.email, subject: message.subject, text: message.text, html: message.html }, resendSendOptions()).catch(() => null);
    return Boolean(r && !r.error);
  }
  if (to.slackUrl) return withTimeout(to.slackUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message.slack) });
  if (to.webhookUrl && to.webhookSecret) {
    if (!(await publicHost(to.webhookUrl))) return false;
    const body = JSON.stringify(message.webhook);
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = createHmac("sha256", to.webhookSecret).update(`${ts}.${body}`).digest("hex");
    return withTimeout(to.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": to.userAgent ?? "V19-Hosting-Alerts", "X-V19-Timestamp": ts, "X-V19-Signature": `sha256=${sig}` }, body });
  }
  return false;
};

let deliveryOverride: Delivery | null = null;
/** Tests replace the network with a recorder. */
export function _setAlertDelivery(fn: Delivery | null): void { deliveryOverride = fn; }

async function adminEmails(organizationId: string): Promise<string[]> {
  const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } }, select: { userId: true }, take: 100 });
  if (!members.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) }, emailVerifiedAt: { not: null } }, select: { email: true }, take: MAX_EMAILS });
  return users.map((u) => u.email).filter(Boolean);
}

/** Destinations an alert goes to. V19 Watch outage alerts use the same delivery (email to owners and admins, Slack, signed webhook). */
export type AlertDestinations = Pick<StoredAlertSettings, "email" | "slackUrl" | "webhookUrl" | "webhookSecret">;

export async function deliverAlert(organizationId: string, settings: AlertDestinations, message: RenderedAlert, userAgent?: string): Promise<string[]> {
  const out: string[] = [];
  const fn = deliveryOverride ?? send;
  if (settings.email) {
    const emails = await adminEmails(organizationId).catch(() => []);
    let ok = 0;
    for (const email of emails) if (await fn({ email }, message).catch(() => false)) ok++;
    if (emails.length) out.push(ok === emails.length ? `email:${ok}` : `email:${ok}/${emails.length}`);
  }
  if (settings.slackUrl) out.push((await fn({ slackUrl: settings.slackUrl }, message).catch(() => false)) ? "slack" : "slack:failed");
  if (settings.webhookUrl && settings.webhookSecret) out.push((await fn({ webhookUrl: settings.webhookUrl, webhookSecret: settings.webhookSecret, ...(userAgent ? { userAgent } : {}) }, message).catch(() => false)) ? "webhook" : "webhook:failed");
  return out;
}

// ---------- raising and resolving ----------

interface Scope { organizationId: string; appId: string; appName: string; targetId: string | null; slot: string; environmentName: string; settings: StoredAlertSettings }

async function scopeFor(organizationId: string, serverId: string, slot: string): Promise<Scope | null> {
  // Previews do not alert: only an app's environments (targets) do.
  const target = await prisma.hostingTarget.findFirst({ where: { organizationId, serverId, slot, appId: { not: null } }, select: { id: true, appId: true, environmentId: true } });
  if (!target?.appId) return null;
  const [app, env] = await Promise.all([
    prisma.hostingApp.findFirst({ where: { id: target.appId, organizationId }, select: { id: true, name: true, alerts: true } }),
    prisma.environment.findFirst({ where: { id: target.environmentId, organizationId }, select: { name: true, tier: true } }),
  ]);
  if (!app) return null;
  const settings = await plainSettings(organizationId, app.id, app.alerts);
  if (!environmentWatched(settings.environments, String(env?.tier ?? "dev"))) return null;
  return { organizationId, appId: app.id, appName: app.name, targetId: target.id, slot, environmentName: env?.name ?? "An environment", settings };
}

const appUrl = (appId: string, rolloutId?: string, kind?: AlertKind) => `${origin()}/control/hosting/apps/${appId}?${rolloutId ? `tab=deployments&rollout=${encodeURIComponent(rolloutId)}` : kind === "new_error" ? "tab=logs&logs=errors" : kind === "usage_limit" ? "tab=usage" : kind === "job_failed" || kind === "job_missed" ? "tab=jobs" : kind === "disk_low" ? "tab=settings" : "tab=observability"}`;

async function announce(scope: Scope, alert: { id: string; kind: AlertKind; startedAt: Date }, state: AlertState, summary: string, rolloutId?: string) {
  const message = renderAlert({ id: alert.id, kind: alert.kind, state, appName: scope.appName, environmentName: scope.environmentName, summary, url: appUrl(scope.appId, rolloutId, alert.kind), at: new Date() });
  const delivered = await deliverAlert(scope.organizationId, scope.settings, message);
  await prisma.hostingAlert.update({ where: { id: alert.id }, data: { delivered: { push: delivered.map((d) => (state === "resolved" ? `resolved:${d}` : d)) } } }).catch(() => undefined);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: scope.organizationId, kind: `hosting.alert_${state}`, subjectKind: "hosting_app", subjectId: scope.appId, outcome: state === "resolved" ? "success" : "error",
    summary: `${scope.appName} ${scope.environmentName}: ${summary}`, actorUserId: null, detailJson: { alertId: alert.id, kind: alert.kind, delivered },
  }).catch(() => undefined);
}

async function fire(scope: Scope, kind: AlertKind, summary: string, now: Date) {
  // One open alert per environment and kind; the partial uniqueness lives here, guarded by the state check.
  const open = await prisma.hostingAlert.findFirst({ where: { appId: scope.appId, slot: scope.slot, kind, state: "firing" }, select: { id: true } });
  if (open) return;
  const alert = await prisma.hostingAlert.create({ data: { organizationId: scope.organizationId, appId: scope.appId, targetId: scope.targetId, slot: scope.slot, kind, state: "firing", summary, startedAt: now } });
  await announce(scope, { id: alert.id, kind, startedAt: alert.startedAt }, "firing", summary);
}

async function resolve(scope: Scope, kind: AlertKind, summary: string, now: Date) {
  const open = await prisma.hostingAlert.findFirst({ where: { appId: scope.appId, slot: scope.slot, kind, state: "firing" } });
  if (!open) return;
  const moved = await prisma.hostingAlert.updateMany({ where: { id: open.id, state: "firing" }, data: { state: "resolved", resolvedAt: now, resolvedSummary: summary } });
  if (moved.count === 1) await announce(scope, { id: open.id, kind, startedAt: open.startedAt }, "resolved", summary);
}

async function notice(scope: Scope, kind: AlertKind, summary: string, now: Date, rolloutId?: string) {
  if (!ruleEnabled(scope.settings.rules, kind)) return;
  // Each rolled-back release is its own event (one per deploy at most), so only repeated notices are kept quiet.
  const recent = kind === "canary_rolled_back" ? null : await prisma.hostingAlert.findFirst({ where: { appId: scope.appId, slot: scope.slot, kind, startedAt: { gt: new Date(now.getTime() - NOTICE_QUIET_MS) } }, select: { id: true } });
  if (recent) return;
  const alert = await prisma.hostingAlert.create({ data: { organizationId: scope.organizationId, appId: scope.appId, targetId: scope.targetId, slot: scope.slot, kind, state: "notice", summary, startedAt: now, resolvedAt: now } });
  await announce(scope, { id: alert.id, kind, startedAt: alert.startedAt }, "notice", summary, rolloutId);
}

/** After an agent report stored traffic: judge each environment's last 5 minutes. */
export async function alertOnTraffic(organizationId: string, serverId: string, slots: string[], now = new Date()): Promise<void> {
  for (const slot of [...new Set(slots)]) {
    try {
      const scope = await scopeFor(organizationId, serverId, slot);
      if (!scope) continue;
      const [samples, openRows] = await Promise.all([
        prisma.hostingSlotSample.findMany({ where: { organizationId, serverId, slot, at: { gt: new Date(now.getTime() - 6 * 60_000) } }, orderBy: { at: "desc" }, take: WINDOW_SAMPLES, select: { requests: true, status5xx: true, p95Ms: true, probeOk: true } }),
        prisma.hostingAlert.findMany({ where: { appId: scope.appId, slot, state: "firing" }, select: { kind: true } }),
      ]);
      const result = evaluateSamples(samples.reverse(), scope.settings.rules, new Set(openRows.map((r) => r.kind as AlertKind)));
      for (const f of result.fire) await fire(scope, f.kind, f.summary, now);
      for (const r of result.resolve) await resolve(scope, r.kind, r.summary, now);
    } catch { /* best-effort */ }
  }
}

/**
 * After a server sent its disk use: "Disk space is running low" fires once per app with an environment on that
 * server (on its first environment there that the app's alerts watch), when the disk is 90% full or has under 2 GB free, and resolves under 85%
 * with 3 GB free (hostingStorage.ts). It names what uses the space and never deletes anything.
 */
export async function alertOnServerDisk(organizationId: string, server: { id: string; name: string }, disk: { usedMb: number; totalMb: number }, storage: ServerStorage | null, now = new Date()): Promise<void> {
  try {
    const level = diskLevel(disk.usedMb, disk.totalMb);
    if (!level || level === "between") return;
    const targets = await prisma.hostingTarget.findMany({ where: { organizationId, serverId: server.id, appId: { not: null } }, orderBy: { createdAt: "asc" }, select: { slot: true, appId: true } });
    const slotsByApp = new Map<string, string[]>();
    for (const t of targets) if (t.appId) slotsByApp.set(t.appId, [...(slotsByApp.get(t.appId) ?? []), t.slot]);
    if (level === "ok") {
      const open = await prisma.hostingAlert.findMany({ where: { organizationId, kind: "disk_low", state: "firing", slot: { in: targets.map((t) => t.slot) } }, select: { slot: true } });
      for (const o of open) {
        const scope = await scopeFor(organizationId, server.id, o.slot);
        if (scope) await resolve(scope, "disk_low", diskOkSummary(server.name, disk.usedMb, disk.totalMb), now);
      }
      return;
    }
    // One alert per app: on its first environment on this server that the app's alerts watch.
    for (const slots of slotsByApp.values()) {
      for (const slot of slots) {
        const scope = await scopeFor(organizationId, server.id, slot);
        if (!scope) continue;
        const already = await prisma.hostingAlert.findFirst({ where: { appId: scope.appId, kind: "disk_low", state: "firing", slot: { in: slots } }, select: { id: true } });
        if (!already && ruleEnabled(scope.settings.rules, "disk_low")) await fire(scope, "disk_low", diskLowSummary(server.name, disk.usedMb, disk.totalMb, storage), now);
        break;
      }
    }
  } catch { /* best-effort */ }
}

/** A runtime event from the agent (crash, out of memory). */
export async function alertOnEvent(organizationId: string, serverId: string, slot: string, kind: "crashed" | "out_of_memory", detail: string, now = new Date()): Promise<void> {
  try {
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope) return;
    await notice(scope, kind, kind === "crashed" ? `A copy stopped unexpectedly and was restarted. ${detail}`.trim() : `A copy went over its memory limit and was restarted. ${detail}`.trim(), now);
  } catch { /* best-effort */ }
}

/** A release (not a preview) to an environment failed. */
export async function alertOnFailedDeploy(organizationId: string, serverId: string, slot: string, commitSha: string, reason: string | null, now = new Date(), rolloutId?: string): Promise<void> {
  try {
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope) return;
    await notice(scope, "deploy_failed", `Commit ${commitSha.slice(0, 7)} did not go live${reason ? `: ${reason}` : "."} The previous version keeps serving.`, now, rolloutId);
  } catch { /* best-effort */ }
}

/**
 * A release went live and serves all traffic (rule deploySucceeded, off by default). Each release is its own
 * event, so it is never kept quiet by an earlier one. Callers call it once per rollout (after the status move that
 * only one report can make); a gradual rollout tells this once, when it is promoted.
 */
export async function alertOnLiveDeploy(organizationId: string, serverId: string, slot: string, rollout: { id: string; commitSha: string; branch: string | null; executionId: string | null }, gradual: boolean, now = new Date()): Promise<void> {
  try {
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope || !ruleEnabled(scope.settings.rules, "deploy_succeeded")) return;
    const execution = rollout.executionId ? await prisma.deploymentExecution.findFirst({ where: { id: rollout.executionId, organizationId }, select: { rollbackOfExecutionId: true } }).catch(() => null) : null;
    const summary = deployLiveSummary({ commitSha: rollout.commitSha, branch: rollout.branch, gradual, rollback: Boolean(execution?.rollbackOfExecutionId) });
    const alert = await prisma.hostingAlert.create({ data: { organizationId, appId: scope.appId, targetId: scope.targetId, slot, kind: "deploy_succeeded", state: "notice", summary, startedAt: now, resolvedAt: now } });
    await announce(scope, { id: alert.id, kind: "deploy_succeeded", startedAt: alert.startedAt }, "notice", summary, rollout.id);
  } catch { /* best-effort */ }
}

/**
 * A job run in an environment finished (rule jobFailed, on by default). A failure fires one alert per environment
 * (later failures while it is open add nothing); it resolves once the latest finished run of every job there
 * succeeded. Runs of the last 14 days count; a job removed since then stops counting after that.
 */
export async function alertOnJobRun(organizationId: string, serverId: string, slot: string, run: { name: string; status: string; exitCode: number | null; trigger: string }, now = new Date()): Promise<void> {
  try {
    if (run.status !== "failed" && run.status !== "succeeded") return;
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope || !ruleEnabled(scope.settings.rules, "job_failed")) return;
    if (run.status === "failed") { await fire(scope, "job_failed", jobFailedSummary(run), now); return; }
    const runs = await prisma.hostingJobRun.findMany({
      where: { organizationId, appId: scope.appId, slot, finishedAt: { gt: new Date(now.getTime() - 14 * 86_400_000) }, status: { in: ["failed", "succeeded"] } },
      orderBy: { finishedAt: "desc" }, take: 500, select: { name: true, status: true, finishedAt: true },
    });
    if (!failingJobs(runs).length) await resolve(scope, "job_failed", `Job ${run.name} succeeded and every job's latest run succeeds again.`, now);
  } catch { /* best-effort */ }
}

/**
 * Every 5 minutes (/api/cron/hosting-checks): for each app whose scheduled jobs run in an environment (rule jobMissed,
 * on by default), fires one alert per environment when a job's latest due run did not start within 10 minutes, and
 * resolves it once every job started on time again. A run due before the app's last save is never judged.
 * Returns how many apps were looked at and how many have a missed job now.
 */
export async function checkMissedJobs(now = new Date()): Promise<{ looked: number; missed: number }> {
  let looked = 0, missed = 0;
  const apps = await prisma.hostingApp.findMany({ select: { id: true, organizationId: true, jobs: true, updatedAt: true }, orderBy: { id: "asc" }, take: 2000 });
  for (const app of apps) {
    try {
      const jobs = jobsOf(app.jobs);
      if (!jobs.length) continue;
      const target = await prisma.hostingTarget.findFirst({ where: { organizationId: app.organizationId, appId: app.id, runJobs: true }, select: { serverId: true, slot: true } });
      if (!target) continue;
      const scope = await scopeFor(app.organizationId, target.serverId, target.slot);
      if (!scope || !ruleEnabled(scope.settings.rules, "job_missed")) continue;
      looked += 1;
      const starts = await prisma.hostingJobRun.groupBy({
        by: ["name"], where: { organizationId: app.organizationId, appId: app.id, trigger: "schedule", startedAt: { gt: new Date(now.getTime() - 9 * 86_400_000) } }, _max: { startedAt: true },
      });
      const last = new Map(starts.flatMap((g) => (g._max.startedAt ? [[g.name, g._max.startedAt] as [string, Date]] : [])));
      const late = missedJobs(jobs, last, now, app.updatedAt);
      if (late.length) {
        missed += 1;
        const server = await prisma.hostingServer.findFirst({ where: { id: target.serverId, organizationId: app.organizationId }, select: { lastSeenAt: true } });
        const silent = server?.lastSeenAt ? Math.floor((now.getTime() - server.lastSeenAt.getTime()) / 60_000) : null;
        await fire(scope, "job_missed", jobMissedSummary(late, silent), now);
      } else {
        await resolve(scope, "job_missed", "Every scheduled job started on time again.", now);
      }
    } catch { /* best-effort: one app never stops the others */ }
  }
  return { looked, missed };
}

/** V19 rolled a gradual rollout back on its own: the new version was worse than the live one. */
export async function alertOnCanaryRollback(organizationId: string, serverId: string, slot: string, commitSha: string, reason: string, now = new Date(), rolloutId?: string): Promise<void> {
  try {
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope) return;
    await notice(scope, "canary_rolled_back", `Commit ${commitSha.slice(0, 7)} was rolled back during its gradual rollout: ${reason}. All traffic is back on the live version.`, now, rolloutId);
  } catch { /* best-effort */ }
}

/** An error the app never printed before, or one marked resolved came back (hostingErrorGroupStore decides which). */
export async function alertOnNewError(organizationId: string, serverId: string, slot: string, summary: string, now = new Date()): Promise<void> {
  try {
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope) return;
    await notice(scope, "new_error", summary, now);
  } catch { /* best-effort */ }
}

/**
 * A release looks clearly worse than the one before it, half an hour after it went live. Told once per release:
 * any such notice for this environment since the release went live means it was already told.
 */
export async function alertOnWorseRelease(organizationId: string, serverId: string, slot: string, summary: string, liveFrom: Date, rolloutId: string, now = new Date()): Promise<void> {
  try {
    const scope = await scopeFor(organizationId, serverId, slot);
    if (!scope) return;
    const told = await prisma.hostingAlert.findFirst({ where: { appId: scope.appId, slot, kind: "release_worse", startedAt: { gte: liveFrom } }, select: { id: true } });
    if (told) return;
    await notice(scope, "release_worse", summary, now, rolloutId);
  } catch { /* best-effort */ }
}

/**
 * The app's monthly usage reached a step of its limit (hostingUsageLimitsStore decides which, once per step per
 * month). Usage is the whole app's, so it is told whatever the environments setting says, and kept on the app's
 * most production-like environment for the list.
 */
export async function alertOnUsageLimit(organizationId: string, appId: string, summary: string, now = new Date()): Promise<boolean> {
  try {
    const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true, name: true, alerts: true } });
    if (!app) return false;
    const targets = await prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { id: true, slot: true, environmentId: true }, orderBy: { createdAt: "asc" } });
    if (!targets.length) return false;
    const envs = await prisma.environment.findMany({ where: { id: { in: targets.map((t) => t.environmentId) }, organizationId }, select: { id: true, tier: true } });
    // Kept on the most production-like environment: production first, development last.
    const order = ["prod", "production", "preprod", "stage", "staging", "uat", "qa", "test", "dev"];
    const rank = (envId: string) => { const i = order.indexOf(String(envs.find((e) => e.id === envId)?.tier ?? "").toLowerCase()); return i < 0 ? order.length : i; };
    const t = [...targets].sort((a, b) => rank(a.environmentId) - rank(b.environmentId))[0]!;
    const scope: Scope = { organizationId, appId, appName: app.name, targetId: t.id, slot: t.slot, environmentName: "Usage", settings: await plainSettings(organizationId, app.id, app.alerts) };
    if (!ruleEnabled(scope.settings.rules, "usage_limit")) return false;
    const alert = await prisma.hostingAlert.create({ data: { organizationId, appId, targetId: t.id, slot: t.slot, kind: "usage_limit", state: "notice", summary, startedAt: now, resolvedAt: now } });
    await announce(scope, { id: alert.id, kind: "usage_limit", startedAt: alert.startedAt }, "notice", summary);
    return true;
  } catch { return false; }
}

// ---------- cockpit ----------

export async function recentAlerts(organizationId: string, appId: string) {
  const rows = await prisma.hostingAlert.findMany({ where: { organizationId, appId }, orderBy: { startedAt: "desc" }, take: 30 });
  return rows.map((r) => ({ id: r.id, kind: r.kind, state: r.state, slot: r.slot, targetId: r.targetId, summary: r.summary, resolvedSummary: r.resolvedSummary, startedAt: r.startedAt, resolvedAt: r.resolvedAt, delivered: r.delivered }));
}

type Ctx = { organizationId: string; userId: string };

export async function saveAlertSettings(ctx: Ctx, appId: string, raw: Record<string, unknown>): Promise<{ ok: true; webhookSecret?: string } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, alerts: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const current = await plainSettings(ctx.organizationId, app.id, app.alerts);
  const applied = applyAlertInput(current, raw);
  if (!applied.ok) return applied;
  const next = applied.settings;
  let secret: string | undefined;
  if (applied.newWebhookSecret) { secret = `v19whs_${randomBytes(24).toString("base64url")}`; next.webhookSecret = secret; }
  const stored = {
    ...next,
    slackUrl: next.slackUrl ? await sealHostingDestination(ctx.organizationId, app.id, "alerts", "slackUrl", next.slackUrl) : null,
    webhookUrl: next.webhookUrl ? await sealHostingDestination(ctx.organizationId, app.id, "alerts", "webhookUrl", next.webhookUrl) : null,
    webhookSecret: next.webhookSecret ? await sealHostingDestination(ctx.organizationId, app.id, "alerts", "webhookSecret", next.webhookSecret) : null,
  };
  await prisma.hostingApp.update({ where: { id: app.id }, data: { alerts: { ...stored, rules: { ...stored.rules } } as object } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.alerts_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Alert settings for ${app.name} changed`, detailJson: { email: next.email, slack: Boolean(next.slackUrl), webhook: Boolean(next.webhookUrl), environments: next.environments, rules: next.rules, newWebhookSecret: Boolean(secret) },
  }).catch(() => undefined);
  return secret ? { ok: true, webhookSecret: secret } : { ok: true };
}

/** Send a test message to every configured destination and say which worked. Nothing is stored as an alert. */
export async function sendTestAlert(ctx: Ctx, appId: string): Promise<{ ok: true; delivered: string[] } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, alerts: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const settings = await plainSettings(ctx.organizationId, app.id, app.alerts);
  if (!settings.email && !settings.slackUrl && !settings.webhookUrl) return { ok: false, error: "no_alert_destinations" };
  const message = renderAlert({ id: `test_${randomBytes(6).toString("hex")}`, kind: "down", state: "firing", appName: app.name, environmentName: "Production", summary: "This is a test alert from V19 Hosting. Nothing is wrong.", url: appUrl(app.id), at: new Date(), test: true });
  const delivered = await deliverAlert(ctx.organizationId, settings, message);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "hosting.alert_test", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId, summary: `Test alert for ${app.name}: ${delivered.join(", ") || "nothing delivered"}`, detailJson: { delivered } }).catch(() => undefined);
  return { ok: true, delivered };
}
