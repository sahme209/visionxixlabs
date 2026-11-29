import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { deliveryCsv, parseWindowDays } from "@/lib/releaseops/deliveryByRepository";
import { readDeliveryByRepository } from "@/lib/releaseops/deliveryByRepositoryRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** CSV download of delivery metrics per repository for the signed-in workspace. */
export async function GET(req: NextRequest) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  const windowDays = parseWindowDays(req.nextUrl.searchParams.get("windowDays")) ?? 30;
  const data = await readDeliveryByRepository(String(ctx.organizationId), windowDays);
  return new Response(deliveryCsv(data.repositories, windowDays), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="v19-delivery-${windowDays}d.csv"`, "cache-control": "private, no-store" } });
}
