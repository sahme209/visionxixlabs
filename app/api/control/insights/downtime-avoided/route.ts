import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { parseRange } from "@/lib/compliance/changeReport";
import { parseDowntimeParams, readDowntimeAvoided } from "@/lib/insights/downtimeAvoidedRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };

/** GET ?from=&to=&costPerHour=&outageHours=&changeFailureRate= — downtime avoided, for workspace members (JSON download). */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"), new Date());
  if (!range) return NextResponse.json({ ok: false, error: "invalid_range", message: "Use from and to as YYYY-MM-DD, at most 366 days apart." }, { status: 400, headers: noStore });
  const params = parseDowntimeParams(req.nextUrl.searchParams);
  if (!params) return NextResponse.json({ ok: false, error: "invalid_inputs", message: "Enter your cost of an hour of downtime in dollars; recovery hours (0–720) and failure rate (0–1) are optional." }, { status: 400, headers: noStore });
  let result;
  try { result = await readDowntimeAvoided(String(c.organizationId), { ...range, ...params }); } catch { return NextResponse.json({ ok: false, error: "history_unavailable" }, { status: 503, headers: noStore }); }
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error, message: result.message }, { status: 422, headers: noStore });
  const name = `v19-downtime-avoided-${result.report.from.slice(0, 10)}-to-${result.report.to.slice(0, 10)}`;
  return new NextResponse(JSON.stringify(result.report, null, 2), { headers: { ...noStore, "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${name}.json"` } });
}
