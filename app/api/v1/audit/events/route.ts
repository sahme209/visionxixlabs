/**
 * GET /api/v1/audit/events?cursor=&since=&limit=   (Accept: application/json or application/x-ndjson)
 *
 * The workspace audit log for SIEM tools to poll (Splunk, Microsoft Sentinel, Datadog, Elastic).
 * Oldest first in a stable order; store `nextCursor` and send it back to continue exactly where the
 * last call stopped. The same fields as the Audit & Security page and its export: no detail payloads.
 *
 * Auth: API key with the read-only `audit:read` scope. Only the key's own workspace is readable.
 */
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { prisma } from "@/lib/db";
import { serializeAuditExport, workflowEventExportRow, type AuditExportRow } from "@/lib/audit/auditExport";
import { afterCursorWhere, afterCursorWhereOn, decodeCursor, encodeCursor, mergeByCursorOrder, parseLimit } from "@/lib/audit/auditLogCursor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"),
    sourceIp: clientIp(req) ?? null,
    requiredScope: "audit:read",
    correlationId: `v1_audit_${Date.now().toString(36)}`,
    route: "GET /api/v1/audit/events",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const p = req.nextUrl.searchParams;
  const cursor = decodeCursor(p.get("cursor"));
  if (cursor === "invalid") return NextResponse.json({ ok: false, error: "cursor_invalid" }, { status: 400, headers: noStore });
  const limit = parseLimit(p.get("limit"));
  if (limit === null) return NextResponse.json({ ok: false, error: "limit_invalid", hint: "1 to 1000" }, { status: 400, headers: noStore });
  let since: Date | null = null;
  if (p.get("since")) {
    since = new Date(p.get("since")!);
    if (Number.isNaN(since.getTime())) return NextResponse.json({ ok: false, error: "since_invalid", hint: "ISO 8601 time" }, { status: 400, headers: noStore });
  }
  try {
    // Two stores: security records and workflow events (releases, freezes, approvals, environments).
    // Both are read after the same cursor and merged in one (time, id) order, so paging stays exact.
    const [secure, workflow] = await Promise.all([
      prisma.secureAuditRecord.findMany({
        where: { organizationId: auth.organizationId, ...afterCursorWhere(cursor, since) },
        orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
        take: limit,
        select: { id: true, occurredAt: true, action: true, outcome: true, actorKind: true, actorUserId: true, entityRef: true, correlationId: true, source: true, errorCode: true },
      }),
      // No fallback to an empty list: skipping a failed read would move the cursor past those events forever.
      Promise.resolve().then(() => prisma.auditEvent.findMany({
        where: { organizationId: auth.organizationId, ...afterCursorWhereOn("createdAt", cursor, since) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: limit,
        select: { id: true, createdAt: true, kind: true, outcome: true, subjectKind: true, subjectId: true, actorUserId: true, correlationId: true },
      })),
    ]);
    const rows = mergeByCursorOrder(secure as AuditExportRow[], workflow.map(workflowEventExportRow), limit);
    const last = rows.at(-1);
    const nextCursor = last ? encodeCursor({ at: last.occurredAt, id: last.id }) : cursor ? encodeCursor(cursor) : null;
    const hasMore = rows.length === limit;
    if ((req.headers.get("accept") ?? "").includes("application/x-ndjson")) {
      return new Response(serializeAuditExport(rows as AuditExportRow[], "ndjson"), { headers: { ...noStore, "Content-Type": "application/x-ndjson", ...(nextCursor ? { "X-Next-Cursor": nextCursor } : {}), "X-Has-More": String(hasMore) } });
    }
    return NextResponse.json({ ok: true, events: rows.map((r) => ({ ...r, occurredAt: r.occurredAt.toISOString() })), nextCursor, hasMore }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "audit_unavailable" }, { status: 503, headers: noStore });
  }
}
