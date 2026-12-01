/**
 * POST /api/desktop/pair/deny { challenge }
 *
 * The signed-in person declines a desktop sign-in request they didn't start (or no longer want).
 * The request ends at once, so the desktop app stops waiting instead of polling until it expires.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { SESSION_CAP_BLOCKED } from "@/lib/desktop/desktopPairingStatus";
import { id as idFactory, newCorrelationId } from "@/lib/domain/ids";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.userId || !ctx.organizationId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { challenge?: unknown };
  const challenge = typeof body.challenge === "string" ? body.challenge.trim() : "";
  if (!challenge || challenge.length > 200) return NextResponse.json({ ok: false, error: "challenge_required" }, { status: 400 });
  const now = new Date();
  const denied = await prisma.desktopPairingChallengeRecord.updateMany({
    where: { id: challenge, status: { in: ["pending", SESSION_CAP_BLOCKED] }, consumedAt: null, sessionId: null, expiresAt: { gt: now } },
    data: { status: "denied", expiresAt: now },
  });
  if (denied.count === 1) {
    await recordAudit({
      organizationId: idFactory.organization(String(ctx.organizationId)), actorUserId: idFactory.user(String(ctx.userId)), actorKind: "user",
      action: "auth.failed", outcome: "blocked", entityRef: `desktop_pairing:${challenge.slice(0, 12)}`, correlationId: newCorrelationId(), source: "live",
      errorCode: "pairing_denied_by_user",
    }).catch(() => undefined);
  }
  return NextResponse.json({ ok: true, status: "denied" });
}
