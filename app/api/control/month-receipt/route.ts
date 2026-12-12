import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { isolatedRuntimeRequested } from "@/lib/billing/isolatedApplication/runtime";
import { receiptCsv } from "@/lib/billing/monthReceipt";
import { readMonthReceipt } from "@/lib/billing/monthReceiptRead";
import { spendMonth } from "@/lib/billing/spendByPerson";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status: number) => NextResponse.json(body, { status, headers: noStore });

/**
 * GET ?month=YYYY-MM[&format=csv] — one month's receipt for the books: what was paid by card and
 * what was taken from the balance, kept apart. Workspace owners and admins only; this month or
 * one of the 12 before it. A source that couldn't be read is an empty amount marked unavailable
 * in the file, never 0. Each download is audited as an export.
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
  let receipt;
  try {
    receipt = await readMonthReceipt(String(c.organizationId), month);
  } catch {
    return reply({ ok: false, error: "receipt_unavailable", message: "The receipt couldn't be read right now. Try again shortly." }, 503);
  }
  try {
    await auditRecord({ organizationId: String(c.organizationId) as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: "month_receipt", correlationId: randomUUID() as CorrelationId, detail: { month: month.key, format: format ?? "csv", lines: receipt.card.length + receipt.balance.length } });
  } catch { /* best-effort */ }
  if (format === "json") return reply({ ok: true, month: month.key, data: receipt }, 200);
  return new NextResponse(receiptCsv(receipt, month.key), { headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-receipt-${month.key}.csv"`, "X-Content-Type-Options": "nosniff" } });
}
