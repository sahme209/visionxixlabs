/** POST { decision: "approve" | "reject" }: an owner or admin other than the requester decides a runbook run. */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { decideRunbookRun } from "@/lib/releaseops/runbookRuns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { id } = await params;
  const body = await request.json().catch(() => null) as { decision?: unknown; note?: unknown } | null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || (body?.decision !== "approve" && body?.decision !== "reject")) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  try {
    const r = await decideRunbookRun({ organizationId: String(c.organizationId), userId: String(c.userId), roles: c.roles, runId: id, decision: body.decision, ...(typeof body.note === "string" ? { note: body.note } : {}) });
    return r.ok ? NextResponse.json({ ok: true, data: r.data }, { headers: noStore }) : NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "runbook_runs_unavailable" }, { status: 503, headers: noStore });
  }
}
