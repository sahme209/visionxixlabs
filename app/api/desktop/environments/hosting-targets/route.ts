/**
 * GET /api/desktop/environments/hosting-targets?environmentId=...
 *
 * Read-only view of the apps this environment runs on the workspace's own rented servers (V19 Hosting):
 * which server, whether it's online, the domains, and the latest rollouts. Servers and targets are
 * added and changed in the web cockpit (Hosting); deploys and rollbacks use Deployments as usual.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { serverHealth } from "@/lib/hosting/hostingKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/environments/hosting-targets", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const environmentId = request.nextUrl.searchParams.get("environmentId") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(environmentId)) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  try {
    const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true } });
    if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
    const targets = await prisma.hostingTarget.findMany({ where: { organizationId, environmentId: env.id }, orderBy: { repositoryFullName: "asc" }, take: 200 });
    const serverIds = [...new Set(targets.map((t) => t.serverId))];
    const [servers, rollouts] = await Promise.all([
      prisma.hostingServer.findMany({ where: { organizationId, id: { in: serverIds } }, select: { id: true, name: true, status: true, lastSeenAt: true } }),
      prisma.hostingRollout.findMany({ where: { organizationId, targetId: { in: targets.map((t) => t.id) } }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, targetId: true, image: true, commitSha: true, status: true, reason: true, createdAt: true, finishedAt: true } }),
    ]);
    const now = new Date();
    const byId = new Map(servers.map((s) => [s.id, s]));
    const data = targets.map((t) => {
      const s = byId.get(t.serverId);
      return {
        id: t.id,
        repositoryFullName: t.repositoryFullName,
        slot: t.slot,
        port: t.port,
        healthPath: t.healthPath,
        domains: t.domains,
        server: s ? { id: s.id, name: s.name, health: serverHealth(s.status, s.lastSeenAt, now), lastSeenAt: s.lastSeenAt } : null,
        rollouts: rollouts.filter((r) => r.targetId === t.id).slice(0, 5).map(({ targetId: _t, ...r }) => r),
      };
    });
    return NextResponse.json({ ok: true, data: { targets: data } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503 });
  }
}
