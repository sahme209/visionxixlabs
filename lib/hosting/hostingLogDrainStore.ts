import "server-only";
/**
 * Saving an app's log drain and forwarding log lines to it as servers send them in. The URL and signing secret are
 * encrypted at rest and never shown again; the cockpit sees a hint and whether the last delivery worked.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { openHostingDestination, sealHostingDestination } from "@/lib/hosting/hostingDestinationSecret";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { destinationHint } from "@/lib/hosting/hostingAlerts";
import { publicHost } from "@/lib/hosting/hostingAlertsStore";
import { applyDrainInput, DRAIN_MAX_LINES, drainBody, drainOf, drainSignature, drainView, type DrainLine, type DrainStream, type StoredDrain } from "@/lib/hosting/hostingLogDrain";
import type { LogBatch } from "@/lib/hosting/hostingPlatform";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SEND_TIMEOUT_MS = 4000;
type Ctx = { organizationId: string; userId: string };

async function plain(organizationId: string, appId: string, raw: unknown): Promise<StoredDrain> {
  const d = drainOf(raw);
  const [url, secret] = await Promise.all([openHostingDestination(organizationId, appId, "logDrain", "url", d.url), openHostingDestination(organizationId, appId, "logDrain", "secret", d.secret)]);
  return { ...d, url, secret };
}
async function stored(organizationId: string, appId: string, d: StoredDrain) {
  const [url, secret] = await Promise.all([
    d.url ? sealHostingDestination(organizationId, appId, "logDrain", "url", d.url) : null,
    d.secret ? sealHostingDestination(organizationId, appId, "logDrain", "secret", d.secret) : null,
  ]);
  return { ...d, url, secret, streams: [...d.streams] };
}

export async function logDrainView(organizationId: string, appId: string, raw: unknown) {
  return drainView(await plain(organizationId, appId, raw), destinationHint);
}

export async function saveLogDrain(ctx: Ctx, appId: string, raw: Record<string, unknown>): Promise<{ ok: true; secret?: string } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, logDrain: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const applied = applyDrainInput(await plain(ctx.organizationId, app.id, app.logDrain), raw);
  if (!applied.ok) return applied;
  const next = applied.drain;
  let secret: string | undefined;
  if (next.url && (applied.urlChanged || !next.secret)) { secret = `v19lds_${randomBytes(24).toString("base64url")}`; next.secret = secret; }
  if (!next.url) next.secret = null;
  await prisma.hostingApp.update({ where: { id: app.id }, data: { logDrain: await stored(ctx.organizationId, app.id, next) } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.log_drain_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: next.url ? `Log drain for ${app.name} sends ${next.streams.join(", ")} logs to ${destinationHint(next.url)}` : `Log drain for ${app.name} removed`,
    detailJson: { on: Boolean(next.url), streams: next.streams, newSecret: Boolean(secret) },
  }).catch(() => undefined);
  return secret ? { ok: true, secret } : { ok: true };
}

async function post(url: string, body: string, secret: string): Promise<{ ok: boolean; error: string | null }> {
  if (!(await publicHost(url))) return { ok: false, error: "The address does not resolve to a public server." };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "POST", redirect: "manual", signal: ctrl.signal, headers: { "Content-Type": "application/x-ndjson", "User-Agent": "v19-hosting-log-drain", "X-V19-Signature": drainSignature(body, secret) }, body });
    return res.status >= 200 && res.status < 300 ? { ok: true, error: null } : { ok: false, error: `The endpoint answered ${res.status}.` };
  } catch { return { ok: false, error: "No answer within 4 seconds." }; } finally { clearTimeout(t); }
}

/** Record the outcome only when it differs from the last one, so a working drain costs no extra writes. */
async function remember(appId: string, raw: unknown, result: { ok: boolean; error: string | null }, now: Date): Promise<void> {
  const d = drainOf(raw);
  if (d.lastOk === result.ok && d.lastError === result.error) return;
  await prisma.hostingApp.update({ where: { id: appId }, data: { logDrain: { ...d, streams: [...d.streams], lastOk: result.ok, lastError: result.error, lastAt: now.toISOString() } } }).catch(() => undefined);
}

export async function testLogDrain(ctx: Ctx, appId: string): Promise<{ ok: true; drainDelivered: boolean; drainError: string | null } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, slug: true, logDrain: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const d = await plain(ctx.organizationId, app.id, app.logDrain);
  if (!d.url || !d.secret) return { ok: false, error: "no_log_drain" };
  const now = new Date();
  const body = drainBody(app, [{ rolloutId: "test", stream: "app", text: "This is a test line from V19 Hosting.", slot: "test", environment: null, commitSha: "", kind: "test" }], now);
  const result = await post(d.url, body, d.secret);
  await remember(app.id, app.logDrain, result, now);
  return { ok: true, drainDelivered: result.ok, drainError: result.error };
}

/** Forward what a server just sent to each app's drain. Best-effort, bounded, never retried. */
export async function forwardLogs(organizationId: string, batches: LogBatch[], now = new Date()): Promise<void> {
  try {
    if (!batches.length) return;
    const rollouts = await prisma.hostingRollout.findMany({ where: { id: { in: [...new Set(batches.map((b) => b.rolloutId))] }, organizationId }, select: { id: true, appId: true, slot: true, kind: true, commitSha: true, environmentId: true } });
    const appIds = [...new Set(rollouts.map((r) => r.appId).filter((id): id is string => Boolean(id)))];
    if (!appIds.length) return;
    const apps = await prisma.hostingApp.findMany({ where: { id: { in: appIds }, organizationId }, select: { id: true, slug: true, logDrain: true } });
    if (!apps.length) return;
    const envIds = [...new Set(rollouts.map((r) => r.environmentId).filter((id): id is string => Boolean(id)))];
    const envs = new Map((envIds.length ? await prisma.environment.findMany({ where: { id: { in: envIds }, organizationId }, select: { id: true, slug: true } }) : []).map((e) => [e.id, e.slug]));
    const byId = new Map(rollouts.map((r) => [r.id, r]));
    await Promise.allSettled(apps.map(async (app) => {
      const d = await plain(organizationId, app.id, app.logDrain);
      if (!d.url || !d.secret) return;
      const lines: DrainLine[] = [];
      for (const b of batches) {
        const r = byId.get(b.rolloutId);
        if (!r || r.appId !== app.id || !d.streams.includes(b.stream as DrainStream)) continue;
        for (const text of b.lines) lines.push({ rolloutId: r.id, stream: b.stream as DrainStream, text, slot: r.slot, environment: r.environmentId ? (envs.get(r.environmentId) ?? null) : r.kind === "preview" ? "preview" : r.kind === "upload" ? "cli" : r.kind === "snapshot" ? "release-copy" : null, commitSha: r.commitSha, kind: r.kind });
      }
      if (!lines.length) return;
      const result = await post(d.url, drainBody(app, lines.slice(-DRAIN_MAX_LINES), now), d.secret);
      await remember(app.id, app.logDrain, result, now);
    }));
  } catch { /* best-effort */ }
}
