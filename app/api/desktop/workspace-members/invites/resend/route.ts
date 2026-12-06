/**
 * POST /api/desktop/workspace-members/invites/resend { email }
 *
 * Sends a pending invitation again with a fresh 7-day link, as the cockpit's Members page does
 * (POST /api/team/invite with resend=1): owners and admins only. The role comes from the pending
 * invite itself, so a resend never changes what the invitee is offered. Nothing is resent for an
 * email with no pending invite (accepted, cancelled or expired), and a new link waits while the
 * workspace is enrolled in Governance, as every new invitation does.
 *
 * When email delivery is not configured the response carries the link so the owner can pass it on
 * themselves; it is never logged.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readPendingWorkspaceInvites } from "@/lib/members/pendingInvites.server";
import { INVITE_LIFETIME_DAYS } from "@/lib/members/pendingInvites";
import { createInviteToken, ASSIGNABLE_ROLES, type InviteRole } from "@/lib/workforce/domains/inviteLinks";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { sendWorkspaceInvite } from "@/lib/auth/emailVerification";
import { readWorkspaceNames } from "@/lib/workspace/workspaceNames";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { id as ids, type CorrelationId } from "@/lib/domain/ids";
import { checkInviteDomain } from "@/lib/iam/emailDomainPolicyServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "POST /api/desktop/workspace-members/invites/resend",
    allowApiKey: false,
    requiredCapability: "members:manage",
  });
  if (!principal) return fail("desktop_session_required", 401);
  const body = await request.json().catch(() => null) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return fail("invalid_email", 400);
  const org = String(principal.organizationId);

  let invite;
  try {
    invite = (await readPendingWorkspaceInvites(org)).find((i) => i.email === email);
  } catch { return fail("invites_unavailable", 503); }
  if (!invite) return fail("invite_not_pending", 404);
  const role = ASSIGNABLE_ROLES.includes(invite.role as InviteRole) ? invite.role as InviteRole : null;
  if (!role) return fail("invalid_role", 409);

  // Allowed email domains: an address the owner has since excluded gets no fresh link.
  const domainCheck = await checkInviteDomain(org, email);
  if (!domainCheck.ok) return fail(domainCheck.error, domainCheck.error === "email_domain_not_allowed" ? 403 : 503);

  // Governance M01: a new invitation link adds privilege, so it waits while enrolled.
  if (!await workspaceUnenrolled(org)) return fail("governance_enrolled_privilege_increase", 409);

  let token: string;
  try {
    token = createInviteToken(org, email, role, String(principal.userId));
  } catch (err) {
    if (err instanceof Error && err.message === "invite_link_secret_missing_or_too_short") return fail("invite_secret_misconfigured", 503);
    throw err;
  }
  const baseUrl = (process.env.NEXTAUTH_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const inviteUrl = `${baseUrl}/accept-invite/${token}`;

  try {
    await recordRequiredAudit({
      organizationId: ids.organization(org),
      actorUserId: ids.user(String(principal.userId)),
      action: "members.invite",
      outcome: "success",
      entityRef: `invite:${email}:${role}`,
      correlationId: `desktop_invite_resend_${Date.now().toString(36)}` as CorrelationId,
      detail: { action: "team_invite_minted", email, role, resend: true, via: "desktop" },
    });
  } catch { return fail("audit_unconfirmed", 503); }

  const workspaceName = (await readWorkspaceNames([org]).catch(() => new Map<string, string>())).get(org) ?? "a V19 workspace";
  const emailed = await sendWorkspaceInvite({ to: email, url: inviteUrl, workspaceName, role }).catch(() => false);
  const expiresAt = new Date(Date.now() + INVITE_LIFETIME_DAYS * 86_400_000).toISOString();
  return NextResponse.json({ ok: true, data: { email, role, emailed, expiresAt, ...(emailed ? {} : { inviteUrl }) } }, { headers: noStore });
}
