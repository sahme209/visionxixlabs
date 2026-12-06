/**
 * GET /api/control/reach?approval=<id> | ?gateway=<id>
 *
 * The cockpit's Reach picture on an approval (Governance → Approvals, Agent gateway): what the change touches
 * in its environment and what happened the last times it shipped there (lib/reach), with the reach already
 * recorded on its decisions. Any member of the workspace. Read-only; names, versions and commits only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { readReach } from "@/lib/reach/reachRead";
import { listReachRecords } from "@/lib/reach/reachStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const approval = request.nextUrl.searchParams.get("approval"); const gateway = request.nextUrl.searchParams.get("gateway");
  const ref = approval && ID.test(approval) ? { kind: "approval" as const, id: approval } : gateway && ID.test(gateway) ? { kind: "gateway" as const, id: gateway } : null;
  if (!ref) return NextResponse.json({ ok: false, error: "invalid_subject" }, { status: 400, headers: noStore });
  const organizationId = String(c.organizationId);
  try {
    const data = await readReach(organizationId, ref);
    if (!data) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { reach: data, records: await listReachRecords(organizationId, [ref.id]) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "reach_unavailable" }, { status: 503, headers: noStore });
  }
}
