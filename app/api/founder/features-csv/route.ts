import { NextResponse } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { readFeatureAdoption } from "@/lib/founder/founderFeatureAdoption";
import { featureAdoptionCsv } from "@/lib/founder/featureAdoption";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/** GET: feature adoption (last 30 days against the 30 before) as CSV. Founder only; anyone else gets 404. */
export async function GET(): Promise<NextResponse> {
  if (!await founderContext()) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
  const now = new Date();
  const r = await readFeatureAdoption(now).catch(() => null);
  if (!r) return NextResponse.json({ ok: false, error: "features_unavailable" }, { status: 503, headers: noStore });
  return new NextResponse(featureAdoptionCsv(r.adoption, r.capped), {
    headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-feature-adoption-${now.toISOString().slice(0, 10)}.csv"` },
  });
}
