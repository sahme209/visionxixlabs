/**
 * Audit log streams: push the workspace audit log to a SIEM: Splunk HEC, Datadog Logs, Elasticsearch,
 * a syslog collector over TLS (CEF), any HTTPS endpoint, or object storage (Amazon S3, Azure Blob Storage,
 * Google Cloud Storage).
 *
 * GET    /api/v1/audit/streams              — list (scope audit:read). Tokens are never returned.
 * PUT    /api/v1/audit/streams              — create or update a stream by name.
 *        Body: { name, kind: splunk_hec | datadog | elastic | syslog | http | s3 | azure_blob | gcs,
 *                url? (splunk_hec, elastic, http: https://…; syslog: tls://host:port), site? (datadog),
 *                token? (splunk_hec, datadog, elastic: required; http: optional), config? (object storage only),
 *                enabled?, backfillDays? (0–30, only when created) }
 *        Object storage holds no key: V19 signs a short-lived token per batch and the cloud trusts V19's
 *        OIDC issuer for the subject `org:<workspace>:audit-stream:<name>` (returned as `subject`).
 * POST   /api/v1/audit/streams?name=…&action=test — send one labelled test event now (cursor unchanged).
 * DELETE /api/v1/audit/streams?name=…       — remove one.
 *
 * Writes need `audit:streams` and a key owned by a current owner or admin, and are audited: a stream
 * sends the audit trail outside V19, and turning one off removes a detective control. Each stream lists
 * `verification`: "preview" destinations follow the vendor's published API but V19 has not yet delivered
 * to a live account of that product.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { listAuditStreams, removeAuditStream, testAuditStream, upsertAuditStream, type AdminResult, type StreamWriter } from "@/lib/audit/auditStreamAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (r: AdminResult) => NextResponse.json(r.body, { status: r.status, headers: noStore });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "audit:read", "GET /api/v1/audit/streams");
  if (auth instanceof NextResponse) return auth;
  return reply(await listAuditStreams(auth.organizationId));
}

async function adminWriter(req: NextRequest, route: string): Promise<StreamWriter | NextResponse> {
  const auth = await changeApiAuth(req, "audit:streams", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return NextResponse.json({ ok: false, error: "api_key_owner_unavailable" }, { status: 503, headers: noStore });
  if (!owner || !["owner", "admin"].includes(owner.role)) return NextResponse.json({ ok: false, error: "streams_admin_only", detail: "Only a key owned by a workspace owner or admin can change audit streams." }, { status: 403, headers: noStore });
  return { organizationId: auth.organizationId, userId: owner.userId, via: { apiKeyId: auth.apiKeyId } };
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "PUT /api/v1/audit/streams");
  if (writer instanceof NextResponse) return writer;
  const body = await readJson(req, 8 * 1024);
  if (body instanceof NextResponse) return body;
  return reply(await upsertAuditStream(writer, body.value));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "POST /api/v1/audit/streams");
  if (writer instanceof NextResponse) return writer;
  const params = new URL(req.url).searchParams;
  if (params.get("action") !== "test") return NextResponse.json({ ok: false, error: "unknown_action", detail: "Use ?action=test&name=<stream>." }, { status: 400, headers: noStore });
  return reply(await testAuditStream(writer, params.get("name")));
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "DELETE /api/v1/audit/streams");
  if (writer instanceof NextResponse) return writer;
  return reply(await removeAuditStream(writer, new URL(req.url).searchParams.get("name")));
}
