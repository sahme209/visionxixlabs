/**
 * POST /api/desktop/runner-jobs/{jobId}/rerun — run a failed, timed-out or cancelled V19 Runner test job again on the same commit.
 * Same rule as the cockpit's Runners page: roles that may apply changes. The membership role decides,
 * read fresh here. Audited by rerunCiJob (ci.job_rerun_requested).
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { rerunTestJob } from "@/lib/ci/ciJobHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", allowApiKey: false, route: "POST /api/desktop/runner-jobs/{id}/rerun" });
  if (!principal) return fail("desktop_session_required", 401);
  const { id } = await params;
  const organizationId = String(principal.organizationId);
  let role: string | undefined;
  try {
    const own = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: principal.userId, organizationId } }, select: { role: true, acceptedAt: true } });
    role = own?.acceptedAt ? String(own.role) : undefined;
  } catch { return fail("ci_unavailable", 503); }
  const out = await rerunTestJob(organizationId, id, { userId: principal.userId, role });
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
