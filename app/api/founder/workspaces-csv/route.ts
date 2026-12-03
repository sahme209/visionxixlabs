import { NextResponse, type NextRequest } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { readCustomers } from "@/lib/founder/founderWorkspace";
import { customerList, customerListCsv, parseFilter, parseSort } from "@/lib/founder/customerList";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/** GET: the workspace list as CSV, with the same filter and sort as the page. Founder only; anyone else gets 404. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!await founderContext()) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
  const all = await readCustomers();
  if (!all) return NextResponse.json({ ok: false, error: "workspaces_unavailable" }, { status: 503, headers: noStore });
  const filter = parseFilter(req.nextUrl.searchParams.get("filter")), sort = parseSort(req.nextUrl.searchParams.get("sort"));
  const list = customerList(all, filter, sort, 10_000);
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(customerListCsv(list), {
    headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-workspaces-${filter.replaceAll("_", "-")}-${day}.csv"` },
  });
}
