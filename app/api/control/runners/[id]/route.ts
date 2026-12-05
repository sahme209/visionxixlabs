/** GET /api/control/runners/{jobId} — one test job: steps, log (last 200 KB) and the GitHub comparison. */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    const job = await prisma.ciJob.findFirst({ where: { id, organizationId: String(c.organizationId) }, select: { id: true, owner: true, name: true, commitSha: true, ref: true, prNumber: true, event: true, status: true, pipeline: true, steps: true, logTail: true, createdAt: true, claimedAt: true, finishedAt: true, durationMs: true, exitCode: true, reason: true, statusPosted: true, githubDurationMs: true, githubWorkflow: true, cancelRequested: true } });
    if (!job) return NextResponse.json({ ok: false, error: "job_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: job }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "ci_unavailable" }, { status: 503, headers: noStore });
  }
}
