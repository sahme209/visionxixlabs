/**
 * PUT /api/desktop/identity-providers/[id]/enforcement  { enforceSso: boolean }
 *
 * Owner-only. Turns "require company sign-in" on or off for an active provider. When on, people on
 * its verified domains can sign in only through the company IdP; owners stay exempt so a broken
 * IdP can't lock the workspace out. Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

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
  const body = await request.json().catch(() => null) as { enforceSso?: unknown } | null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof body?.enforceSso !== "boolean") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const enforceSso = body.enforceSso;
  try {
    const owner = await prisma.orgMembership.findFirst({ where: { userId, organizationId, role: "owner", acceptedAt: { not: null } }, select: { id: true } });
    if (!owner) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
    const provider = await prisma.tenantIdentityProvider.findFirst({ where: { id, organizationId }, select: { status: true, revokedAt: true, verifiedDomains: true } });
    if (!provider) return NextResponse.json({ ok: false, error: "identity_provider_not_found" }, { status: 404 });
    if (enforceSso && (provider.status !== "active" || provider.revokedAt)) return NextResponse.json({ ok: false, error: "identity_provider_not_active" }, { status: 409 });
    if (enforceSso && provider.verifiedDomains.length === 0) return NextResponse.json({ ok: false, error: "no_verified_domains" }, { status: 409 });
    await prisma.tenantIdentityProvider.updateMany({ where: { id, organizationId }, data: { enforceSso } });
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, kind: enforceSso ? "identity.sso_enforced" : "identity.sso_enforcement_removed",
        subjectKind: "identity_provider", subjectId: id,
        summary: enforceSso ? `Required company sign-in for ${provider.verifiedDomains.join(", ")}` : `Stopped requiring company sign-in for ${provider.verifiedDomains.join(", ")}`,
        actorUserId: userId,
      });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, data: { enforceSso } });
  } catch {
    return NextResponse.json({ ok: false, error: "identity_providers_unavailable" }, { status: 503 });
  }
}
