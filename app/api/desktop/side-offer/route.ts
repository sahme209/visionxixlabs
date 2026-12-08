/**
 * GET /api/desktop/side-offer — the cards the desktop side menu (☰) may show, most urgent first.
 * Same cards and rules as the cockpit (lib/billing/sideOffer.ts); actions open the cockpit page.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readSideOffers } from "@/lib/billing/sideOfferRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/side-offer", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const offers = await readSideOffers(String(session.organizationId), { canManage: session.role === "owner" || session.role === "admin" }).catch(() => []);
  return NextResponse.json({ ok: true, data: { offers } }, { headers: { "cache-control": "no-store" } });
}
