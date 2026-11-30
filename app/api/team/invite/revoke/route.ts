/**
 * POST /api/team/invite/revoke (form: email)
 *
 * Owner/admin cancels every pending invitation for an email. The accept page refuses any invite
 * for that address issued before now (it checks invite.revoked events by email). Form post,
 * 303 back to Members.
 */
import { NextResponse } from "next/server";
import { requireContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { publicUrl } from "@/lib/http/publicUrl";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const allowed = [new URL(req.url).origin, (() => { try { return new URL(process.env.NEXTAUTH_URL ?? "").origin; } catch { return null; } })()];
  if (!origin || !allowed.includes(origin)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const ctx = await requireContext();
  const org = String(ctx.organizationId);
  const f = await req.formData();
  const raw = f.get("email");
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !email.includes("@")) return NextResponse.redirect(publicUrl("/control/members?error=invalid_email", req), 303);
  const me = ctx.userId ? await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: String(ctx.userId), organizationId: org } }, select: { role: true, acceptedAt: true } }).catch(() => null) : null;
  if (!me?.acceptedAt || (me.role !== "owner" && me.role !== "admin")) return NextResponse.redirect(publicUrl("/control/members?error=insufficient_permission", req), 303);
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: org, kind: "invite.revoked", subjectKind: "invitation", subjectId: email, summary: `Cancelled pending invitations for ${email}`, actorUserId: String(ctx.userId) });
  } catch {
    return NextResponse.redirect(publicUrl("/control/members?error=audit_unconfirmed", req), 303);
  }
  return NextResponse.redirect(publicUrl("/control/members?notice=invite_cancelled", req), 303);
}
