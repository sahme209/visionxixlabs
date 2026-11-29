/** GET /api/desktop/enterprise/[id]/ai-usage?month=YYYY-MM&format=csv — AI spend, budgets and chargeback across the enterprise's workspaces (enterprise admins only). */
import { NextResponse, type NextRequest } from "next/server";
import { chargebackCsv, parseUsageMonth } from "@/lib/enterprise/enterpriseAiUsage";
import { enterpriseDb, enterpriseSession, readEnterpriseAiUsage, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = await enterpriseSession(request, "GET /api/desktop/enterprise/[id]/ai-usage");
  if (!s) return unauthorized();
  const { id } = await params;
  const admin = await enterpriseDb().enterpriseAdmin.findUnique({ where: { enterpriseId_userId: { enterpriseId: id, userId: s.userId } } });
  if (admin?.role !== "owner" && admin?.role !== "admin") return NextResponse.json({ ok: false, error: "enterprise_admin_required" }, { status: 403, headers: noStore });
  const month = parseUsageMonth(request.nextUrl.searchParams.get("month"), new Date());
  if (!month) return NextResponse.json({ ok: false, error: "invalid_month", message: "Use month=YYYY-MM within the last 24 months." }, { status: 400, headers: noStore });
  const usage = await readEnterpriseAiUsage(id, month);
  if (request.nextUrl.searchParams.get("format") === "csv") {
    return new NextResponse(chargebackCsv(usage), { headers: { ...noStore, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="v19-ai-chargeback-${month}.csv"` } });
  }
  return NextResponse.json({ ok: true, data: usage }, { headers: noStore });
}
