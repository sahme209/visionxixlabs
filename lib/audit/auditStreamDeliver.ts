import "server-only";

import { prisma } from "@/lib/db";
import { openAuditStreamToken } from "@/lib/audit/auditStreamToken";
import { checkWebhookDestination } from "@/lib/webhooks/selectDeliveriesForEvent";
import { mayDeliverTenantWebhook } from "@/lib/governance/intelligence/enrolledRefusal";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { workflowEventExportRow, type AuditExportRow } from "./auditExport";
import { afterCursorWhere, afterCursorWhereOn, mergeByCursorOrder, type AuditCursor } from "./auditLogCursor";
import { AUDIT_STREAM_BATCH, AUDIT_STREAM_SETTLE_MS, buildStreamRequest, buildSyslogBatch, classifyStreamFailure, elasticBulkAccepted, streamDue, syslogCheckUrl, type AuditStreamKind } from "./auditStream";
import { defaultSyslogDeps, sendSyslog, type SyslogDeps } from "./auditSyslogSend";
import { OBJECT_STREAM_KINDS, validateObjectConfig, type ObjectStreamKind } from "./auditObjectSink";
import { defaultObjectSinkDeps, sendAuditObject, type ObjectSinkDeps } from "./auditObjectSinkDeliver";

const TIMEOUT_MS = 10_000;
const MAX_BATCHES_PER_RUN = 4;
const MAX_STREAMS_PER_RUN = 200;
/** Streams delivered at once (each destination call gives up after 10 s). */
export const AUDIT_STREAM_CONCURRENCY = 5;
/** No new batch of streams starts after this long, so a run ends inside its 300 s limit. */
export const AUDIT_STREAM_BUDGET_MS = 200_000;
/** A run that crashed mid-send releases its claim after this long. */
const CLAIM_MS = 2 * 60_000;

/** Audit rows after the cursor and no newer than `until`, oldest first, from both audit stores. */
export async function readAuditRowsAfter(organizationId: string, cursor: AuditCursor, until: Date, limit: number): Promise<AuditExportRow[]> {
  const [secure, workflow] = await Promise.all([
    prisma.secureAuditRecord.findMany({
      where: { organizationId, AND: [afterCursorWhere(cursor, null), { occurredAt: { lte: until } }] },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }], take: limit,
      select: { id: true, occurredAt: true, action: true, outcome: true, actorKind: true, actorUserId: true, entityRef: true, correlationId: true, source: true, errorCode: true },
    }),
    prisma.auditEvent.findMany({
      where: { organizationId, AND: [afterCursorWhereOn("createdAt", cursor, null), { createdAt: { lte: until } }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit,
      select: { id: true, createdAt: true, kind: true, outcome: true, subjectKind: true, subjectId: true, actorUserId: true, correlationId: true },
    }),
  ]);
  return mergeByCursorOrder(secure as AuditExportRow[], workflow.map(workflowEventExportRow), limit);
}

async function send(req: { url: string; headers: Record<string, string>; body: string }, fetchImpl: typeof fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Never follow redirects: a public endpoint could bounce the token to an internal address.
    const res = await fetchImpl(req.url, { method: "POST", headers: req.headers, body: req.body, redirect: "manual", signal: controller.signal });
    const text = await res.text().catch(() => "");
    return { status: res.status, timedOut: false, networkError: false, text: text.slice(0, 2_000_000) };
  } catch (err) {
    return { status: null, timedOut: err instanceof Error && err.name === "AbortError", networkError: true, text: "" };
  } finally { clearTimeout(timer); }
}

/** The address a stream's private-network check vets (syslog's tls:// host is checked as https://). */
export function destinationCheckUrl(kind: string, url: string): string | null {
  return kind === "syslog" ? syslogCheckUrl(url) : url;
}

export interface DeliveryDeps { fetchImpl: typeof fetch; objectDeps?: ObjectSinkDeps; syslogDeps?: SyslogDeps }

/** Sends one batch to a stream's destination. Accepted means every event in it reached the destination. */
export async function sendRows(s: Pick<StreamRow, "organizationId" | "name" | "kind" | "url">, token: string | null, objectConfig: ReturnType<typeof validateObjectConfig> | null, rows: readonly AuditExportRow[], now: Date, deps: DeliveryDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  if (objectConfig?.ok) {
    const written = await sendAuditObject({ kind: s.kind as ObjectStreamKind, config: objectConfig.config, workspaceId: s.organizationId, streamName: s.name, rows, now }, deps.objectDeps ?? { ...defaultObjectSinkDeps, fetchImpl: deps.fetchImpl });
    return written.ok ? { ok: true } : { ok: false, error: written.error };
  }
  if (s.kind === "syslog") return sendSyslog(s.url, buildSyslogBatch(s.organizationId, rows), deps.syslogDeps ?? defaultSyslogDeps);
  const result = await send(buildStreamRequest({ kind: s.kind as AuditStreamKind, url: s.url, token, workspaceId: s.organizationId, rows }), deps.fetchImpl);
  if (result.status === null || result.status < 200 || result.status >= 300) return { ok: false, error: classifyStreamFailure(result) };
  if (s.kind === "elastic") return elasticBulkAccepted(result.text);
  return { ok: true };
}

interface StreamRow { id: string; organizationId: string; name: string; kind: string; url: string; tokenEncrypted: string | null; config?: unknown; cursorAt: Date; cursorId: string; consecutiveFailures: number; lastAttemptAt: Date | null }
const isObjectKind = (kind: string): kind is ObjectStreamKind => (OBJECT_STREAM_KINDS as readonly string[]).includes(kind);

export interface StreamRunResult { stream: string; delivered: number; outcome: "delivered" | "idle" | "failed" | "skipped"; error?: string }

/** Deliver one stream: up to a few batches, advancing its cursor after each accepted batch. */
export async function deliverAuditStream(s: StreamRow, now: Date, fetchImpl: typeof fetch = fetch, objectDeps?: ObjectSinkDeps, syslogDeps?: SyslogDeps): Promise<StreamRunResult> {
  // Claim the stream so two overlapping runs never send the same batch.
  const claimed = await prisma.auditStream.updateMany({ where: { id: s.id, enabled: true, OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: new Date(now.getTime() - CLAIM_MS) } }, { lastAttemptAt: s.lastAttemptAt }] }, data: { lastAttemptAt: now } });
  if (claimed.count !== 1) return { stream: s.name, delivered: 0, outcome: "skipped" };
  if (!(await mayDeliverTenantWebhook(s.organizationId, "audit.stream"))) return { stream: s.name, delivered: 0, outcome: "skipped", error: "workspace_enrolled" };
  let delivered = 0;
  const fail = async (error: string): Promise<StreamRunResult> => {
    await prisma.auditStream.update({ where: { id: s.id }, data: { consecutiveFailures: { increment: 1 }, lastError: error } });
    if (s.consecutiveFailures === 0) {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: s.organizationId, kind: "audit_stream.failing", subjectKind: "audit_stream", subjectId: s.name, outcome: "error", summary: `Audit stream ${s.name} could not deliver (${error}); retrying from the same event`, detailJson: { error } }).catch(() => false);
    }
    return { stream: s.name, delivered, outcome: "failed", error };
  };
  // Object storage streams hold no token: each batch federates a fresh V19 identity into the cloud.
  const objectStream = isObjectKind(s.kind) ? validateObjectConfig(s.kind, s.config) : null;
  if (objectStream && !objectStream.ok) return fail("config_invalid");
  let token: string | null = null;
  if (!objectStream) {
    try { token = s.tokenEncrypted ? await openAuditStreamToken(s.organizationId, s.name, s.tokenEncrypted) : null; } catch { return fail("token_unreadable"); }
    const checkUrl = destinationCheckUrl(s.kind, s.url);
    if (!checkUrl) return fail("config_invalid");
    // Syslog connects to the address it vetted itself (sendSyslog), so only HTTP kinds are checked here.
    if (s.kind !== "syslog") {
      const destination = await checkWebhookDestination(checkUrl);
      if (!destination.ok) return fail(`destination_refused:${destination.reason}`);
    }
  }
  let cursor: AuditCursor = { at: s.cursorAt, id: s.cursorId };
  const until = new Date(now.getTime() - AUDIT_STREAM_SETTLE_MS);
  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
    const rows = await readAuditRowsAfter(s.organizationId, cursor, until, AUDIT_STREAM_BATCH);
    if (rows.length === 0) break;
    const sent = await sendRows(s, token, objectStream, rows, now, { fetchImpl, objectDeps, syslogDeps });
    if (!sent.ok) return fail(sent.error);
    const last = rows[rows.length - 1];
    cursor = { at: last.occurredAt, id: last.id };
    delivered += rows.length;
    await prisma.auditStream.update({ where: { id: s.id }, data: { cursorAt: cursor.at, cursorId: cursor.id, deliveredCount: { increment: rows.length }, consecutiveFailures: 0, lastError: null, lastDeliveredAt: now } });
    if (rows.length < AUDIT_STREAM_BATCH) break;
  }
  if (s.consecutiveFailures > 0) {
    if (delivered === 0) await prisma.auditStream.update({ where: { id: s.id }, data: { consecutiveFailures: 0, lastError: null } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: s.organizationId, kind: "audit_stream.recovered", subjectKind: "audit_stream", subjectId: s.name, outcome: "ok", summary: `Audit stream ${s.name} is delivering again`, detailJson: { failuresBefore: s.consecutiveFailures } }).catch(() => false);
  }
  return { stream: s.name, delivered, outcome: delivered > 0 ? "delivered" : "idle" };
}

/** One cron pass over every enabled stream that is not backing off. */
export async function deliverAuditStreams(now = new Date(), fetchImpl: typeof fetch = fetch, clock: () => number = Date.now): Promise<{ streams: number; delivered: number; failed: number; skipped: number; deferred?: number }> {
  const streams = await prisma.auditStream.findMany({ where: { enabled: true }, orderBy: { lastAttemptAt: { sort: "asc", nulls: "first" } }, take: MAX_STREAMS_PER_RUN, select: { id: true, organizationId: true, name: true, kind: true, url: true, tokenEncrypted: true, config: true, cursorAt: true, cursorId: true, consecutiveFailures: true, lastAttemptAt: true } });
  let delivered = 0, failed = 0, skipped = 0;
  const due = streams.filter((s) => streamDue(s, now));
  skipped += streams.length - due.length;
  // A few streams at a time: one at a time, enough slow or unreachable SIEMs (10 s each, several
  // batches) would outlast the function and every stream after them would fall behind. Streams not
  // reached keep their last attempt time, so they go first in the next run (every 5 minutes).
  const started = clock();
  let i = 0;
  for (; i < due.length; i += AUDIT_STREAM_CONCURRENCY) {
    if (i > 0 && clock() - started > AUDIT_STREAM_BUDGET_MS) break;
    await Promise.all(due.slice(i, i + AUDIT_STREAM_CONCURRENCY).map(async (s) => {
      try {
        const r = await deliverAuditStream(s, now, fetchImpl);
        delivered += r.delivered;
        if (r.outcome === "failed") failed++; else if (r.outcome === "skipped") skipped++;
      } catch { failed++; }
    }));
  }
  const deferred = Math.max(0, due.length - i);
  const result = { streams: streams.length, delivered, failed, skipped };
  return deferred ? { ...result, deferred } : result;
}

/**
 * Sends one clearly labelled test event to a stream's destination now, without moving its cursor, so an
 * admin can confirm the SIEM receives V19's events before relying on the stream. The result is the
 * destination's answer; nothing is retried.
 */
export async function sendAuditStreamTest(s: Pick<StreamRow, "organizationId" | "name" | "kind" | "url" | "tokenEncrypted" | "config">, actorUserId: string, now = new Date(), deps: DeliveryDeps = { fetchImpl: fetch }): Promise<{ ok: true; eventId: string } | { ok: false; error: string }> {
  const objectStream = isObjectKind(s.kind) ? validateObjectConfig(s.kind, s.config) : null;
  if (objectStream && !objectStream.ok) return { ok: false, error: "config_invalid" };
  let token: string | null = null;
  if (!objectStream) {
    try { token = s.tokenEncrypted ? await openAuditStreamToken(s.organizationId, s.name, s.tokenEncrypted) : null; } catch { return { ok: false, error: "token_unreadable" }; }
    const checkUrl = destinationCheckUrl(s.kind, s.url);
    if (!checkUrl) return { ok: false, error: "config_invalid" };
    if (s.kind !== "syslog") {
      const destination = await checkWebhookDestination(checkUrl);
      if (!destination.ok) return { ok: false, error: `destination_refused:${destination.reason}` };
    }
  }
  const eventId = `v19-test-${now.getTime()}`;
  const row: AuditExportRow = { id: eventId, occurredAt: now, action: "audit_stream.test", outcome: "success", actorKind: "user", actorUserId, entityRef: `audit_stream:${s.name}`, correlationId: null, source: "test", errorCode: null };
  const sent = await sendRows(s, token, objectStream, [row], now, deps);
  return sent.ok ? { ok: true, eventId } : sent;
}
