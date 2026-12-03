/**
 * GET /api/desktop/audit/export?days=30&format=csv|ndjson
 *
 * The desktop app's "Export audit log": the same export as the cockpit (owners, admins, security
 * reviewers and read-only members, the Approver and Auditor templates; last
 * 1/7/30/90 days, newest first, capped, audited). Answers JSON { ok, data: { filename, contentType,
 * truncated, body } } so the app can save it however it runs.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { buildWorkspaceAuditExport, parseAuditExportQuery } from "@/lib/audit/workspaceAuditExport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
/** Same set as canReadAuditEvidence in lib/auth/platformAdmin.ts. */
const AUDIT_READER_ROLES: ReadonlySet<string> = new Set(["owner", "admin", "security_reviewer", "read_only"]);

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/audit/export", allowApiKey: false });
  if (!session || !AUDIT_READER_ROLES.has(String(session.role))) return NextResponse.json({ ok: false, error: "audit_reader_required" }, { status: 403, headers: noStore });
  const query = parseAuditExportQuery(request.nextUrl.searchParams);
  if (!query) return NextResponse.json({ ok: false, error: "invalid_query" }, { status: 400, headers: noStore });
  const out = await buildWorkspaceAuditExport(String(session.organizationId), String(session.userId), query.days, query.format, "desktop");
  if (!out.ok) return NextResponse.json({ ok: false, error: out.error }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { filename: out.filename, contentType: out.contentType, truncated: out.truncated, body: out.body } }, { headers: noStore });
}
