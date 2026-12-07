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
          <p className="text-[14px] text-zinc-100 font-mono mb-2">
            {validation.error === "expired" ? "this invite has expired" :
              validation.error === "bad_signature" ? "invite signature invalid" :
              "invite link malformed"}
          </p>
          <p className="text-[12px] text-zinc-400">
            Ask the workspace admin to mint a fresh invitation.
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
          <p className="text-[14px] text-zinc-100 font-mono mb-2">{revocation === "unverifiable" ? "this invite could not be verified right now" : "this invite is no longer valid"}</p>
          <p className="text-[12px] text-zinc-400">Ask the workspace admin to send a new invitation.</p>
        </div>
      </div>
    );
  }

  const ctx = await currentContext();

  // Not signed in? Send them through auth and bring them back here.
  if (!ctx.isAuthenticated || !ctx.email) {
    // Let a new teammate create an account for the invited email right here (no desktop app needed).
    return <InviteSignup token={token} email={email} role={ROLE_LABEL[role as InviteRole]?.label ?? role} workspaceLabel="your team's V19 workspace" />;
  }

  // Signed in as a different email? Friendly explanation.
  if (ctx.email.toLowerCase() !== email.toLowerCase()) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="rounded-md border border-white/20 bg-white/4 p-6 text-center">
          <ExclamationTriangleIcon className="h-8 w-8 text-zinc-300 mx-auto mb-3" />
          <p className="text-[14px] text-zinc-100 font-mono mb-2">
            this invite is for <span className="text-emerald-300">{email}</span>
          </p>
          <p className="text-[12px] text-zinc-400 mb-4">
            You&apos;re signed in as <span className="font-mono text-zinc-300">{ctx.email}</span>. Sign out and back in with the invited email to accept.
          </p>
          <Link href="/api/auth/signout" className="text-[11px] font-mono uppercase tracking-wider px-3 py-1.5 rounded-full border border-white/30 text-zinc-200 hover:text-white hover:border-white/60 hover:bg-white/10 transition-colors">
            sign out →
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
          <p className="text-[14px] text-zinc-100 font-mono mb-2">{result === "seat_limit" ? "workspace seat limit reached" : "membership creation failed"}</p>
          <p className="text-[12px] text-zinc-400">{result === "seat_limit" ? "A workspace owner can add a seat from Plan & Usage, then you can retry this link." : "Retry shortly or ask a workspace owner to review access."}</p>
        </div>
      </div>
    );
  }

  // Success — land them in the workspace dashboard.
  return (
    <div className="max-w-xl mx-auto px-4 py-16">
      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/6 p-6 text-center">
        <ShieldCheckIcon className="h-8 w-8 text-emerald-300 mx-auto mb-3" />
        <p className="text-[15px] text-zinc-100 font-mono mb-2">
          {result === "created" ? "Welcome to the workspace" : "You're already a member of this workspace"}
        </p>
        <p className="text-[12px] text-zinc-400 mb-1">
          Your role: <span className="text-emerald-300">{ROLE_LABEL[currentRole]?.label ?? "Member"}</span>
        </p>
        <p className="text-[11px] text-zinc-500 leading-relaxed mb-4">
          {ROLE_LABEL[currentRole]?.description}
        </p>
        <form action="/api/account/workspace" method="post"><input type="hidden" name="organizationId" value={organizationId} /><button type="submit" className="text-[11px] font-mono uppercase tracking-wider px-4 py-2 rounded-full border border-emerald-500/30 text-emerald-100 hover:text-white hover:border-emerald-500/60 hover:bg-emerald-500/15 transition-colors inline-block">
          Open workspace →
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
