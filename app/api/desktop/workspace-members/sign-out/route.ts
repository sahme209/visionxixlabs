/**
 * POST /api/desktop/workspace-members/sign-out { userId } | { everyone: true }
 *
 * The desktop app's "Sign out everywhere", with the same rules as the cockpit's Members page
 * (POST /api/control/members/sign-out), through the same service (lib/auth/workspaceSignOutService.ts):
 * owners and admins only, never yourself, only an owner can sign out an owner or everyone else.
 * The membership role decides, read fresh here, never a time-limited elevation. Audited and raised
 * as a security alert by the service.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { workspaceSignOut } from "@/lib/auth/workspaceSignOutServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "POST /api/desktop/workspace-members/sign-out",
    allowApiKey: false,
    requiredCapability: "members:manage",
  });
  if (!principal) return fail("desktop_session_required", 401);
  const body = await request.json().catch(() => null) as { userId?: unknown; everyone?: unknown } | null;
  const everyone = body?.everyone === true;
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  if (!everyone && (!userId || userId.length > 64)) return fail("invalid_payload", 400);
  const organizationId = principal.organizationId;
  let role: string | undefined;
  try {
    const own = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: principal.userId, organizationId } }, select: { role: true, acceptedAt: true } });
    role = own?.acceptedAt ? String(own.role) : undefined;
  } catch { return fail("sign_out_unavailable", 503); }
  try {
    const r = await workspaceSignOut.signOut(organizationId, { userId: principal.userId, role }, everyone ? "everyone" : { userId });
    return r.ok ? NextResponse.json({ ok: true, data: { desktopSessionsEnded: r.desktopSessionsEnded } }, { headers: noStore }) : fail(r.error, r.status);
  } catch { return fail("sign_out_unavailable", 503); }
}
