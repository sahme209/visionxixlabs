import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { changeReportCsv, parseRange } from "@/lib/compliance/changeReport";
import { readChangeReport } from "@/lib/compliance/changeReportRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };

/** GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv|json — change-management report download for workspace members. */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"), new Date());
  if (!range) return NextResponse.json({ ok: false, error: "invalid_range", message: "Use from and to as YYYY-MM-DD, at most 366 days apart." }, { status: 400, headers: noStore });
  const report = await readChangeReport(String(c.organizationId), range.from, range.to);
  try {
    await auditRecord({ organizationId: String(c.organizationId) as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: "change_report", correlationId: randomUUID() as CorrelationId, detail: { from: report.from, to: report.to, rows: report.rows.length, digest: report.digest } });
  } catch { /* best-effort */ }
  const name = `v19-change-report-${report.from.slice(0, 10)}-to-${report.to.slice(0, 10)}`;
  if (req.nextUrl.searchParams.get("format") === "json") return new NextResponse(JSON.stringify(report, null, 2), { headers: { ...noStore, "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${name}.json"`, "x-v19-report-digest": report.digest } });
  return new NextResponse(changeReportCsv(report), { headers: { ...noStore, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"`, "x-v19-report-digest": report.digest } });
}
