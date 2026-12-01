import "server-only";

import { prisma } from "@/lib/db";
import { decryptField } from "@/lib/security/fieldEncryption";
import { checkWebhookDestination } from "@/lib/webhooks/selectDeliveriesForEvent";
import { mayDeliverTenantWebhook } from "@/lib/governance/intelligence/enrolledRefusal";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { workflowEventExportRow, type AuditExportRow } from "./auditExport";
import { afterCursorWhere, afterCursorWhereOn, mergeByCursorOrder, type AuditCursor } from "./auditLogCursor";
import { AUDIT_STREAM_BATCH, AUDIT_STREAM_SETTLE_MS, buildStreamRequest, classifyStreamFailure, streamDue, type AuditStreamKind } from "./auditStream";
import { OBJECT_STREAM_KINDS, validateObjectConfig, type ObjectStreamKind } from "./auditObjectSink";
import { defaultObjectSinkDeps, sendAuditObject, type ObjectSinkDeps } from "./auditObjectSinkDeliver";

const TIMEOUT_MS = 10_000;
const MAX_BATCHES_PER_RUN = 4;
const MAX_STREAMS_PER_RUN = 200;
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
    await res.text().catch(() => "");
    return { status: res.status, timedOut: false, networkError: false };
  } catch (err) {
    return { status: null, timedOut: err instanceof Error && err.name === "AbortError", networkError: true };
  } finally { clearTimeout(timer); }
}

interface StreamRow { id: string; organizationId: string; name: string; kind: string; url: string; tokenEncrypted: string | null; config?: unknown; cursorAt: Date; cursorId: string; consecutiveFailures: number; lastAttemptAt: Date | null }
const isObjectKind = (kind: string): kind is ObjectStreamKind => (OBJECT_STREAM_KINDS as readonly string[]).includes(kind);

export interface StreamRunResult { stream: string; delivered: number; outcome: "delivered" | "idle" | "failed" | "skipped"; error?: string }

/** Deliver one stream: up to a few batches, advancing its cursor after each accepted batch. */
export async function deliverAuditStream(s: StreamRow, now: Date, fetchImpl: typeof fetch = fetch, objectDeps?: ObjectSinkDeps): Promise<StreamRunResult> {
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
    try { token = s.tokenEncrypted ? decryptField(s.tokenEncrypted) : null; } catch { return fail("token_unreadable"); }
    const destination = await checkWebhookDestination(s.url);
    if (!destination.ok) return fail(`destination_refused:${destination.reason}`);
  }
  let cursor: AuditCursor = { at: s.cursorAt, id: s.cursorId };
  const until = new Date(now.getTime() - AUDIT_STREAM_SETTLE_MS);
  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
    const rows = await readAuditRowsAfter(s.organizationId, cursor, until, AUDIT_STREAM_BATCH);
    if (rows.length === 0) break;
    if (objectStream?.ok) {
      const written = await sendAuditObject({ kind: s.kind as ObjectStreamKind, config: objectStream.config, workspaceId: s.organizationId, streamName: s.name, rows, now }, objectDeps ?? { ...defaultObjectSinkDeps, fetchImpl });
      if (!written.ok) return fail(written.error);
    } else {
      const result = await send(buildStreamRequest({ kind: s.kind as AuditStreamKind, url: s.url, token, workspaceId: s.organizationId, rows }), fetchImpl);
      if (result.status === null || result.status < 200 || result.status >= 300) return fail(classifyStreamFailure(result));
    }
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
export async function deliverAuditStreams(now = new Date(), fetchImpl: typeof fetch = fetch): Promise<{ streams: number; delivered: number; failed: number; skipped: number }> {
  const streams = await prisma.auditStream.findMany({ where: { enabled: true }, orderBy: { lastAttemptAt: { sort: "asc", nulls: "first" } }, take: MAX_STREAMS_PER_RUN, select: { id: true, organizationId: true, name: true, kind: true, url: true, tokenEncrypted: true, config: true, cursorAt: true, cursorId: true, consecutiveFailures: true, lastAttemptAt: true } });
  let delivered = 0, failed = 0, skipped = 0;
  for (const s of streams) {
    if (!streamDue(s, now)) { skipped++; continue; }
    try {
      const r = await deliverAuditStream(s, now, fetchImpl);
      delivered += r.delivered;
      if (r.outcome === "failed") failed++; else if (r.outcome === "skipped") skipped++;
    } catch { failed++; }
  }
  return { streams: streams.length, delivered, failed, skipped };
}
