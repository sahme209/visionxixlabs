import { NextResponse, type NextRequest } from "next/server";

import { newAuditId } from "@/lib/audit/secureAudit";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function authorizedContext() {
  const context = await currentContext();
  if (!context.isAuthenticated || !context.organizationId || !context.userId) return null;
  if (!isAdminOrOwner({ email: context.email, roles: context.roles })) return null;
  return {
    organizationId: String(context.organizationId),
    userId: String(context.userId),
  };
}

export async function GET() {
  const context = await authorizedContext();
  if (!context) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });

  const sessions = await prisma.desktopSessionRecord.findMany({
    where: {
      organizationId: context.organizationId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { lastSeenAt: "desc" },
    select: {
      id: true,
      userId: true,
      deviceLabel: true,
      platform: true,
      desktopVersion: true,
      issuedAt: true,
      expiresAt: true,
      lastSeenAt: true,
    },
  });

  // Who each session belongs to, in words, and whether they are still a member. Best-effort: an unreadable
  // name or membership stays null (unknown) and is never shown as "left".
  const userIds = [...new Set(sessions.map((s) => s.userId))];
  const [users, memberships] = await Promise.all([
    Promise.resolve().then(() => prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } })).catch(() => null),
    Promise.resolve().then(() => prisma.orgMembership.findMany({ where: { organizationId: context.organizationId, userId: { in: userIds }, acceptedAt: { not: null } }, select: { userId: true } })).catch(() => null),
  ]);
  const nameOf = new Map((users ?? []).map((u) => [u.id, u.name?.trim() || u.email]));
  const members = memberships ? new Set(memberships.map((m) => m.userId)) : null;

  return NextResponse.json({ ok: true, data: { sessions: sessions.map((s) => ({ ...s, person: nameOf.get(s.userId) ?? null, member: members ? members.has(s.userId) : null })) } });
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  }
  const context = await authorizedContext();
  if (!context) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });

  const sessionId = request.nextUrl.searchParams.get("id")?.trim();
  if (!sessionId) return NextResponse.json({ ok: false, error: "session_id_required" }, { status: 422 });

  const now = new Date();
  const correlationId = request.headers.get("x-correlation-id")?.trim() || `desktop_revoke_${crypto.randomUUID()}`;
  const revoked = await prisma.$transaction(async (tx) => {
    const result = await tx.desktopSessionRecord.updateMany({
      where: {
        id: sessionId,
        organizationId: context.organizationId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        revokedAt: now,
        revokeReason: "Revoked by a workspace administrator in V19 Control.",
      },
    });
    if (result.count !== 1) return false;

    await tx.secureAuditRecord.create({
      data: {
        id: newAuditId(),
        organizationId: context.organizationId,
        actorUserId: context.userId,
        actorKind: "user",
        action: "desktop.revoke",
        outcome: "success",
        entityRef: `desktop_session:${sessionId}`,
        correlationId,
        source: "live",
        occurredAt: now,
        detail: { authority: "workspace_admin", reason: "manual_revocation" },
      },
    });
    return true;
  });

  if (!revoked) return NextResponse.json({ ok: false, error: "active_session_not_found" }, { status: 404 });
  return NextResponse.json({ ok: true, data: { revoked: sessionId } });
}
