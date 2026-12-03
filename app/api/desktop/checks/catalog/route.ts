/** Read-only for the desktop app's Checks screen: every deployment check in the workspace with its latest result. */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { CHECK_STAGES, MAX_CHECKS_PER_WORKSPACE } from "@/lib/releaseops/deploymentChecks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/checks/catalog", allowApiKey: false, requiredCapability: "workspace:read" });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, ...noStore });
  const organizationId = principal.organizationId;
  try {
    const rows = await prisma.deploymentCheck.findMany({ where: { organizationId }, orderBy: { key: "asc" }, take: MAX_CHECKS_PER_WORKSPACE, select: { key: true, name: true, kind: true, stage: true, mode: true, enabled: true, version: true, updatedAt: true } });
    const order = (stage: string) => { const i = (CHECK_STAGES as readonly string[]).indexOf(stage); return i < 0 ? CHECK_STAGES.length : i; };
    // Latest result per check is evidence, not the list itself: a read failure only hides it.
    const results = await Promise.resolve().then(() => prisma.deploymentCheckResult.findMany({ where: { organizationId }, orderBy: { reportedAt: "desc" }, take: 500, select: { checkKey: true, status: true, reportedAt: true, releaseRef: true, runUrl: true } })).catch(() => null);
    const latest = new Map<string, { status: string; reportedAt: string; commit: string | null; runUrl: string | null }>();
    for (const r of results ?? []) if (!latest.has(r.checkKey)) latest.set(r.checkKey, { status: r.status, reportedAt: r.reportedAt.toISOString(), commit: r.releaseRef, runUrl: r.runUrl });
    const checks = [...rows].sort((a, b) => order(a.stage) - order(b.stage) || a.key.localeCompare(b.key))
      .map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString(), latest: results === null ? undefined : latest.get(c.key) ?? null }));
    return NextResponse.json({ ok: true, data: { canEdit: principal.capabilities.includes("policy:manage"), checks, resultsAvailable: results !== null } }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "deployment_checks_unavailable" }, { status: 503, ...noStore });
  }
}
