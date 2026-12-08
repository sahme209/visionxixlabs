/**
 * GET /api/desktop/guard   Every production environment with its production guard state and the environment-wide
 *                          rules report (no deploy in hand, so "proven below production" reads as checked per deploy).
 *                          For the desktop Deploy header line and "Needs you" (guard holding deploys because a Watch
 *                          service or an on-call rotation is missing). Reading changes nothing; the guard is switched
 *                          on and off in the cockpit (Watch → Production guard). Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { guardOverview } from "@/lib/guard/guardServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/guard", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  try {
    const rows = await guardOverview(String(session.organizationId));
    const environments = rows.map((r) => ({ environmentId: r.environmentId, name: r.name, on: r.on, soakMinutes: r.soakMinutes, report: r.report }));
    return NextResponse.json({ ok: true, data: { environments } }, { headers: noStore });
  } catch {
    return fail("guard_unavailable", 503);
  }
}
