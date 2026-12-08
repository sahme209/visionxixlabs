/**
 * /accept-invite/[token] — Phase 639.
 *
 * Receives a signed invite token. Validates the signature + expiry,
 * then either:
 *   · If invitee is signed in with the matching email: creates the
 *     OrgMembership row and redirects to the workspace dashboard.
 *   · If signed out: offers sign-in, or creating an account for the invited email
 *     to come back here.
 *   · If signed in with a different email: shows a friendly error
 *     asking them to sign in with the invited email.
 */

import { InviteSignup } from "./InviteSignup";
import Link from "next/link";
import { ShieldCheckIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { inviteRevokedBy, validateInviteToken, ROLE_LABEL, type InviteRole } from "@/lib/workforce/domains/inviteLinks";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import { id as ids } from "@/lib/domain/ids";
import type { CorrelationId } from "@/lib/domain/ids";
import { claimInvitedOrganizationSeat, type OrganizationSeatClaimRepo } from "@/lib/billing/organizationSeatClaim";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { checkInviteDomain } from "@/lib/iam/emailDomainPolicyServer";
import { readWorkspaceNames } from "@/lib/workspace/workspaceNames";

export const dynamic = "force-dynamic";

export default async function AcceptInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const validation = validateInviteToken(token);

  if (!validation.ok || !validation.payload) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="rounded-md border border-rose-500/20 bg-rose-500/4 p-6 text-center">
          <ExclamationTriangleIcon className="h-8 w-8 text-rose-300 mx-auto mb-3" />
          <p className="text-[15px] font-medium text-zinc-100 mb-2">
            {validation.error === "expired" ? "This invitation has expired" :
              validation.error === "bad_signature" ? "This invitation link isn't genuine" :
              "This invitation link is incomplete"}
          </p>
          <p className="text-[13px] leading-6 text-zinc-400">
            {validation.error === "malformed" || validation.error !== "expired" && validation.error !== "bad_signature" ? "Check that you copied the whole link, or ask the person who invited you to send a new one." : "Ask the person who invited you to send a new invitation from Members."}
          </p>
        </div>
      </div>
    );
  }

  const { organizationId, email, role, invitedByUserId } = validation.payload;

  // Revocation (A7.21): a removal of this email or a revoked invite after issue voids the link. Fail closed if unreadable.
  const revocation = await prisma.auditEvent.findMany({ where: { organizationId, kind: { in: ["member.removed", "invite.revoked"] }, subjectId: { in: [email.toLowerCase(), validation.payload.nonce] } }, select: { kind: true, subjectId: true, createdAt: true }, take: 50 })
    .then((events) => inviteRevokedBy(validation.payload!, events)).catch(() => "unverifiable" as const);
  if (revocation) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="rounded-md border border-rose-500/20 bg-rose-500/4 p-6 text-center">
          <ExclamationTriangleIcon className="h-8 w-8 text-rose-300 mx-auto mb-3" />
          <p className="text-[15px] font-medium text-zinc-100 mb-2">{revocation === "unverifiable" ? "This invitation couldn't be checked right now" : "This invitation was cancelled"}</p>
          <p className="text-[13px] leading-6 text-zinc-400">{revocation === "unverifiable" ? "Nothing was changed. Try the link again in a minute." : "Ask the person who invited you to send a new invitation."}</p>
        </div>
      </div>
    );
  }

  const ctx = await currentContext();

  // Not signed in? Send them through auth and bring them back here.
  if (!ctx.isAuthenticated || !ctx.email) {
    // Let a new teammate create an account for the invited email right here (no desktop app needed).
    const { workspaceName, inviterName } = await inviteNames(organizationId, invitedByUserId);
    return <InviteSignup token={token} email={email} role={ROLE_LABEL[role as InviteRole]?.label ?? role} roleDescription={ROLE_LABEL[role as InviteRole]?.description} workspaceLabel={workspaceName ?? "your team's V19 workspace"} inviterName={inviterName} />;
  }

  // Signed in as a different email? Friendly explanation.
  if (ctx.email.toLowerCase() !== email.toLowerCase()) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="rounded-md border border-white/20 bg-white/4 p-6 text-center">
          <ExclamationTriangleIcon className="h-8 w-8 text-zinc-300 mx-auto mb-3" />
          <p className="text-[15px] font-medium text-zinc-100 mb-2">
            This invitation is for <span className="text-zinc-100">{email}</span>
          </p>
          <p className="text-[13px] leading-6 text-zinc-400 mb-4">
            You&apos;re signed in as <span className="text-zinc-200">{ctx.email}</span>. Sign out, then open this link again and sign in with the invited email to accept.
          </p>
          <Link href="/api/auth/signout" className="inline-flex min-h-9 items-center rounded-lg border border-white/20 px-4 text-[13px] font-medium text-zinc-100 hover:border-white/40 hover:bg-white/5 transition-colors">
            Sign out
          </Link>
        </div>
      </div>
    );
  }

  // Governance M01: joining adds privilege, so an invitation minted before
  // enrollment cannot be used while the workspace is enrolled.
  if (!await workspaceUnenrolled(organizationId)) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="rounded-md border border-white/12 bg-white/2 p-6 text-center">
          <p className="text-sm text-zinc-200">This workspace is enrolled in Governance, so new members are paused until membership changes have reviewed Governance coverage.</p>
          <p className="mt-2 text-xs text-zinc-400">Nothing was changed. Ask a workspace admin when invitations reopen.</p>
        </div>
      </div>
    );
  }

  // Allowed email domains: a link sent before the owner limited invitations can't add an address the
  // list now excludes. Someone who already joined (a reload of this page) is left alone.
  const domainCheck = await checkInviteDomain(organizationId, email);
  if (!domainCheck.ok) {
    const joined = await Promise.resolve().then(() => prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: String(ctx.userId), organizationId } }, select: { acceptedAt: true } })).catch(() => null);
    if (!joined?.acceptedAt) {
      return (
        <div className="max-w-xl mx-auto px-4 py-16">
          <div className="rounded-md border border-white/12 bg-white/2 p-6 text-center">
            <p className="text-sm text-zinc-200">{domainCheck.error === "email_domain_not_allowed"
              ? "This workspace only accepts invitations for its company email domains, and this address isn't one of them."
              : "This invitation couldn't be checked against the workspace's allowed email domains right now. Try again in a minute."}</p>
            <p className="mt-2 text-xs text-zinc-400">Nothing was changed. Ask a workspace admin to invite your company email address.</p>
          </div>
        </div>
      );
    }
  }

  // Permission check passed. Create or update the membership.
  const correlationId = `team_accept_${Date.now().toString(36)}` as CorrelationId;
  let currentRole: InviteRole = role as InviteRole;
  let result: "created" | "already_member" | "seat_limit" | "error" = "error";
  let alreadyMemberBefore = false;
  try {
    const claim = await claimInvitedOrganizationSeat(prisma as unknown as OrganizationSeatClaimRepo, {
      userId: String(ctx.userId), organizationId, role: role as InviteRole, invitedBy: invitedByUserId,
    });
    if (claim.ok) currentRole = claim.role as InviteRole;
    result = claim.ok ? (claim.alreadyMember ? "already_member" : "created") : claim.error === "seat_limit_exhausted" ? "seat_limit" : "error";
    if (result === "already_member") {
      // Signing in can load this page twice; a membership this invite created moments ago is still a
      // fresh join, so welcome the person instead of saying they were already a member.
      const joined = await Promise.resolve().then(() => prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: String(ctx.userId), organizationId } }, select: { acceptedAt: true, invitedBy: true } })).catch(() => null);
      if (joined?.acceptedAt && joined.invitedBy === invitedByUserId && Date.now() - joined.acceptedAt.getTime() < 10 * 60_000) result = "created";
      else alreadyMemberBefore = true;
    }
  } catch (err) {
    console.warn("[accept-invite] failed:", err instanceof Error ? err.message : err);
    result = "error";
  }

  // One audit record per real acceptance: a reload of an already-accepted invite records nothing new.
  if (!alreadyMemberBefore && !(result === "created" && await recentlyAudited(organizationId, email))) void auditRecord({
    organizationId: ids.organization(organizationId),
    actorUserId: ctx.userId ? ids.user(String(ctx.userId)) : undefined,
    action: "members.invite",
    outcome: result === "error" || result === "seat_limit" ? "failure" : "success",
    entityRef: `membership:${email}:${role}`,
    correlationId,
    detail: { action: "team_invite_accepted", email, role, result },
  });

  if (result === "error" || result === "seat_limit") {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="rounded-md border border-rose-500/20 bg-rose-500/4 p-6 text-center">
          <ExclamationTriangleIcon className="h-8 w-8 text-rose-300 mx-auto mb-3" />
          <p className="text-[15px] font-medium text-zinc-100 mb-2">{result === "seat_limit" ? "This workspace has no free seat" : "You couldn't be added just now"}</p>
          <p className="text-[13px] leading-6 text-zinc-400">{result === "seat_limit" ? "A workspace owner can add a seat in Usage & billing, then open this link again." : "Nothing was changed. Open this link again in a minute, or ask a workspace owner to check your access."}</p>
        </div>
      </div>
    );
  }

  // Success — land them in the workspace dashboard.
  return (
    <div className="max-w-xl mx-auto px-4 py-16">
      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/6 p-6 text-center">
        <ShieldCheckIcon className="h-8 w-8 text-emerald-300 mx-auto mb-3" />
        <p className="text-[17px] font-medium text-zinc-100 mb-2">
          {result === "created" ? `Welcome to ${(await inviteNames(organizationId, invitedByUserId)).workspaceName ?? "the workspace"}` : "You're already a member of this workspace"}
        </p>
        <p className="text-[13px] text-zinc-400 mb-1">
          Your role: <span className="text-zinc-100">{ROLE_LABEL[currentRole]?.label ?? "Member"}</span>
        </p>
        <p className="text-[13px] text-zinc-500 leading-6 mb-5">
          {ROLE_LABEL[currentRole]?.description}
        </p>
        <form action="/api/account/workspace" method="post"><input type="hidden" name="organizationId" value={organizationId} /><button type="submit" className="inline-flex min-h-10 items-center rounded-lg bg-white px-5 text-[14px] font-medium text-zinc-950 hover:bg-zinc-200 transition-colors">
          Open the workspace
        </button></form>
      </div>
    </div>
  );
}

/** True when an acceptance for this email was audited in the last 10 minutes (a page reload). */
async function recentlyAudited(organizationId: string, email: string): Promise<boolean> {
  const rows = await Promise.resolve().then(() => prisma.secureAuditRecord.findMany({ where: { organizationId, action: "members.invite", occurredAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { detail: true }, take: 50 })).catch(() => []);
  return rows.some((r) => { const d = r.detail as Record<string, unknown> | null; return d?.action === "team_invite_accepted" && d.email === email && d.result === "created"; });
}

/** The workspace's chosen name and the inviter's name, so the page says who is asking. Best-effort: unreadable means "not shown". */
async function inviteNames(organizationId: string, invitedByUserId: string | undefined): Promise<{ workspaceName: string | null; inviterName: string | null }> {
  const [names, inviter] = await Promise.all([
    Promise.resolve().then(() => readWorkspaceNames([organizationId])).catch(() => null),
    invitedByUserId ? Promise.resolve().then(() => prisma.user.findUnique({ where: { id: String(invitedByUserId) }, select: { name: true, email: true } })).catch(() => null) : Promise.resolve(null),
  ]);
  const workspaceName = names?.get(organizationId) ?? null;
  const inviterName = inviter ? (inviter.name?.trim() || inviter.email) : null;
  return { workspaceName: workspaceName?.trim() || null, inviterName };
}
