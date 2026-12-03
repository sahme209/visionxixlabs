import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { sessionNeedsCompanySignIn } from "@/lib/identity/companySignInSession";
import { prisma } from "@/lib/db";
import { createPrivateDesktopSessionService } from "@/lib/desktop/privateDesktopSession";
import { createPrivatePrismaDesktopSessionStore } from "@/lib/desktop/privateDesktopSessionStore.prisma";
import { evaluatePairingPolicy } from "@/lib/desktop/desktopAuthPolicy";
import { SESSION_CAP_BLOCKED } from "@/lib/desktop/desktopPairingStatus";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { newCorrelationId } from "@/lib/domain/ids";

export const dynamic = "force-dynamic";

class PairingExpiredDuringApproval extends Error {}

async function authorizedRequest(request: NextRequest, challengeInput?: string, chosenOrganizationId?: string) {
  let ctx = await currentContext();
  if (ctx.companySignInRequired) {
    return { response: NextResponse.json({ error: "company_sign_in_required", message: "This workspace requires company sign-in. Sign in with your company account, then approve again." }, { status: 403 }) } as const;
  }
  if (!ctx.isAuthenticated || !ctx.userId || !ctx.organizationId) {
    return { response: NextResponse.json({ error: "auth_required" }, { status: 401 }) } as const;
  }
  const userId = ctx.userId;
  // The person may choose another of their workspaces for this desktop; only an accepted membership counts.
  if (chosenOrganizationId && chosenOrganizationId !== String(ctx.organizationId)) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(chosenOrganizationId)) return { response: NextResponse.json({ error: "workspace_invalid" }, { status: 400 }) } as const;
    const membership = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: String(ctx.sessionUserId ?? userId), organizationId: chosenOrganizationId } }, select: { role: true, acceptedAt: true } }).catch(() => null);
    if (!membership?.acceptedAt || !membership.role) return { response: NextResponse.json({ error: "workspace_membership_required", message: "You aren't a member of that workspace." }, { status: 403 }) } as const;
    ctx = { ...ctx, organizationId: chosenOrganizationId as typeof ctx.organizationId, roles: [membership.role] };
    // The chosen workspace may require company sign-in even when the current one doesn't.
    if (ctx.email && await sessionNeedsCompanySignIn({ signInMethod: ctx.signInMethod }, { organizationId: chosenOrganizationId, email: ctx.email, role: membership.role })) {
      return { response: NextResponse.json({ error: "company_sign_in_required", message: "This workspace requires company sign-in. Sign in with your company account, then approve again." }, { status: 403 }) } as const;
    }
  }
  const organizationId = ctx.organizationId!;
  const challenge = (challengeInput ?? request.nextUrl.searchParams.get("challenge"))?.trim();
  if (!challenge) return { response: NextResponse.json({ error: "challenge_required" }, { status: 400 }) } as const;
  const record = await prisma.desktopPairingChallengeRecord.findUnique({ where: { id: challenge } });
  if (!record) return { response: NextResponse.json({ error: "pairing_not_found" }, { status: 404 }) } as const;
  if (record.expiresAt.getTime() <= Date.now()) {
    return { response: NextResponse.json({ error: "pairing_expired" }, { status: 410 }) } as const;
  }
  return { ctx, userId, organizationId, challenge, record } as const;
}

export async function GET(request: NextRequest) {
  const auth = await authorizedRequest(request);
  if ("response" in auth) return auth.response;
  return NextResponse.json({
    ok: true,
    request: {
      deviceLabel: auth.record.deviceLabel,
      platform: auth.record.platform,
      desktopVersion: auth.record.desktopVersion,
      expiresAt: auth.record.expiresAt.toISOString(),
      status: auth.record.status,
    },
    workspace: { label: auth.ctx.workspaceLabel, email: auth.ctx.email },
  });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const correlationId = newCorrelationId();
  const body = await request.json().catch(() => ({})) as { challenge?: unknown; organizationId?: unknown };
  const challenge = typeof body.challenge === "string" ? body.challenge : undefined;
  const auth = await authorizedRequest(request, challenge, typeof body.organizationId === "string" ? body.organizationId : undefined);
  if ("response" in auth) return auth.response;
  if (auth.record.sessionId || auth.record.status === "approved" || auth.record.status === "consumed") {
    return NextResponse.json({ ok: true, status: auth.record.status });
  }

  const decision = await evaluatePairingPolicy(auth.ctx, {
    deviceFingerprint: auth.record.deviceFingerprint,
    deviceLabel: auth.record.deviceLabel,
    platform: auth.record.platform as "macos-arm" | "macos-intel" | "windows" | "linux" | "unknown",
    desktopVersion: auth.record.desktopVersion ?? undefined,
  });
  if (!decision.allowed) {
    try {
      await recordAudit({
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorKind: "user",
        action: "desktop.pair",
        outcome: "blocked",
        entityRef: `desktop_pairing:${auth.challenge}`,
        correlationId,
        source: "live",
        errorCode: decision.code,
        detail: { deviceLabel: auth.record.deviceLabel, platform: auth.record.platform },
      });
    } catch (err) {
      console.error(`[${correlationId}] desktop.pair denial audit failed (best-effort):`, err);
    }
    if (decision.code === "desktop.auth.session_cap") {
      // Let the waiting desktop say why it is stuck. The record stays claimable,
      // so approving again after revoking a session completes this same sign-in.
      await prisma.desktopPairingChallengeRecord.updateMany({
        where: { id: auth.challenge, status: "pending", sessionId: null, consumedAt: null },
        data: { status: SESSION_CAP_BLOCKED },
      }).catch((err: unknown) => console.error(`[${correlationId}] desktop.pair session-cap notice failed (best-effort):`, err));
    }
    return NextResponse.json({ error: decision.code, message: decision.reason, correlationId: String(correlationId) }, { status: 403 });
  }

  const claimedAt = new Date(Date.now());
  if (auth.record.expiresAt <= claimedAt) {
    return NextResponse.json({ error: "pairing_expired" }, { status: 410 });
  }
  try {
    const approved = await prisma.$transaction(async tx => {
      const claimed = await tx.desktopPairingChallengeRecord.updateMany({
        where: {
          id: auth.challenge,
          deviceFingerprint: auth.record.deviceFingerprint,
          status: { in: ["pending", SESSION_CAP_BLOCKED] },
          sessionId: null,
          consumedAt: null,
          expiresAt: { gt: claimedAt },
        },
        data: {
          status: "approving",
          approvedByUserId: auth.userId,
          approvedOrganizationId: auth.organizationId,
        },
      });
      if (claimed.count !== 1) return false;

      const sessionService = createPrivateDesktopSessionService(createPrivatePrismaDesktopSessionStore(tx), () => new Date());
      const session = await sessionService.createDesktopSession({
        userId: auth.userId,
        organizationId: auth.organizationId,
        deviceFingerprint: auth.record.deviceFingerprint,
        deviceLabel: auth.record.deviceLabel,
        platform: auth.record.platform as "macos-arm" | "macos-intel" | "windows" | "linux" | "unknown",
        desktopVersion: auth.record.desktopVersion ?? undefined,
      });
      const approvedAt = new Date(Date.now());
      const finalized = await tx.desktopPairingChallengeRecord.updateMany({
        where: { id: auth.challenge, status: "approving", expiresAt: { gt: approvedAt } },
        data: { status: "approved", sessionId: session.id, approvedAt },
      });
      if (finalized.count !== 1) throw new PairingExpiredDuringApproval();
      return true;
    });
    if (!approved) {
      if (auth.record.expiresAt.getTime() <= Date.now()) {
        return NextResponse.json({ error: "pairing_expired" }, { status: 410 });
      }
      return NextResponse.json({ error: "pairing_already_in_progress" }, { status: 409 });
    }
    try {
      await recordAudit({
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorKind: "user",
        action: "desktop.pair",
        outcome: "success",
        entityRef: `desktop_pairing:${auth.challenge}`,
        correlationId,
        source: "live",
        detail: { deviceLabel: auth.record.deviceLabel, platform: auth.record.platform },
      });
    } catch (err) {
      console.error(`[${correlationId}] desktop.pair success audit failed (best-effort):`, err);
    }
    return NextResponse.json({ ok: true, status: "approved" });
  } catch (error) {
    if (error instanceof PairingExpiredDuringApproval) {
      return NextResponse.json({ error: "pairing_expired" }, { status: 410 });
    }
    console.error(`[${correlationId}] Desktop pairing approval failed`, error);
    try {
      await recordAudit({
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorKind: "user",
        action: "desktop.pair",
        outcome: "failure",
        entityRef: `desktop_pairing:${auth.challenge}`,
        correlationId,
        source: "live",
        errorCode: "pairing_approval_failed",
      });
    } catch (err) {
      console.error(`[${correlationId}] desktop.pair failure audit failed (best-effort):`, err);
    }
    return NextResponse.json({
      error: "pairing_approval_failed",
      message: "The desktop could not be approved. Try again or contact your administrator with the reference below.",
      correlationId: String(correlationId),
    }, { status: 500 });
  }
}
