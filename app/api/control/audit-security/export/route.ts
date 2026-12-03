import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { canReadAuditEvidence } from "@/lib/auth/platformAdmin";
import { buildWorkspaceAuditExport, parseAuditExportQuery } from "@/lib/audit/workspaceAuditExport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

/**
 * GET /api/control/audit-security/export?days=30&format=csv|ndjson
 * Owners, admins, security reviewers and read-only members (the Auditor template) download this workspace's audit records for the last 1, 7, 30 or 90 days, newest
 * first, up to 10,000 rows (the X-V19-Truncated header says when more exist). The export is itself audited.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  if (!canReadAuditEvidence({ email: c.email, roles: c.roles })) return fail("audit_reader_required", 403);
  const query = parseAuditExportQuery(request.nextUrl.searchParams);
  if (!query) return fail("invalid_query", 400);
  const out = await buildWorkspaceAuditExport(String(c.organizationId), String(c.userId), query.days, query.format, "cockpit");
  if (!out.ok) return fail(out.error, 503);
  return new NextResponse(out.body, { headers: { ...noStore, "Content-Type": out.contentType, "Content-Disposition": `attachment; filename="${out.filename}"`, "X-V19-Truncated": out.truncated ? "true" : "false" } });
}
