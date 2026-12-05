import { NextResponse } from "next/server";
import { STATUSPAGE_HEADERS, loadStatuspageSummary } from "@/lib/status/statuspageFeed.server";
import { statuspageStatus } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** The overall V19 status in the Statuspage v2 status.json shape. */
export async function GET() {
  return NextResponse.json(statuspageStatus(await loadStatuspageSummary()), { headers: STATUSPAGE_HEADERS });
}
