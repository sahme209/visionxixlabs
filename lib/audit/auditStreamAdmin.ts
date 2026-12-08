/**
 * Audit stream administration shared by the public API (/api/v1/audit/streams), the cockpit
 * (/api/control/audit-streams) and the desktop app (/api/desktop/audit-streams). Callers authenticate
 * and pass a writer that is already known to be a workspace owner or admin; every change and every test
 * send is recorded in the audit log. Tokens are encrypted at rest and never returned.
 */
import { z } from "zod";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { sealAuditStreamToken } from "@/lib/audit/auditStreamToken";
import { checkWebhookDestination } from "@/lib/webhooks/selectDeliveriesForEvent";
import { AUDIT_STREAM_KIND_INFO, AUDIT_STREAM_KINDS, AUDIT_STREAM_MAX_BACKFILL_DAYS, DATADOG_SITES, MAX_AUDIT_STREAMS, resolveStreamUrl, syslogCheckUrl } from "./auditStream";
import { OBJECT_STREAM_KINDS, streamSubject, validateObjectConfig, type ObjectStreamKind } from "./auditObjectSink";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { Prisma } from "@/lib/prismaClient";

const isObjectKind = (kind: string): kind is ObjectStreamKind => (OBJECT_STREAM_KINDS as readonly string[]).includes(kind);

export const STREAM_NAME = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9 _.-]+$/, "letters, digits, space, _ . -");
const URL_KINDS = new Set(["splunk_hec", "http", "elastic", "syslog"]);
export const auditStreamBodySchema = z.object({
  name: STREAM_NAME,
  kind: z.enum(AUDIT_STREAM_KINDS),
  // tls:// for syslog is not a web URL, so the shape is checked per kind by resolveStreamUrl.
  url: z.string().trim().min(1).max(500).optional(),
  site: z.enum(DATADOG_SITES).optional(),
  token: z.string().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  backfillDays: z.number().int().min(0).max(AUDIT_STREAM_MAX_BACKFILL_DAYS).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
}).strict()
  .refine((b) => isObjectKind(b.kind) ? (b.config && !b.url && !b.site && !b.token) : !b.config, { message: "s3, azure_blob and gcs take a config and no url, site or token; other kinds take no config", path: ["config"] })
  .refine((b) => isObjectKind(b.kind) || b.kind !== "datadog" || (b.site && !b.url), { message: "datadog takes a site, not a url", path: ["site"] })
  .refine((b) => !URL_KINDS.has(b.kind) || (b.url && !b.site), { message: "splunk_hec, elastic, syslog and http take a url, not a site", path: ["url"] })
  .refine((b) => b.kind !== "syslog" || !b.token, { message: "syslog streams use TLS and take no token", path: ["token"] });

export const STREAM_SELECT = { name: true, kind: true, url: true, site: true, config: true, tokenEncrypted: true, enabled: true, cursorAt: true, deliveredCount: true, consecutiveFailures: true, lastDeliveredAt: true, lastError: true, createdBy: true, updatedAt: true } as const;
export type StreamRowView = { name: string; kind: string; url: string; site: string | null; config: unknown; tokenEncrypted: string | null; enabled: boolean; cursorAt: Date; deliveredCount: number; consecutiveFailures: number; lastDeliveredAt: Date | null; lastError: string | null; createdBy: string; updatedAt: Date };

/** What callers see: no token, plus the kind's label and whether it is still a preview destination. */
export function streamView({ tokenEncrypted, cursorAt, config, ...r }: StreamRowView, organizationId: string) {
  const info = AUDIT_STREAM_KIND_INFO[r.kind as keyof typeof AUDIT_STREAM_KIND_INFO];
  return {
    ...r, config: config ?? null, hasToken: Boolean(tokenEncrypted),
    ...(isObjectKind(r.kind) ? { issuer: issuerUrl(), subject: streamSubject(organizationId, r.name) } : {}),
    ...(info ? { label: info.label, verification: info.status } : {}),
    deliveredThrough: cursorAt.toISOString(), lastDeliveredAt: r.lastDeliveredAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString(),
  };
}

/** Who is changing streams. `via` is recorded with the audit event (an API key id, or the app surface). */
export type StreamWriter = { organizationId: string; userId: string; via: { apiKeyId: string } | { surface: "cockpit" | "desktop" } };
export type AdminResult = { status: number; body: Record<string, unknown> };

const audit = (w: StreamWriter, kind: string, name: string, summary: string, detail: Record<string, unknown>, outcome: "ok" | "error" = "ok") =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: w.organizationId, kind, subjectKind: "audit_stream", subjectId: name, outcome, summary, actorUserId: w.userId, detailJson: { ...w.via, ...detail } }).catch(() => false);
const bad = (error: string, detail?: string, status = 422): AdminResult => ({ status, body: { ok: false, error, ...(detail ? { detail } : {}) } });
const unavailable: AdminResult = { status: 503, body: { ok: false, error: "audit_streams_unavailable" } };

export async function listAuditStreams(organizationId: string): Promise<AdminResult> {
  const rows = await prisma.auditStream.findMany({ where: { organizationId }, orderBy: { name: "asc" }, select: STREAM_SELECT }).catch(() => undefined);
  if (rows === undefined) return unavailable;
  return { status: 200, body: { ok: true, data: rows.map((r) => streamView(r, organizationId)) } };
}

export async function upsertAuditStream(writer: StreamWriter, raw: unknown): Promise<AdminResult> {
  const parsed = auditStreamBodySchema.safeParse(raw);
  if (!parsed.success) return { status: 422, body: { ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) } };
  const b = parsed.data;
  let url: string | null;
  let config: Prisma.InputJsonValue | null = null;
  if (isObjectKind(b.kind)) {
    // The destination is the cloud's own storage host, built from validated names, so no address check is needed.
    const checked = validateObjectConfig(b.kind, b.config);
    if (!checked.ok) return bad("config_invalid", checked.detail);
    url = checked.url;
    config = checked.config as unknown as Prisma.InputJsonValue;
  } else {
    url = resolveStreamUrl(b.kind, b.url ?? null, b.site ?? null);
    if (!url) {
      const hint = b.kind === "splunk_hec" ? "A Splunk HEC URL is the collector's base address or ends in /services/collector/event."
        : b.kind === "elastic" ? "An Elastic URL is the cluster's https:// address, optionally followed by one index or data stream name."
        : b.kind === "syslog" ? "A syslog address is tls://host:port (port 6514 when left out). Plain-text syslog is not supported."
        : "The URL is not valid for this destination.";
      return bad("url_invalid", hint);
    }
    const checkUrl = b.kind === "syslog" ? syslogCheckUrl(url) : url;
    const destination = checkUrl ? await checkWebhookDestination(checkUrl, { requireResolvable: true }) : { ok: false as const, reason: "url_invalid" };
    if (!destination.ok) return bad("destination_refused", destination.reason);
  }
  try {
    const where = { organizationId_name: { organizationId: writer.organizationId, name: b.name } };
    const previous = await prisma.auditStream.findUnique({ where, select: STREAM_SELECT });
    const destinationChanged = !previous || previous.kind !== b.kind || previous.url !== url || JSON.stringify(previous.config ?? null) !== JSON.stringify(config);
    // A token is never carried to a new destination: it would hand one service's key to another.
    if (destinationChanged && !b.token && AUDIT_STREAM_KIND_INFO[b.kind].token === "required") return bad("token_required", b.kind === "datadog" ? "Send the Datadog API key." : b.kind === "elastic" ? "Send the Elastic API key (the encoded id:key value)." : "Send the HEC token.");
    let tokenEncrypted: string | null;
    if (isObjectKind(b.kind) || b.kind === "syslog") tokenEncrypted = null;
    else if (b.token) {
      try { tokenEncrypted = await sealAuditStreamToken(writer.organizationId, b.name, b.token); } catch { return bad("token_encryption_not_configured", "The token could not be encrypted (no server key, or the workspace's own key is unreachable), so it was not stored.", 503); }
    } else tokenEncrypted = destinationChanged ? null : previous?.tokenEncrypted ?? null;
    const data = { kind: b.kind, url, site: b.site ?? null, config: config ?? Prisma.DbNull, tokenEncrypted, enabled: b.enabled ?? previous?.enabled ?? true };
    let row: StreamRowView;
    if (previous) {
      row = await prisma.auditStream.update({ where, data: { ...data, ...(destinationChanged ? { consecutiveFailures: 0, lastError: null } : {}) }, select: STREAM_SELECT });
    } else {
      const count = await prisma.auditStream.count({ where: { organizationId: writer.organizationId } });
      if (count >= MAX_AUDIT_STREAMS) return bad("audit_stream_limit", `At most ${MAX_AUDIT_STREAMS} streams per workspace.`, 409);
      const cursorAt = new Date(Date.now() - (b.backfillDays ?? 0) * 86_400_000);
      row = await prisma.auditStream.create({ data: { organizationId: writer.organizationId, name: b.name, createdBy: writer.userId, cursorAt, deliveredFrom: cursorAt, cursorId: "", ...data }, select: STREAM_SELECT });
    }
    const safe = { kind: b.kind, url, site: b.site ?? null, config, enabled: data.enabled, tokenChanged: Boolean(b.token) };
    const kind = !previous ? "audit_stream.created" : previous.enabled && !data.enabled ? "audit_stream.disabled" : "audit_stream.updated";
    await audit(writer, kind, b.name, `${!previous ? "Created" : kind === "audit_stream.disabled" ? "Turned off" : "Updated"} the audit stream ${b.name} (${b.kind})`, { before: previous ? streamView(previous, writer.organizationId) : null, after: safe });
    return { status: previous ? 200 : 201, body: { ok: true, data: streamView(row, writer.organizationId) } };
  } catch {
    return unavailable;
  }
}

export async function removeAuditStream(writer: StreamWriter, rawName: unknown): Promise<AdminResult> {
  const name = STREAM_NAME.safeParse(rawName ?? "");
  if (!name.success) return bad("invalid_name");
  try {
    const where = { organizationId_name: { organizationId: writer.organizationId, name: name.data } };
    const previous = await prisma.auditStream.findUnique({ where, select: STREAM_SELECT });
    if (!previous) return bad("audit_stream_not_found", undefined, 404);
    await prisma.auditStream.delete({ where });
    await audit(writer, "audit_stream.removed", name.data, `Removed the audit stream ${name.data}`, { before: streamView(previous, writer.organizationId) });
    return { status: 200, body: { ok: true, data: { removed: name.data } } };
  } catch {
    return unavailable;
  }
}

/** Sends one labelled test event to a stream now (owners and admins); the cursor does not move. */
export async function testAuditStream(writer: StreamWriter, rawName: unknown): Promise<AdminResult> {
  const name = STREAM_NAME.safeParse(rawName ?? "");
  if (!name.success) return bad("invalid_name");
  let stream: { organizationId: string; name: string; kind: string; url: string; tokenEncrypted: string | null; config: unknown } | null;
  try {
    stream = await prisma.auditStream.findUnique({ where: { organizationId_name: { organizationId: writer.organizationId, name: name.data } }, select: { organizationId: true, name: true, kind: true, url: true, tokenEncrypted: true, config: true } });
  } catch { return unavailable; }
  if (!stream) return bad("audit_stream_not_found", undefined, 404);
  const { sendAuditStreamTest } = await import("./auditStreamDeliver");
  const result = await sendAuditStreamTest(stream, writer.userId).catch(() => ({ ok: false as const, error: "send_failed" }));
  await audit(writer, "audit_stream.tested", stream.name, result.ok ? `Sent a test event to the audit stream ${stream.name}; the destination accepted it` : `Sent a test event to the audit stream ${stream.name}; it was not accepted (${result.error})`, result.ok ? { eventId: result.eventId } : { error: result.error }, result.ok ? "ok" : "error");
  return result.ok ? { status: 200, body: { ok: true, data: { accepted: true, eventId: result.eventId } } } : { status: 502, body: { ok: false, error: "test_not_accepted", detail: result.error } };
}
