/**
 * PUT /api/desktop/identity-providers/[id]/enforcement  { enforceSso: boolean, confirm?: boolean }
 * GET the same path: who requiring it would stop now (lib/iam/companySignIn.ts).
 *
 * Turning it on is refused with 409 would_stop_recent_sign_ins while a non-owner member on its domains
 * signed in another way in the last 30 days, or when those sign-ins can't be read, unless confirm is
 * true. Nobody is locked out by surprise.
 *
 * Owner-only. Turns "require company sign-in" on or off for an active provider. When on, people on
 * its verified domains can sign in only through the company IdP; owners stay exempt so a broken
 * IdP can't lock the workspace out. Turning it on signs out the desktop apps of non-owner members on
 * those domains so they sign in again through the company IdP. Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { signOutDesktopsForEnforcement, type EnforcementSignOutDb } from "@/lib/identity/ssoEnforcementSignOut";
import { readEnforcementPreview } from "@/lib/iam/companySignInFacts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "PUT /api/desktop/identity-providers/[id]/enforcement",
    allowApiKey: false,
    requireWorkspaceAdmin: true,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId); const userId = String(session.userId);
  const { id } = await params;
  const body = await request.json().catch(() => null) as { enforceSso?: unknown; confirm?: unknown } | null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof body?.enforceSso !== "boolean") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const enforceSso = body.enforceSso;
  const confirm = body.confirm === true;
  try {
    const owner = await prisma.orgMembership.findFirst({ where: { userId, organizationId, role: "owner", acceptedAt: { not: null } }, select: { id: true } });
    if (!owner) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
    const provider = await prisma.tenantIdentityProvider.findFirst({ where: { id, organizationId }, select: { status: true, revokedAt: true, verifiedDomains: true } });
    if (!provider) return NextResponse.json({ ok: false, error: "identity_provider_not_found" }, { status: 404 });
    if (enforceSso && (provider.status !== "active" || provider.revokedAt)) return NextResponse.json({ ok: false, error: "identity_provider_not_active" }, { status: 409 });
    if (enforceSso && provider.verifiedDomains.length === 0) return NextResponse.json({ ok: false, error: "no_verified_domains" }, { status: 409 });
    if (enforceSso && !confirm) {
      const preview = await readEnforcementPreview(organizationId, provider.verifiedDomains, new Date());
      const stopped = preview?.wouldBeStopped ?? null;
      if (stopped === null || stopped.length > 0) {
        return NextResponse.json({
          ok: false, error: "would_stop_recent_sign_ins", people: stopped,
          message: stopped === null
            ? "V19 couldn't read recent sign-ins, so it can't say who this would stop. Confirm to require company sign-in anyway."
            : `${stopped.length === 1 ? "1 person" : `${stopped.length} people`} on these domains signed in another way in the last 30 days and would have to use company sign-in from now on. Confirm to require it anyway.`,
        }, { status: 409 });
      }
    }
    await prisma.tenantIdentityProvider.updateMany({ where: { id, organizationId }, data: { enforceSso } });
    // Desktop apps signed in some other way stop now; browser sessions are refused per request.
    let desktopSessionsEnded = 0;
    if (enforceSso) {
      try { desktopSessionsEnded = await signOutDesktopsForEnforcement(prisma as unknown as EnforcementSignOutDb, { organizationId, verifiedDomains: provider.verifiedDomains, now: new Date() }); }
      catch { /* best-effort: each desktop request also rechecks membership */ }
    }
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, kind: enforceSso ? "identity.sso_enforced" : "identity.sso_enforcement_removed",
        subjectKind: "identity_provider", subjectId: id,
        summary: enforceSso ? `Required company sign-in for ${provider.verifiedDomains.join(", ")} and signed out ${desktopSessionsEnded} desktop session${desktopSessionsEnded === 1 ? "" : "s"} that used another sign-in` : `Stopped requiring company sign-in for ${provider.verifiedDomains.join(", ")}`,
        actorUserId: userId,
      });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, data: { enforceSso, desktopSessionsEnded } });
  } catch {
    return NextResponse.json({ ok: false, error: "identity_providers_unavailable" }, { status: 503 });
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/identity-providers/[id]/enforcement",
    allowApiKey: false,
    requireWorkspaceAdmin: true,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  try {
    const provider = await prisma.tenantIdentityProvider.findFirst({ where: { id, organizationId }, select: { verifiedDomains: true, enforceSso: true } });
    if (!provider) return NextResponse.json({ ok: false, error: "identity_provider_not_found" }, { status: 404 });
    const preview = provider.verifiedDomains.length ? await readEnforcementPreview(organizationId, provider.verifiedDomains, new Date()) : { wouldBeStopped: [], notSeen: [] };
    if (!preview) return NextResponse.json({ ok: false, error: "identity_providers_unavailable" }, { status: 503 });
    return NextResponse.json({ ok: true, data: { enforceSso: provider.enforceSso, ...preview } });
  } catch {
    return NextResponse.json({ ok: false, error: "identity_providers_unavailable" }, { status: 503 });
  }
}
