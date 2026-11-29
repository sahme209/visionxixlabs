import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import type { EnterpriseDb, OverviewReaders, Result } from "./enterpriseService";

export const enterpriseDb = () => prisma as unknown as EnterpriseDb;

/** A paired desktop session with current workspace membership; API keys never manage enterprises. */
export async function enterpriseSession(request: NextRequest, route: string) {
  const s = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false, requireWorkspaceMembership: true });
  return s ? { userId: String(s.userId), organizationId: String(s.organizationId), role: s.role ?? null } : null;
}
export const unauthorized = () => NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
export function respond<T>(r: Result<T>): NextResponse {
  return r.ok ? NextResponse.json({ ok: true, data: r.data }, { headers: { "Cache-Control": "private, no-store" } }) : NextResponse.json({ ok: false, error: r.error }, { status: r.status });
}
/** A unique-constraint race (two links at once) becomes a clear conflict. */
export function conflictOr(e: unknown): NextResponse {
  if (e && typeof e === "object" && (e as { code?: string }).code === "P2002") return NextResponse.json({ ok: false, error: "workspace_already_in_enterprise" }, { status: 409 });
  throw e;
}

export const overviewReaders: OverviewReaders = {
  async ownerEmail(organizationId) {
    const m = await prisma.orgMembership.findFirst({ where: { organizationId, role: "owner", acceptedAt: { not: null } }, select: { userId: true } });
    if (!m) return null;
    const u = await prisma.user.findUnique({ where: { id: m.userId }, select: { email: true } });
    return u?.email ?? null;
  },
  members: (organizationId) => prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
  async sso(organizationId) {
    return prisma.tenantIdentityProvider.findMany({ where: { organizationId, revokedAt: null }, select: { protocol: true, status: true } }).then((r) => r.map((x) => ({ protocol: String(x.protocol), status: x.status })));
  },
  async scim(organizationId) {
    const [active, deprovisioned] = await Promise.all([
      prisma.scimProvisionedIdentity.count({ where: { organizationId, scimActive: true } }),
      prisma.scimProvisionedIdentity.count({ where: { organizationId, scimActive: false } }),
    ]);
    return { active, deprovisioned };
  },
  async deployments(organizationId, since) {
    const [total, failed, last] = await Promise.all([
      prisma.deploymentExecution.count({ where: { organizationId, createdAt: { gte: since } } }),
      prisma.deploymentExecution.count({ where: { organizationId, createdAt: { gte: since }, status: "completed", NOT: { conclusion: "success" } } }),
      prisma.deploymentExecution.findFirst({ where: { organizationId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    ]);
    return { total, failed, last: last?.createdAt ?? null };
  },
};
