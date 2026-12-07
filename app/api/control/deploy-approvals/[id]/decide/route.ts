import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { decideDeployApproval } from "@/lib/releaseops/decideDeployApproval";
import { dismissDeployApproval } from "@/lib/releaseops/approvalQueue";
import { recordReachAfterDecision } from "@/lib/reach/reachStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { decision: "approve" | "reject" | "dismiss", note?, reachDigest? }: someone other than the requester decides. When the
 * request's environment names an approver group, only members of that group may decide (any role);
 * otherwise owners and admins.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  const { id } = await params;
  const body = await request.json().catch(() => null) as { decision?: unknown; note?: unknown; reachDigest?: unknown } | null;
  if (body?.decision !== "approve" && body?.decision !== "reject" && body?.decision !== "dismiss") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const organizationId = String(c.organizationId); const userId = String(c.userId);
  // Dismiss: close a request nobody needs (duplicate, out of date) with a reason. Never an approval.
  if (body.decision === "dismiss") {
    const d = await dismissDeployApproval({ organizationId, userId, roles: c.roles, id, note: body.note });
    return d.ok ? NextResponse.json({ ok: true, data: { status: d.status } }) : NextResponse.json({ ok: false, error: d.error }, { status: d.httpStatus });
  }
  const r = await decideDeployApproval({ organizationId, userId, roles: c.roles, id, decision: body.decision, note: body.note });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error, ...(r.message ? { message: r.message } : {}) }, { status: r.httpStatus });
  recordReachAfterDecision({ organizationId, userId, subject: { kind: "approval", id }, decision: body.decision, seenDigest: body.reachDigest });
  return NextResponse.json({ ok: true, data: { status: r.status, approvals: r.approvals, requiredApprovals: r.requiredApprovals, kind: r.kind ?? "deploy" } });
}
