/**
 * GET /api/v1/hosting/apps/{app}/logs — what the app printed (kind=runtime, the default) or the requests it logged
 * (kind=requests), oldest first (what `vxl host logs` prints).
 *   environment  slug or id, or "previews"; all environments when left out
 *   level        runtime: error | warn        status  requests: 5xx | 4xx | slow
 *   find         words that must all appear   lines   1–200 (100)
 *   after        a previous answer's `cursor`: only lines V19 stored since (what --follow asks every few seconds)
 * Without `after` it answers the newest lines of the last 24 hours. Lines are kept 3 days; secret-looking values
 * were masked by the server's agent before they reached V19.
 *
 * Auth: Bearer API key with `hosting:read`. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { parseLogQuery } from "@/lib/hosting/hostingApi";
import { readHostingLogs } from "@/lib/hosting/hostingApiStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/logs");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  const parsed = parseLogQuery(req.nextUrl.searchParams);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers: noStore });
  try {
    const result = await readHostingLogs(auth.organizationId, app, parsed.query);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, kind: result.kind, lines: result.lines, cursor: result.cursor, more: result.more } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
