/** GET: refresh one runbook run from GitHub and return its status. Members can read. */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { observeRunbookRun } from "@/lib/releaseops/runbookRuns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  try {
    const r = await observeRunbookRun(String(c.organizationId), id);
    return r.ok ? NextResponse.json({ ok: true, data: r.data }, { headers: noStore }) : NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "runbook_runs_unavailable" }, { status: 503, headers: noStore });
  }
}
