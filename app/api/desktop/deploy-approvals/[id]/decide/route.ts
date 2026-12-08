/**
 * POST /api/desktop/deploy-approvals/{id}/decide { decision: "approve" | "reject" | "dismiss", note?, reachDigest? }
 * The desktop app's way to decide a deploy approval (it was web-only). Same rules and audit as the
 * cockpit: approver-group members when the environment names a group, otherwise owners and admins.
 * The owner of a one-person workspace may decide their own request here, from a sign-in issued in the
 * last 12 hours (the web cockpit does not offer that exception).
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { decideDeployApproval } from "@/lib/releaseops/decideDeployApproval";
import { dismissDeployApproval } from "@/lib/releaseops/approvalQueue";
import { prisma } from "@/lib/db";
import { recordReachAfterDecision } from "@/lib/reach/reachStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/deploy-approvals/{id}/decide", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  if (session.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "request_not_found" }, { status: 404 });
  const body = await request.json().catch(() => null) as { decision?: unknown; note?: unknown; reachDigest?: unknown } | null;
  if (body?.decision !== "approve" && body?.decision !== "reject" && body?.decision !== "dismiss") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  // Dismiss: close a request nobody needs (duplicate, out of date) with a reason. Never an approval.
  if (body.decision === "dismiss") {
    const d = await dismissDeployApproval({ organizationId: String(session.organizationId), userId: String(session.userId), roles: session.role ? [session.role] : [], id, note: body.note });
    return d.ok ? NextResponse.json({ ok: true, data: { status: d.status } }) : NextResponse.json({ ok: false, error: d.error }, { status: d.httpStatus });
  }
  // When this desktop sign-in was issued: the one-person-workspace self-approval needs a fresh one.
  const record = await prisma.desktopSessionRecord.findFirst({ where: { id: session.id, userId: String(session.userId), organizationId: String(session.organizationId), revokedAt: null }, select: { issuedAt: true } }).catch(() => null);
  const r = await decideDeployApproval({ organizationId: String(session.organizationId), userId: String(session.userId), roles: session.role ? [session.role] : [], id, decision: body.decision, note: body.note, signedInAt: record?.issuedAt ?? null });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error, ...(r.message ? { message: r.message } : {}) }, { status: r.httpStatus });
  // What the change touched is recorded with the decision, with whether this person opened the picture.
  recordReachAfterDecision({ organizationId: String(session.organizationId), userId: String(session.userId), subject: { kind: "approval", id }, decision: body.decision, seenDigest: body.reachDigest });
  return NextResponse.json({ ok: true, data: { status: r.status, approvals: r.approvals, requiredApprovals: r.requiredApprovals, kind: r.kind ?? "deploy" } });
}
