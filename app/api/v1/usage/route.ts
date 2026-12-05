/**
 * GET /api/v1/usage?view=records|analytics&month=YYYY-MM&status=&offset=&group=&format=csv
 * AI usage for FinOps and cost tools: the same ledger as Control → Usage & billing.
 * records: 50 calls per page (provider, model, tokens, settled cost in cents), newest first; page with offset.
 * analytics: the month's totals by day and by model or provider (group=model|provider).
 * Never returns prompts, who made a call, provider costs or metadata. Scope: usage:read. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { prisma } from "@/lib/db";
import { readUsageAnalytics } from "@/lib/cockpit/usageAnalytics";
import { readUsageRecords, usageCsv } from "@/lib/cockpit/usageRecords";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "cache-control": "private, no-store" };
const invalid = () => NextResponse.json({ ok: false, error: "usage_filter_invalid", message: "Use view=records or analytics, month as YYYY-MM within the last 12 months, status settled|pending|failed, offset in steps of 50, and format=csv only with records." }, { status: 400, headers: noStore });

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "usage:read", correlationId: `v1_usage_${Date.now().toString(36)}`, route: "GET /api/v1/usage" });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus, headers: noStore });
  const q = req.nextUrl.searchParams;
  const view = q.get("view") ?? "records", format = q.get("format");
  if (!["records", "analytics"].includes(view) || (format !== null && (format !== "csv" || view !== "records"))) return invalid();
  try {
    if (view === "analytics") return NextResponse.json({ ok: true, data: await readUsageAnalytics(prisma, auth.organizationId, q) }, { headers: noStore });
    const page = await readUsageRecords(prisma, auth.organizationId, q);
    if (format === "csv") return new Response(usageCsv(page), { headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-usage-${page.month}-page-${page.offset / 50 + 1}.csv"`, "X-Content-Type-Options": "nosniff" } });
    return NextResponse.json({ ok: true, data: page }, { headers: noStore });
  } catch (e) {
    if (e instanceof Error && e.message === "usage_filter_invalid") return invalid();
    return NextResponse.json({ ok: false, error: "usage_unavailable" }, { status: 503, headers: noStore });
  }
}
