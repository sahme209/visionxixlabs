/**
 * GET /api/control/side-offer — the cards the cockpit side menu (☰) may show, most urgent first.
 * The menu shows only the first one this person has not dismissed. Read-only; members get only
 * free cards, owners and admins also the paid ones they could buy. See lib/billing/sideOffer.ts.
 */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { readSideOffers } from "@/lib/billing/sideOfferRead";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

export async function GET() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const offers = await readSideOffers(String(c.organizationId), { canManage: isAdminOrOwner({ email: c.email, roles: c.roles }) }).catch(() => []);
  return NextResponse.json({ ok: true, offers }, { headers: noStore });
}
