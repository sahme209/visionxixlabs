/**
 * GET  /api/desktop/live-truth   For each V19 Watch service: the commit V19 deployed last, the commit the service
 *                                says it serves (from its version address) and whether they agree. Desktop sessions only.
 * POST /api/desktop/live-truth   { action: "check", serviceId }  Read the version address now (at most once a minute).
 * Version addresses are set in the cockpit (Watch → Live truth).
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { checkNow, readLiveTruth } from "@/lib/watch/liveTruthStore";
import { readVersion } from "@/lib/watch/liveTruthProbe";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/live-truth", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  try {
    return NextResponse.json({ ok: true, data: { services: await readLiveTruth(String(session.organizationId)) } }, { headers: noStore });
  } catch {
    return fail("live_truth_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/live-truth", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.action !== "check" || typeof body.serviceId !== "string") return fail("invalid_payload", 400);
  try {
    const r = await checkNow({ organizationId: String(session.organizationId), userId: String(session.userId) }, body.serviceId, readVersion);
    return r.ok ? NextResponse.json({ ok: true, data: { truth: r.truth } }, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 409);
  } catch {
    return fail("live_truth_unavailable", 503);
  }
}
