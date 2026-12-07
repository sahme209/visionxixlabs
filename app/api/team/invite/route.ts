/**
 * POST /api/team/invite — Phase 639.
 *
 * Mints a signed invite token for a new workspace member. Caller
 * must be owner or admin in this workspace.
 *
 * Returns 303 → /dashboard/team?notice=invite_sent&inviteUrl=... so
 * the operator can copy the URL and send it to the invitee.
 *
 * The actual acceptance happens at /accept-invite/[token] which
 * creates the OrgMembership row after the invitee signs in.
 */

import { publicUrl } from "@/lib/http/publicUrl";
import { sendWorkspaceInvite } from "@/lib/auth/emailVerification";
import { readWorkspaceNames } from "@/lib/workspace/workspaceNames";
import { INVITE_FLASH_COOKIE, INVITE_PENDING_COOKIE, INVITE_LIFETIME_DAYS, encodeInviteFlash, pendingInvites } from "@/lib/members/pendingInvites";
import { NextResponse } from "next/server";
import { requireContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import {
  createInviteToken,
  ASSIGNABLE_ROLES,
  type InviteRole,
} from "@/lib/workforce/domains/inviteLinks";
import { recordRequiredAudit as auditRecord } from "@/lib/audit/requiredAudit";
import { id as ids } from "@/lib/domain/ids";
import type { CorrelationId } from "@/lib/domain/ids";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { checkInviteDomain } from "@/lib/iam/emailDomainPolicyServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function s(v: FormDataEntryValue | null): string { return typeof v === "string" ? v : ""; }

function parseRole(raw: string): InviteRole | null {
  if (ASSIGNABLE_ROLES.includes(raw as InviteRole)) return raw as InviteRole;
  return null;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200;
}

export async function POST(req: Request) {
  const ctx = await requireContext();
  const org = String(ctx.organizationId);
  const f = await req.formData();
  const email = s(f.get("email")).trim().toLowerCase();
  const role = parseRole(s(f.get("role")));
  const correlationId = `team_invite_${Date.now().toString(36)}` as CorrelationId;

  if (!isValidEmail(email)) {
    return NextResponse.redirect(publicUrl("/dashboard/team?error=invalid_email", req), 303);
  }
  if (!role) {
    return NextResponse.redirect(publicUrl("/dashboard/team?error=invalid_role", req), 303);
  }

  // Permission check: caller must be owner or admin in this workspace.
  let canInvite = false;
  try {
    if (ctx.userId) {
      const me = await prisma.orgMembership.findUnique({
        where: {
          userId_organizationId: {
            userId: String(ctx.userId),
            organizationId: org,
          },
        },
        select: { role: true, acceptedAt: true },
      });
      canInvite = Boolean(me?.acceptedAt) && (me?.role === "owner" || me?.role === "admin");
    }
  } catch {
    canInvite = false;
  }
  if (!canInvite) {
    return NextResponse.redirect(publicUrl("/dashboard/team?error=insufficient_permission", req), 303);
  }

  // An owner can limit invitations to company email domains; a mistyped or personal address never gets a link.
  const domainCheck = await checkInviteDomain(org, email);
  if (!domainCheck.ok) {
    return NextResponse.redirect(publicUrl(`/dashboard/team?error=${domainCheck.error}`, req), 303);
  }

  // Inviting someone who is already in the workspace (including yourself) issues a link that can only
  // say "already a member"; refuse it here and point to role changes instead.
  try {
    const invitee = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (invitee) {
      const existing = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: invitee.id, organizationId: org } }, select: { acceptedAt: true } });
      if (existing?.acceptedAt) {
        return NextResponse.redirect(publicUrl(`/dashboard/team?error=${invitee.id === String(ctx.userId) ? "invite_self" : "already_member"}`, req), 303);
      }
    }
  } catch { /* the invite stays safe to accept either way; continue */ }

  // An email with a live invite already: say so and offer resend/cancel instead of silently minting
  // a second link. The form's "Resend" button posts resend=1 to issue a fresh link on purpose.
  if (s(f.get("resend")) !== "1") {
    try {
      const since = new Date(Date.now() - INVITE_LIFETIME_DAYS * 86_400_000);
      const [rows, voids] = await Promise.all([
        prisma.secureAuditRecord.findMany({ where: { organizationId: org, action: "members.invite", outcome: "success", occurredAt: { gte: since } }, orderBy: { occurredAt: "desc" }, take: 200, select: { occurredAt: true, detail: true } }),
        prisma.auditEvent.findMany({ where: { organizationId: org, kind: { in: ["member.removed", "invite.revoked"] }, subjectId: email, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, take: 50, select: { subjectId: true, createdAt: true } }),
      ]);
      const pending = pendingInvites(rows, [], new Date(), new Map(voids.map((v) => [v.subjectId, v.createdAt] as const))).find((i) => i.email === email);
      if (pending) {
        const res = NextResponse.redirect(publicUrl("/dashboard/team?error=invite_pending", req), 303);
        res.cookies.set(INVITE_PENDING_COOKIE, JSON.stringify({ email, role }), { httpOnly: true, secure: publicUrl("/", req).protocol === "https:", sameSite: "strict", path: "/", maxAge: 120 });
        return res;
      }
    } catch { /* pending lookup unavailable; fall through and issue the invite */ }
  }

  // Governance M01: a new invitation adds privilege, so it waits while enrolled.
  if (!await workspaceUnenrolled(org)) {
    return NextResponse.redirect(publicUrl("/dashboard/team?error=governance_enrolled_privilege_increase", req), 303);
  }

  let token: string;
  try {
    token = createInviteToken(org, email, role, String(ctx.userId ?? "system"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    if (msg === "invite_link_secret_missing_or_too_short") {
      return NextResponse.redirect(publicUrl("/dashboard/team?error=secret_misconfigured", req), 303);
    }
    throw err;
  }

  const baseUrl = process.env.NEXTAUTH_URL ?? new URL(req.url).origin;
  const inviteUrl = `${baseUrl.replace(/\/$/, "")}/accept-invite/${token}`;

  try {
    await auditRecord({
      organizationId: ids.organization(org),
      actorUserId: ctx.userId ? ids.user(String(ctx.userId)) : undefined,
      action: "members.invite",
      outcome: "success",
      entityRef: `invite:${email}:${role}`,
      correlationId,
      detail: { action: "team_invite_minted", email, role },
    });
  } catch {
    return NextResponse.redirect(publicUrl("/dashboard/team?error=audit_unconfirmed", req), 303);
  }

  // The link travels in a short-lived, HTTP-only cookie rather than the address bar, so it doesn't
  // end up in browser history, analytics or server logs. Members shows it once.
  const workspaceName = (await readWorkspaceNames([String(org)])).get(String(org)) ?? "a V19 workspace";
  const emailed = await sendWorkspaceInvite({ to: email, url: inviteUrl, workspaceName, role }).catch(() => false);
  const response = NextResponse.redirect(publicUrl(`/dashboard/team?notice=${emailed ? "invite_emailed" : "invite_sent"}`, req), 303);
  response.cookies.set(INVITE_FLASH_COOKIE, encodeInviteFlash({ url: inviteUrl, email, resent: s(f.get("resend")) === "1" }), { httpOnly: true, secure: publicUrl("/", req).protocol === "https:", sameSite: "strict", path: "/", maxAge: 120 });
  return response;
}
