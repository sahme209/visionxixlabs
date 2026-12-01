/**
 * Audit log streams: push the workspace audit log to Splunk HEC, Datadog Logs, an HTTPS endpoint, or
 * object storage (Amazon S3, Azure Blob Storage, Google Cloud Storage).
 *
 * GET    /api/v1/audit/streams              — list (scope audit:read). Tokens are never returned.
 * PUT    /api/v1/audit/streams              — create or update a stream by name.
 *        Body: { name, kind: splunk_hec | datadog | http | s3 | azure_blob | gcs, url? (splunk_hec, http),
 *                site? (datadog), token? (not for object storage), config? (object storage only),
 *                enabled?, backfillDays? (0–30, only when created) }
 *        Object storage holds no key: V19 signs a short-lived token per batch and the cloud trusts V19's
 *        OIDC issuer for the subject `org:<workspace>:audit-stream:<name>` (returned as `subject`).
 * DELETE /api/v1/audit/streams?name=…       — remove one.
 *
 * Writes need `audit:streams` and a key owned by a current owner or admin, and are audited: a stream
 * sends the audit trail outside V19, and turning one off removes a detective control.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { encryptField, isEncryptionConfigured } from "@/lib/security/fieldEncryption";
import { checkWebhookDestination } from "@/lib/webhooks/selectDeliveriesForEvent";
import { AUDIT_STREAM_KINDS, AUDIT_STREAM_MAX_BACKFILL_DAYS, DATADOG_SITES, MAX_AUDIT_STREAMS, resolveStreamUrl } from "@/lib/audit/auditStream";
import { OBJECT_STREAM_KINDS, streamSubject, validateObjectConfig, type ObjectStreamKind } from "@/lib/audit/auditObjectSink";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { Prisma } from "@/lib/prismaClient";

const isObjectKind = (kind: string): kind is ObjectStreamKind => (OBJECT_STREAM_KINDS as readonly string[]).includes(kind);

export const dynamic = "force-dynamic";

const NAME = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9 _.-]+$/, "letters, digits, space, _ . -");
const bodySchema = z.object({
  name: NAME,
  kind: z.enum(AUDIT_STREAM_KINDS),
  url: z.string().trim().url().max(500).optional(),
  site: z.enum(DATADOG_SITES).optional(),
  token: z.string().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  backfillDays: z.number().int().min(0).max(AUDIT_STREAM_MAX_BACKFILL_DAYS).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
}).strict()
  .refine((b) => isObjectKind(b.kind) ? (b.config && !b.url && !b.site && !b.token) : !b.config, { message: "s3, azure_blob and gcs take a config and no url, site or token; other kinds take no config", path: ["config"] })
  .refine((b) => isObjectKind(b.kind) || b.kind !== "datadog" || (b.site && !b.url), { message: "datadog takes a site, not a url", path: ["site"] })
  .refine((b) => isObjectKind(b.kind) || b.kind === "datadog" || (b.url && !b.site), { message: "splunk_hec and http take a url, not a site", path: ["url"] });

const SELECT = { name: true, kind: true, url: true, site: true, config: true, tokenEncrypted: true, enabled: true, cursorAt: true, deliveredCount: true, consecutiveFailures: true, lastDeliveredAt: true, lastError: true, createdBy: true, updatedAt: true } as const;
type Row = { name: string; kind: string; url: string; site: string | null; config: unknown; tokenEncrypted: string | null; enabled: boolean; cursorAt: Date; deliveredCount: number; consecutiveFailures: number; lastDeliveredAt: Date | null; lastError: string | null; createdBy: string; updatedAt: Date };
const view = ({ tokenEncrypted, cursorAt, config, ...r }: Row, organizationId: string) => ({ ...r, config: config ?? null, hasToken: Boolean(tokenEncrypted), ...(isObjectKind(r.kind) ? { issuer: issuerUrl(), subject: streamSubject(organizationId, r.name) } : {}), deliveredThrough: cursorAt.toISOString(), lastDeliveredAt: r.lastDeliveredAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString() });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "audit:read", "GET /api/v1/audit/streams");
  if (auth instanceof NextResponse) return auth;
  const rows = await prisma.auditStream.findMany({ where: { organizationId: auth.organizationId }, orderBy: { name: "asc" }, select: SELECT }).catch(() => undefined);
  if (rows === undefined) return NextResponse.json({ ok: false, error: "audit_streams_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: rows.map((r) => view(r, auth.organizationId)) }, { headers: noStore });
}

async function adminWriter(req: NextRequest, route: string) {
  const auth = await changeApiAuth(req, "audit:streams", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return NextResponse.json({ ok: false, error: "api_key_owner_unavailable" }, { status: 503, headers: noStore });
  if (!owner || !["owner", "admin"].includes(owner.role)) return NextResponse.json({ ok: false, error: "streams_admin_only", detail: "Only a key owned by a workspace owner or admin can change audit streams." }, { status: 403, headers: noStore });
  return { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, userId: owner.userId };
}

type Writer = { organizationId: string; apiKeyId: string; userId: string };
const audit = (w: Writer, kind: string, name: string, summary: string, detail: Record<string, unknown>) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: w.organizationId, kind, subjectKind: "audit_stream", subjectId: name, outcome: "ok", summary, actorUserId: w.userId, detailJson: { apiKeyId: w.apiKeyId, ...detail } }).catch(() => false);

const bad = (error: string, detail?: string, status = 422) => NextResponse.json({ ok: false, error, ...(detail ? { detail } : {}) }, { status, headers: noStore });

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "PUT /api/v1/audit/streams");
  if (writer instanceof NextResponse) return writer;
  const body = await readJson(req, 8 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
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
    if (!url) return bad("url_invalid", "A Splunk HEC URL is the collector's base address or ends in /services/collector/event.");
    const destination = await checkWebhookDestination(url, { requireResolvable: true });
    if (!destination.ok) return bad("destination_refused", destination.reason);
  }
  if (b.token && !isEncryptionConfigured()) return bad("token_encryption_not_configured", "The server has no field encryption key, so a token cannot be stored.", 503);
  try {
    const previous = await prisma.auditStream.findUnique({ where: { organizationId_name: { organizationId: writer.organizationId, name: b.name } }, select: SELECT });
    const destinationChanged = !previous || previous.kind !== b.kind || previous.url !== url || JSON.stringify(previous.config ?? null) !== JSON.stringify(config);
    // A token is never carried to a new destination: it would hand one service's key to another.
    if (destinationChanged && !b.token && (b.kind === "splunk_hec" || b.kind === "datadog")) return bad("token_required", b.kind === "datadog" ? "Send the Datadog API key." : "Send the HEC token.");
    const tokenEncrypted = isObjectKind(b.kind) ? null : b.token ? encryptField(b.token) : destinationChanged ? null : previous?.tokenEncrypted ?? null;
    const data = { kind: b.kind, url, site: b.site ?? null, config: config ?? Prisma.DbNull, tokenEncrypted, enabled: b.enabled ?? previous?.enabled ?? true };
    let row: Row;
    if (previous) {
      row = await prisma.auditStream.update({ where: { organizationId_name: { organizationId: writer.organizationId, name: b.name } }, data: { ...data, ...(destinationChanged ? { consecutiveFailures: 0, lastError: null } : {}) }, select: SELECT });
    } else {
      const count = await prisma.auditStream.count({ where: { organizationId: writer.organizationId } });
      if (count >= MAX_AUDIT_STREAMS) return bad("audit_stream_limit", `At most ${MAX_AUDIT_STREAMS} streams per workspace.`, 409);
      const cursorAt = new Date(Date.now() - (b.backfillDays ?? 0) * 86_400_000);
      row = await prisma.auditStream.create({ data: { organizationId: writer.organizationId, name: b.name, createdBy: writer.userId, cursorAt, cursorId: "", ...data }, select: SELECT });
    }
    const safe = { kind: b.kind, url, site: b.site ?? null, config, enabled: data.enabled, tokenChanged: Boolean(b.token) };
    const kind = !previous ? "audit_stream.created" : previous.enabled && !data.enabled ? "audit_stream.disabled" : "audit_stream.updated";
    await audit(writer, kind, b.name, `${!previous ? "Created" : kind === "audit_stream.disabled" ? "Turned off" : "Updated"} the audit stream ${b.name} (${b.kind})`, { before: previous ? view(previous, writer.organizationId) : null, after: safe });
    return NextResponse.json({ ok: true, data: view(row, writer.organizationId) }, { status: previous ? 200 : 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "audit_streams_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "DELETE /api/v1/audit/streams");
  if (writer instanceof NextResponse) return writer;
  const name = NAME.safeParse(new URL(req.url).searchParams.get("name") ?? "");
  if (!name.success) return bad("invalid_name");
  try {
    const previous = await prisma.auditStream.findUnique({ where: { organizationId_name: { organizationId: writer.organizationId, name: name.data } }, select: SELECT });
    if (!previous) return bad("audit_stream_not_found", undefined, 404);
    await prisma.auditStream.delete({ where: { organizationId_name: { organizationId: writer.organizationId, name: name.data } } });
    await audit(writer, "audit_stream.removed", name.data, `Removed the audit stream ${name.data}`, { before: view(previous, writer.organizationId) });
    return NextResponse.json({ ok: true, data: { removed: name.data } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "audit_streams_unavailable" }, { status: 503, headers: noStore });
  }
}
