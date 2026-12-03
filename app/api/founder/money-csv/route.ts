import { NextResponse } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";
import { monthlyMoneyCsv } from "@/lib/founder/monthlyMoney";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/** GET: money by month for the last 12 months as CSV. Founder only; anyone else gets 404. */
export async function GET(): Promise<NextResponse> {
  if (!await founderContext()) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
  const now = new Date();
  const r = await readMonthlyMoney(now);
  if (!r) return NextResponse.json({ ok: false, error: "money_unavailable" }, { status: 503, headers: noStore });
  return new NextResponse(monthlyMoneyCsv(r.money, now), {
    headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-money-by-month-${now.toISOString().slice(0, 10)}${r.testMode ? "-test-mode" : ""}.csv"` },
  });
}
