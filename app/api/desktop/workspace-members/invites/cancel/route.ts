/**
 * POST /api/desktop/workspace-members/invites/cancel { email }
 *
 * Cancels every pending invitation for an email, as the cockpit's Members page does
 * (POST /api/team/invite/revoke): owners and admins only. The accept page refuses any invite for that
 * address issued before the recorded invite.revoked event.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "POST /api/desktop/workspace-members/invites/cancel",
    allowApiKey: false,
    requiredCapability: "members:manage",
  });
  if (!principal) return fail("desktop_session_required", 401);
  const body = await request.json().catch(() => null) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return fail("invalid_email", 400);
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: principal.organizationId, kind: "invite.revoked", subjectKind: "invitation", subjectId: email, summary: `Cancelled pending invitations for ${email}`, actorUserId: principal.userId });
  } catch { return fail("audit_unconfirmed", 503); }
  return NextResponse.json({ ok: true, data: { email, cancelled: true } }, { headers: noStore });
}
