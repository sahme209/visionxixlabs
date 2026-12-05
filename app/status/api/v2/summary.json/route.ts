import { NextResponse } from "next/server";
import { STATUSPAGE_HEADERS, loadStatuspageSummary } from "@/lib/status/statuspageFeed.server";

export const dynamic = "force-dynamic";

/** V19 status in the Statuspage v2 summary.json shape, for status aggregators and chat integrations. */
export async function GET() {
  return NextResponse.json(await loadStatuspageSummary(), { headers: STATUSPAGE_HEADERS });
}
