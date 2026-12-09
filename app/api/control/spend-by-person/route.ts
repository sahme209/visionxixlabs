import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { isolatedRuntimeRequested } from "@/lib/billing/isolatedApplication/runtime";
import { spendCsv, spendMonth } from "@/lib/billing/spendByPerson";
import { readSpendByPerson } from "@/lib/billing/spendByPersonFacts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status: number) => NextResponse.json(body, { status, headers: noStore });

/**
 * GET ?month=YYYY-MM[&format=csv] — who started a month's AI spend, for chargeback. Workspace owners
 * and admins only (it names people); this month or one of the 12 before it. Unreadable is 503,
 * never an empty file. Each download is audited as an export.
 */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return reply({ ok: false, error: "workspace_membership_required" }, 403);
  if (!c.roles.some((role) => role === "owner" || role === "admin")) return reply({ ok: false, error: "workspace_admin_required" }, 403);
  if (isolatedRuntimeRequested()) return reply({ ok: false, error: "not_available" }, 404);
  const format = req.nextUrl.searchParams.get("format");
  if (format !== null && format !== "csv" && format !== "json") return reply({ ok: false, error: "invalid_format" }, 400);
  const month = spendMonth(req.nextUrl.searchParams.get("month"), new Date());
  if (!month) return reply({ ok: false, error: "invalid_month", message: "month must be YYYY-MM, this month or one of the 12 before it." }, 400);
  const spend = await readSpendByPerson(String(c.organizationId), month.start, month.end, month.current ? "this month" : `in ${month.label}`);
  if (!spend) return reply({ ok: false, error: "spend_unavailable", message: "V19 can't tell who started the spend right now. Try again shortly." }, 503);
  try {
    await auditRecord({ organizationId: String(c.organizationId) as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: "spend_by_person", correlationId: randomUUID() as CorrelationId, detail: { month: month.key, format: format ?? "csv", lines: spend.lines.length } });
  } catch { /* best-effort */ }
  if (format === "json") return reply({ ok: true, month: month.key, data: spend }, 200);
  return new NextResponse(spendCsv(spend, month), { headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-ai-spend-by-person-${month.key}.csv"`, "X-Content-Type-Options": "nosniff" } });
}
