/** GET /api/desktop/runner-jobs/{jobId} — one V19 Runner test job (same reader as the cockpit). */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readTestJob } from "@/lib/ci/ciJobHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "github:read", allowApiKey: false, route: "GET /api/desktop/runner-jobs/{id}" });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const { id } = await params;
  const out = await readTestJob(String(principal.organizationId), id);
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
