/**
 * GET /api/v1/watch/signal — V19 Watch's release-health signal: one verdict per watched service for the release live
 * now (healthy | degraded | failing | unknown), with plain reasons, check runs, failures, p95 and, for V19 Hosting apps,
 * real requests and 5xx errors. "unknown" means too little data, never healthy.
 *
 * Query (all optional, combined): service=<id>, environment=<slug>, repository=<owner/name>.
 * `overall` is the worst verdict of the services returned ("unknown" when none match).
 *
 * Auth: Bearer API key with `release_gate:read` (the "is it safe to go on?" scope pipelines already use).
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { readWatchSignals } from "@/lib/watch/watchStore";
import { worstVerdict } from "@/lib/watch/watchKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "release_gate:read", "GET /api/v1/watch/signal");
  if (auth instanceof NextResponse) return auth;
  const q = req.nextUrl.searchParams;
  const service = q.get("service")?.trim() || undefined, environment = q.get("environment")?.trim() || undefined, repository = q.get("repository")?.trim() || undefined;
  if ((service && !ID.test(service)) || (environment && !SLUG.test(environment)) || (repository && !REPO.test(repository))) return NextResponse.json({ ok: false, error: "invalid_query" }, { status: 400, headers: noStore });
  const organizationId = String(auth.organizationId);
  try {
    let environmentId: string | undefined;
    if (environment) {
      const env = await prisma.environment.findFirst({ where: { organizationId, slug: environment }, select: { id: true } });
      if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
      environmentId = env.id;
    }
    const services = await readWatchSignals(organizationId, { serviceId: service, environmentId, repositoryFullName: repository });
    return NextResponse.json({ ok: true, data: { overall: worstVerdict(services.map((s) => s.verdict)), services } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "watch_unavailable" }, { status: 503, headers: noStore });
  }
}
