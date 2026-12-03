/** Read-only for the desktop app's Tenants screen: each tenant, its rollout ring and environments, and what they run now. */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { ringOf } from "@/lib/releaseops/ringGate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;
const MAX_TENANTS = 500;

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/tenants", allowApiKey: false, requiredCapability: "workspace:read" });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, ...noStore });
  const organizationId = principal.organizationId;
  try {
    const [tenants, environments] = await Promise.all([
      prisma.tenant.findMany({ where: { organizationId }, orderBy: [{ ring: "asc" }, { slug: "asc" }], take: MAX_TENANTS, select: { slug: true, name: true, ring: true, archivedAt: true } }),
      prisma.environment.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, tier: true, tags: true }, take: MAX_TENANTS * 6 }),
    ]);
    const tenantEnvs = environments.filter((e) => e.tags.some((t) => t.startsWith("tenant:")));
    const runs = tenantEnvs.length ? await prisma.deploymentExecution.findMany({ where: { organizationId, environmentId: { in: tenantEnvs.map((e) => e.id) }, status: "completed", conclusion: "success" }, orderBy: { createdAt: "desc" }, select: { environmentId: true, repositoryFullName: true, sourceCommitSha: true, sourceRef: true, createdAt: true }, take: 5000 }) : [];
    const current = new Map<string, Map<string, { commit: string | null; ref: string | null; at: string }>>();
    for (const r of runs) {
      const byRepo = current.get(r.environmentId) ?? new Map();
      if (!byRepo.has(r.repositoryFullName)) byRepo.set(r.repositoryFullName, { commit: r.sourceCommitSha, ref: r.sourceRef, at: r.createdAt.toISOString() });
      current.set(r.environmentId, byRepo);
    }
    const view = tenants.map((t) => ({
      slug: t.slug, name: t.name, ring: t.ring, archived: !!t.archivedAt,
      environments: environments.filter((e) => e.tags.includes(`tenant:${t.slug}`)).map((e) => ({
        slug: e.slug, name: e.name, tier: e.tier, ring: ringOf(e.tags),
        releases: [...(current.get(e.id)?.entries() ?? [])].map(([repository, v]) => ({ repository, ...v })),
      })),
    }));
    return NextResponse.json({ ok: true, data: { tenants: view } }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "tenants_unavailable" }, { status: 503, ...noStore });
  }
}
