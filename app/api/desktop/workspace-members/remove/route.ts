/**
 * POST /api/desktop/workspace-members/remove { userId }
 *
 * The desktop app's "Remove from workspace", with the same rules as the cockpit's Members page
 * (POST /api/team/role action=remove): owners and admins only (members:manage), never yourself and
 * never an owner (so the last owner can never be removed; ownership moves through its own hand-off).
 * The removal is audited; API keys the person made are revoked and earlier invites for their email
 * are voided, as on the web.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { id as ids, type CorrelationId } from "@/lib/domain/ids";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { revokeApiKeysMadeBy, type RevokeKeysDb } from "@/lib/security/revokeMemberApiKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "POST /api/desktop/workspace-members/remove",
    allowApiKey: false,
    requiredCapability: "members:manage",
  });
  if (!principal) return fail("desktop_session_required", 401);
  const body = await request.json().catch(() => null) as { userId?: unknown } | null;
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  if (!userId || userId.length > 64) return fail("invalid_payload", 400);
  if (userId === principal.userId) return fail("cannot_remove_self", 409);
  const organizationId = principal.organizationId;
  let target: { id: string; role: string; acceptedAt: Date | null } | null;
  try {
    target = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { id: true, role: true, acceptedAt: true } });
  } catch { return fail("members_unavailable", 503); }
  if (!target?.acceptedAt) return fail("member_not_found", 404);
  if (target.role === "owner") return fail("owner_cannot_be_removed", 409);
  try {
    // Guarded on what was read: a role change in between (for example to owner) refuses instead.
    const removed = await prisma.orgMembership.deleteMany({ where: { id: target.id, organizationId, userId, role: target.role as never, NOT: [{ userId: principal.userId }, { role: "owner" }] } });
    if (removed.count !== 1) return fail("member_changed", 409);
  } catch { return fail("members_unavailable", 503); }
  let auditRecorded = true;
  try {
    await recordRequiredAudit({ organizationId: ids.organization(organizationId), actorUserId: ids.user(principal.userId), action: "members.remove", outcome: "success", entityRef: `membership:${target.id}`, correlationId: `team_role_${randomUUID()}` as CorrelationId, detail: { action: "team_member_removed", priorRole: target.role, source: "desktop" } });
  } catch { auditRecorded = false; }
  let keysRevoked = 0;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    const email = user?.email?.toLowerCase().trim();
    if (email) {
      keysRevoked = await revokeApiKeysMadeBy(prisma as unknown as RevokeKeysDb, { organizationId, email, reason: "The person who made this key was removed from the workspace." });
      if (keysRevoked > 0) await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "api_keys.revoked_on_removal", subjectKind: "membership", subjectId: email, summary: `Revoked ${keysRevoked} API key${keysRevoked === 1 ? "" : "s"} made by the removed member`, actorUserId: principal.userId, detailJson: { count: keysRevoked } });
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "member.removed", subjectKind: "membership", subjectId: email, summary: "Member removed; earlier invites for this email are void", actorUserId: principal.userId });
    }
  } catch { /* best-effort; the membership is already removed */ }
  return NextResponse.json({ ok: true, data: { userId, removed: true, auditRecorded, keysRevoked } }, { headers: noStore });
}
