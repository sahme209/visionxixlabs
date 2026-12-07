/** GET /api/control/runners/{jobId} — one test job: steps, log (last 200 KB) and the GitHub comparison. */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { readTestJob } from "@/lib/ci/ciJobHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { id } = await params;
  const out = await readTestJob(String(c.organizationId), id);
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
