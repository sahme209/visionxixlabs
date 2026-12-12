/**
 * /control/members — workspace members · Phase 639.
 *
 * Reads OrgMembership rows for the current workspace, surfaces them
 * with role + last-activity, and provides:
 *   · Role-change dropdown per member (admin + owner only)
 *   · Invite-by-email form that mints a signed token via inviteLinks
 *     and emails it (the link is also shown once, from an HTTP-only flash)
 *   · Pending invitations, read from the members.invite audit records
 *     minus members and cancelled or voided invites, with Resend and a
 *     confirmed Cancel
 *
 * The underlying OrgMembership table + OrgRole enum already exist
 * in the Prisma schema. This page surfaces the operator-facing CRUD
 * that was previously "coming soon."
 */

import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { INVITE_FLASH_COOKIE, INVITE_PENDING_COOKIE, INVITE_LIFETIME_DAYS, inviteExpiryLabel, inviteSentLabel, parseInviteFlash, pendingInvites } from "@/lib/members/pendingInvites";
import { cookies } from "next/headers";
import { ROLE_LABEL, ASSIGNABLE_ROLES, type InviteRole } from "@/lib/workforce/domains/inviteLinks";
import { BROWSER_NAVIGATION_FIELDS, matchesBrowserNavigationMembership, parseBrowserNavigationArrival, parseBrowserNavigationIntent } from "@/lib/desktop/browserNavigationIntent";
import { TeamInviteButton } from "@/components/workforce/TeamInviteButton";
import { InviteFields } from "@/components/cockpit/InviteFields";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { CustomRolesPanel } from "@/components/cockpit/CustomRolesPanel";
import { RoleTemplatesPanel } from "@/components/cockpit/RoleTemplatesPanel";
import { findRoleTemplate, templateForRole } from "@/lib/members/roleTemplates";
import { activityLabel, latestActivity, memberActivity, type MemberActivity } from "@/lib/iam/memberActivity";
import { capabilitiesForRole, DESKTOP_CAPABILITIES, type DesktopCapability } from "@/lib/desktop/desktopAuthorization";
import { MAX_EMAIL_DOMAINS, membersOutside } from "@/lib/iam/emailDomainPolicy";
import { readEmailDomains } from "@/lib/iam/emailDomainPolicyServer";
import { Keyholders } from "@/components/cockpit/Keyholders";
import { AccessMap } from "@/components/cockpit/AccessMap";
import { RoleChangeForm } from "@/components/cockpit/RoleChangeForm";
import { explainCell } from "@/lib/iam/accessMap";
import { memberUse } from "@/lib/iam/unusedAccess";
import { readLastUse } from "@/lib/iam/unusedAccessFacts";
import { effectiveRole } from "@/lib/iam/privilegedAccess";
import { DirectoryMatch } from "@/components/cockpit/DirectoryMatch";
import { LeftBehind } from "@/components/cockpit/LeftBehind";
import { CustomRoleHealth } from "@/components/cockpit/CustomRoleHealth";
import { AdminPromotions } from "@/components/cockpit/AdminPromotions";
import { listPromotions } from "@/lib/iam/adminPromotionServer";
import { customRoleHealth } from "@/lib/iam/customRoleHealth";
import { readCustomRoleHealthFacts } from "@/lib/iam/customRoleHealthFacts";
import { leftBehind } from "@/lib/iam/leftBehind";
import { readLeftBehindFacts } from "@/lib/iam/leftBehindFacts";
import { tidyNotice } from "@/lib/iam/leftBehindTidy";
import { directoryMatch, directoryRoleFor } from "@/lib/iam/directoryMatch";
import { readDirectoryFacts } from "@/lib/iam/directoryMatchFacts";
import { CompanySignInCoverage } from "@/components/cockpit/CompanySignInCoverage";
import { companySignIn } from "@/lib/iam/companySignIn";
import { readCompanySignInProviders, readMemberSignIns } from "@/lib/iam/companySignInFacts";

const CAPABILITY_LABEL: Record<DesktopCapability, string> = {
  "workspace:read": "See the workspace",
  "github:read": "Read repositories",
  "github:write": "Propose code changes",
  "agent:approve": "Approve Agent actions",
  "deploy:execute": "Deploy",
  "deploy:production_bypass": "Emergency production bypass",
  "policy:manage": "Change policy and environments",
  "members:manage": "Manage members",
  "connections:manage": "Manage connections",
};

export const dynamic = "force-dynamic";

function isAdminRole(r: string | null | undefined): boolean {
  return r === "owner" || r === "admin";
}

const SIGN_OUT_ERRORS: Record<string, string> = {
  owner_required_for_owner: "Only an owner can sign another owner out. Nothing was changed.",
  owner_required_for_everyone: "Only an owner can sign everyone out. Nothing was changed.",
  cannot_sign_out_yourself: "To end your own sessions, use Sign out. Nothing was changed.",
  member_not_found: "That person isn't a member of this workspace any more. Nothing was changed.",
  invalid_member: "That member couldn't be read. Nothing was changed.",
  sign_out_unavailable: "Signing out couldn't be confirmed. It may have partly completed; try again to make sure.",
};

interface MemberRow {
  id: string;
  userId: string;
  email: string;
  role: string;
  isSelf: boolean;
  acceptedAt: Date | null;
  invitedBy: string | null;
  providerScopes: string[];
  customRoleId: string | null;
  activity: MemberActivity;
  lastActiveAt: Date | null;
}

const INVITE_ERRORS: Record<string, string> = {
  invalid_email: "Enter a valid email address.",
  invalid_role: "Choose one of the listed roles.",
  insufficient_permission: "Only owners and admins can invite members.",
  already_member: "That person is already a member of this workspace. Change their role in the list below instead.",
  invite_self: "You're already a member of this workspace, so you can't invite yourself.",
  secret_misconfigured: "Invitations aren't available on this service right now. Contact support.",
  email_domain_not_allowed: "That address isn't on this workspace's allowed email domains, so no invitation was created. Check the spelling, or ask an owner to add the domain under Allowed email domains.",
  email_domain_policy_unavailable: "The allowed email domains couldn't be checked, so no invitation was created. Try again in a minute.",
};

const DOMAIN_ERRORS: Record<string, string> = {
  owner_required: "Only an owner can change the allowed email domains. Nothing was changed.",
  too_many_domains: `List at most ${MAX_EMAIL_DOMAINS} domains. Nothing was changed.`,
  own_domain_missing: "Your own email domain must stay on the list, so your invitations keep working. Nothing was changed.",
  invalid_payload: "The list couldn't be read. Nothing was changed.",
};

export default async function TeamPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = searchParams ? await searchParams : {};
  const navigationRequested = Object.hasOwn(sp, "desktopNavigation") || BROWSER_NAVIGATION_FIELDS.some(key => Object.hasOwn(sp, key));
  const navigation = navigationRequested ? parseBrowserNavigationArrival(sp, Date.now()) : null;
  const blocked = <section role="status"><h1>Return to desktop Permissions</h1><p>Your browser account, workspace or membership has changed, or this navigation request expired. No member controls are available through this request.</p></section>;
  if (navigationRequested && !navigation) return blocked;
  const ctx = await currentContext();
  if (navigation) {
    if (!ctx.isAuthenticated || !ctx.sessionUserId || String(ctx.sessionUserId) !== navigation.expectedUserId || String(ctx.organizationId ?? "") !== navigation.organizationId || !ctx.roles.length) return blocked;
    try {
      const ownMembership = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: navigation.expectedUserId, organizationId: navigation.organizationId } }, select: { acceptedAt: true, updatedAt: true } });
      if (!matchesBrowserNavigationMembership(navigation, ownMembership) || !parseBrowserNavigationIntent(navigation, Date.now())) return blocked;
    } catch { return blocked; }
  }
  if (ctx.isAuthenticated && !ctx.organizationId) redirect("/control/workspaces");
  if (!ctx.isAuthenticated || !ctx.email || !ctx.organizationId) {
    redirect("/auth/signin?callbackUrl=/control/members");
  }

  if (!ctx.roles.length) return <p role="alert">A current workspace membership is required to view organization members.</p>;

  const noticeRaw = typeof sp.notice === "string" ? sp.notice : "";
  const inviteTemplate = findRoleTemplate(typeof sp.template === "string" ? sp.template : null);
  const errorRaw = typeof sp.error === "string" ? sp.error : "";
  const entryRaw = typeof sp.entry === "string" ? sp.entry.slice(0, 80) : "";
  // Show an invite link only if it is one this site issued: our own origin and an
  // /accept-invite/ path. Anything else in the address bar could be a planted phishing link.
  const flashed = parseInviteFlash(await Promise.resolve().then(() => cookies()).then((c) => c.get(INVITE_FLASH_COOKIE)?.value).catch(() => undefined));
  const candidate = flashed?.url ?? (typeof sp.inviteUrl === "string" ? sp.inviteUrl : "");
  const flashedEmail = flashed?.email ?? null;
  const flashedResent = flashed?.resent === true;
  const inviteUrlRaw = candidate && isOwnInviteUrl(candidate) ? candidate : "";
  const pendingRefusal = errorRaw === "invite_pending" ? parsePendingRefusal(await Promise.resolve().then(() => cookies()).then((c) => c.get(INVITE_PENDING_COOKIE)?.value).catch(() => undefined)) : null;

  // Current user's role determines what they can do on this page.
  let currentRole: string | null = null;
  try {
    if (ctx.userId) {
      const me = await prisma.orgMembership.findUnique({
        where: {
          userId_organizationId: {
            userId: String(ctx.userId),
            organizationId: String(ctx.organizationId),
          },
        },
        select: { role: true, acceptedAt: true },
      });
      currentRole = me?.acceptedAt ? me.role : null;
    }
  } catch {
    // migration_pending → fall through with null; page degrades to read-only.
  }

  // All members in the workspace. OrgMembership has no User relation
  // declared in the schema, so we fetch members + users separately and
  // join in memory.
  let members: MemberRow[] = [];
  let membersUnavailable = false;
  try {
    const rows = await prisma.orgMembership.findMany({
      where: { organizationId: String(ctx.organizationId) },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    });
    const userIds = Array.from(new Set(rows.map((r) => r.userId)));
    const users = userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, email: true },
        })
      : [];
    const emailByUserId = new Map(users.map((u) => [u.id, u.email]));
    // Last use: browser visits plus paired desktop check-ins in this workspace.
    const desktopSeen = new Map((userIds.length ? await Promise.resolve().then(() => prisma.desktopSessionRecord.groupBy({ by: ["userId"], where: { organizationId: String(ctx.organizationId), userId: { in: userIds } }, _max: { lastSeenAt: true } })).catch(() => []) : []).map((d) => [d.userId, d._max.lastSeenAt] as const));
    const now = new Date();
    members = rows.map((r) => ({
      id: r.id,
      userId: String(r.userId),
      email: emailByUserId.get(r.userId) ?? "(no email)",
      role: r.role,
      isSelf: String(r.userId) === String(ctx.userId),
      acceptedAt: r.acceptedAt,
      invitedBy: r.invitedBy,
      providerScopes: r.providerScopes,
      customRoleId: r.customRoleId ?? null,
      lastActiveAt: latestActivity(r.lastActiveAt, desktopSeen.get(r.userId)),
      activity: memberActivity({ lastActiveAt: latestActivity(r.lastActiveAt, desktopSeen.get(r.userId)), acceptedAt: r.acceptedAt }, now),
    }));
  } catch {
    membersUnavailable = true;
  }

  if (navigation && !parseBrowserNavigationIntent(navigation, Date.now())) return blocked;
  const canManage = !membersUnavailable && isAdminRole(currentRole);
  // Invites create no membership row until accepted, so pending ones come from the invite audit records.
  const invites = canManage ? pendingInvites(
    await Promise.resolve().then(() => prisma.secureAuditRecord.findMany({ where: { organizationId: String(ctx.organizationId), action: "members.invite", outcome: "success", occurredAt: { gte: new Date(Date.now() - INVITE_LIFETIME_DAYS * 86_400_000) } }, orderBy: { occurredAt: "desc" }, take: 200, select: { occurredAt: true, detail: true } })).catch(() => []),
    members.filter((m) => m.acceptedAt).map((m) => m.email), new Date(),
    new Map((await Promise.resolve().then(() => prisma.auditEvent.findMany({ where: { organizationId: String(ctx.organizationId), kind: { in: ["member.removed", "invite.revoked"] }, createdAt: { gte: new Date(Date.now() - INVITE_LIFETIME_DAYS * 86_400_000) } }, orderBy: { createdAt: "asc" }, take: 200, select: { subjectId: true, createdAt: true } })).catch(() => [])).map((e) => [e.subjectId, e.createdAt] as const)),
  ) : [];
  // Allowed email domains for invitations: admins see the list, owners change it. null = couldn't read.
  const emailDomains = canManage ? await readEmailDomains(String(ctx.organizationId)).catch(() => null) : null;
  const outsideDomains = emailDomains ? membersOutside(members.filter((m) => m.acceptedAt), emailDomains) : [];
  // Ask Axiom access requests (last 30 days). Requests are notifications; admins change roles below.
  const accessRequests = canManage ? await Promise.resolve().then(() => prisma.auditEvent.findMany({ where: { organizationId: String(ctx.organizationId), kind: "access.requested", createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, summary: true, detailJson: true, createdAt: true, correlationId: true } })).catch(() => []) : [];

  // Directory match: the member list against the directory that provisions it over SCIM. null = couldn't read.
  const directoryFacts = canManage ? await readDirectoryFacts(String(ctx.organizationId)) : null;
  const directory = directoryFacts ? directoryMatch({
    members: members.filter((m) => m.acceptedAt).map((m) => ({ id: m.id, email: m.email, role: m.role, self: m.isSelf })),
    identities: directoryFacts.identities, groups: directoryFacts.groups,
    roleLabels: Object.fromEntries(Object.entries(ROLE_LABEL).map(([r, v]) => [r, v.label])),
  }) : null;

  // Left behind: what people who no longer belong still hold. null = couldn't read members, so nothing shown.
  const adminPromotions = canManage ? await listPromotions(String(ctx.organizationId)).then((p) => p.waiting, () => null) : undefined;
  const leftBehindFacts = canManage ? await readLeftBehindFacts(String(ctx.organizationId)).catch(() => null) : null;
  const leftBehindScene = leftBehindFacts ? leftBehind(leftBehindFacts) : null;
  const tidyCount = (k: string) => { const v = Number(sp[k]); return Number.isInteger(v) && v >= 0 && v < 100000 ? v : 0; };

  // Custom role health: someone refused because their custom role is gone, an owner or admin still
  // narrowed by one, a role that hides the workspace. Roles unreadable → nothing shown.
  const customRoleFacts = canManage ? await readCustomRoleHealthFacts(String(ctx.organizationId), members.filter((m) => m.acceptedAt).map((m) => ({
    userId: m.userId, label: m.email, role: m.role, roleLabel: ROLE_LABEL[m.role as InviteRole]?.label ?? m.role, customRoleId: m.customRoleId,
  }))) : null;
  const customRoleScene = customRoleFacts ? customRoleHealth(customRoleFacts) : null;

  // Company sign-in coverage: who the identity provider guards, and who requiring it would stop.
  // Providers unread = nothing shown; sign-ins unread = the card says it can't tell.
  const signInCoverage = canManage ? await (async () => {
    const providers = await readCompanySignInProviders(String(ctx.organizationId));
    if (!providers || providers.length === 0) return null;
    const accepted = members.filter((m) => m.acceptedAt);
    const signIns = await readMemberSignIns(accepted.map((m) => m.email), new Date());
    return companySignIn({ providers, members: accepted.map((m) => ({ id: m.id, email: m.email, role: m.role, self: m.isSelf })), signIns });
  })() : null;

  // Access map: the same three layers the request checks apply (role, active elevation, custom role).
  // Each layer is read on its own; one that can't be read is said on the map, never guessed.
  const accessMap = canManage ? await (async () => {
    const orgId = String(ctx.organizationId);
    const now = new Date();
    const accepted = members.filter((m) => m.acceptedAt);
    const [customRoles, grants, lastUsed] = await Promise.all([
      Promise.resolve().then(() => prisma.workspaceCustomRole.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, removedCapabilities: true } })).catch(() => null),
      Promise.resolve().then(() => prisma.privilegedAccessGrant.findMany({ where: { organizationId: orgId, status: "active", expiresAt: { gt: now } }, select: { userId: true, role: true, status: true, requestedAt: true, expiresAt: true, breakGlass: true } })).catch(() => null),
      // Recorded use of each changing capability over 90 days; null = couldn't read, so nobody is called unused.
      readLastUse(orgId, new Map(accepted.map((m) => [m.userId, m.id])), now).catch(() => null),
    ]);
    const roleById = new Map((customRoles ?? []).map((r) => [r.id, r]));
    const roles = Object.keys(ROLE_LABEL) as InviteRole[];
    return {
      members: members.filter((m) => m.acceptedAt).map((m) => {
        const grant = grants?.find((g) => g.userId === m.userId) ?? null;
        const elevated = grant ? effectiveRole(m.role, grant, now) : m.role;
        const custom = m.customRoleId ? roleById.get(m.customRoleId) : undefined;
        return {
          id: m.id, label: m.email, role: m.role, self: m.isSelf,
          customRole: custom ? { name: custom.name, removed: custom.removedCapabilities } : null,
          elevation: grant && grant.expiresAt && elevated !== m.role ? { role: grant.role, endsAt: grant.expiresAt.toISOString(), breakGlass: grant.breakGlass } : null,
        };
      }),
      capabilities: DESKTOP_CAPABILITIES.map((id) => ({ id, label: CAPABILITY_LABEL[id] })),
      roleCapabilities: Object.fromEntries(roles.map((r) => [r, capabilitiesForRole(r)])),
      roleLabels: Object.fromEntries(roles.map((r) => [r, ROLE_LABEL[r].label])),
      customRolesKnown: customRoles !== null,
      elevationsKnown: grants !== null,
      now: now.toISOString(),
      use: { lastUsed, joinedAt: Object.fromEntries(accepted.map((m) => [m.id, m.acceptedAt?.toISOString() ?? null])), assignableRoles: [...ASSIGNABLE_ROLES] },
    };
  })() : null;
  // Role change preview: who can bypass production gates now, so the preview can count the change in.
  const bypassCap = { id: "deploy:production_bypass", label: CAPABILITY_LABEL["deploy:production_bypass"] };
  const bypassHolderIds = accessMap && accessMap.customRolesKnown && accessMap.elevationsKnown
    ? new Set(accessMap.members.filter((am) => explainCell(am, bypassCap, accessMap).can).map((am) => am.id))
    : null;
  const rolePreviewFor = (id: string) => {
    const am = accessMap?.members.find((x) => x.id === id);
    if (!accessMap || !am) return null;
    return {
      member: am, capabilities: accessMap.capabilities, roleCapabilities: accessMap.roleCapabilities, roleLabels: accessMap.roleLabels,
      otherBypassHolders: bypassHolderIds ? [...bypassHolderIds].filter((x) => x !== id).length : null,
    };
  };

  // The directory's role comes first (a mapped group says what the company wants); otherwise a narrower
  // role that keeps everything the person used in 90 days, only when their custom role is known.
  const roleSuggestionFor = (id: string) => {
    const differs = directory?.findings.find((f) => f.kind === "role_differs" && f.memberId === id);
    if (differs?.directoryRole && (ASSIGNABLE_ROLES as readonly string[]).includes(differs.directoryRole)) {
      const label = ROLE_LABEL[differs.directoryRole as InviteRole].label;
      const identity = directoryFacts?.identities.find((i) => i.active && i.email.trim().toLowerCase() === members.find((m) => m.id === id)?.email.trim().toLowerCase());
      const group = identity && directoryFacts ? directoryRoleFor(identity.id, directoryFacts.groups)?.group : null;
      return { role: differs.directoryRole, label, sentence: `Your directory gives ${label}${group ? ` through the group ${group}` : ""}.` };
    }
    return unusedSuggestionFor(id);
  };
  const unusedSuggestionFor = (id: string) => {
    const am = accessMap?.members.find((x) => x.id === id);
    if (!accessMap || !am || !accessMap.customRolesKnown) return null;
    return memberUse({
      member: { ...am, joinedAt: accessMap.use.joinedAt[id] ?? null }, capabilities: accessMap.capabilities, roleCapabilities: accessMap.roleCapabilities,
      roleLabels: accessMap.roleLabels, assignableRoles: accessMap.use.assignableRoles, lastUsed: accessMap.use.lastUsed, now: Date.parse(accessMap.now),
    }).suggestion;
  };

  return (
    <div className="w-full min-w-0">
      <header><h1>Members</h1><p className="mt-1 text-sm leading-6 text-zinc-400">Invite teammates and manage roles in your workspace.</p></header>

      {canManage && (() => {
        const outsideIds = new Set(outsideDomains.map((m) => m.id));
        return <Keyholders
          members={members.filter((m) => m.acceptedAt).map((m) => ({ id: m.id, label: m.email, role: m.role, self: m.isSelf, activity: m.activity.state, joinedAt: m.acceptedAt?.toISOString() ?? null, lastActiveAt: m.lastActiveAt?.toISOString() ?? null, outsideDomains: outsideIds.has(m.id) }))}
          invites={invites.map((i) => ({ email: i.email, role: i.role, sentAt: i.sentAt.toISOString(), expiresAt: i.expiresAt.toISOString() }))}
          accessRequests={accessRequests.length} />;
      })()}

      {adminPromotions !== undefined && <AdminPromotions waiting={adminPromotions} viewerId={String(ctx.userId ?? "")} />}

      {directory && <DirectoryMatch scene={directory} />}

      {leftBehindScene && <LeftBehind scene={leftBehindScene} />}

      {signInCoverage && <CompanySignInCoverage scene={signInCoverage} />}

      {customRoleScene && <CustomRoleHealth scene={customRoleScene} />}

      {accessRequests.length > 0 && (
        <section id="access-requests" aria-label="Access requests" className="mb-6 rounded-md border border-sky-400/20 bg-sky-400/4 p-4">
          <h2 className="text-sm font-medium text-zinc-100">Access requests</h2>
          <p className="mt-1 text-xs text-zinc-400">Members asked through Ask V19. Nothing has changed; adjust a role below if you agree.</p>
          <ul className="mt-3 space-y-2">{accessRequests.map((r) => {
            const reason = (r.detailJson as { reason?: unknown } | null)?.reason;
            return <li key={r.id} className="text-sm text-zinc-300">{r.summary} <span className="text-xs text-zinc-500">· {r.createdAt.toISOString().slice(0, 10)}</span>{typeof reason === "string" && <p className="text-xs text-zinc-500">“{reason}”</p>}{r.correlationId?.startsWith("access_") && <p className="break-words text-xs text-zinc-400">Reference {r.correlationId}</p>}</li>;
          })}</ul>
        </section>
      )}

      {/* Notices */}
      {(noticeRaw === "invite_sent" || noticeRaw === "invite_emailed") && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-emerald-500/30 bg-emerald-500/6 p-4">
          <p className="text-[13px] text-emerald-200 mb-2">{noticeRaw === "invite_emailed"
            ? <>{flashedResent ? "Fresh invitation emailed" : "Invitation emailed"}{flashedEmail ? <> to <span className="break-all font-medium">{flashedEmail}</span></> : null}. You can also copy the link below now; it isn't shown again. It expires in {INVITE_LIFETIME_DAYS} days.</>
            : <>{flashedResent ? "Fresh invitation link created" : "Invitation link created"}{flashedEmail ? <> for <span className="break-all font-medium">{flashedEmail}</span></> : null}. Email isn't set up for this workspace, so copy the link now and send it to your teammate; it isn't shown again. It expires in {INVITE_LIFETIME_DAYS} days.</>}
            {flashedResent && " Earlier links for that address keep working until they expire; cancel the invite to stop all of them."}</p>
          {inviteUrlRaw && (
            <div className="mt-2 p-3 rounded-sm border border-emerald-500/20 bg-black/30 break-all">
              <p className="text-[12px] text-emerald-200 select-all">{inviteUrlRaw}</p>
            </div>
          )}
        </section>
      )}
      {noticeRaw === "email_domains_saved" && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-emerald-500/30 bg-emerald-500/6 p-4">
          <p className="text-[13px] text-emerald-200 ">Allowed email domains saved. New invitations and invitation links already sent now follow the list. Owners and admins got a security alert.</p>
        </section>
      )}
      {noticeRaw === "role_updated" && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-emerald-500/30 bg-emerald-500/6 p-4">
          <p className="text-[13px] text-emerald-200 ">Role updated.</p>
        </section>
      )}
      {noticeRaw === "invite_cancelled" && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-zinc-500/30 bg-zinc-500/6 p-4">
          <p className="text-[13px] text-zinc-300 ">Invitation cancelled. Its link no longer works.</p>
        </section>
      )}
      {noticeRaw === "left_behind_tidied" && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-zinc-500/30 bg-zinc-500/6 p-4">
          <p className="text-[13px] text-zinc-300 ">Tidied up: {tidyNotice({ handoffs: tidyCount("h"), goals: tidyCount("g"), routines: tidyCount("r"), slots: tidyCount("s"), keys: tidyCount("k") })}</p>
        </section>
      )}
      {(errorRaw === "still_a_member" || errorRaw === "tidy_unavailable" || errorRaw === "invalid_person") && (
        <section role="alert" aria-live="assertive" className="mb-6 rounded-md border border-white/10 bg-white/4 p-4">
          <p className="text-[13px] text-zinc-100">{errorRaw === "still_a_member" ? "Nothing was tidied: that person is a member again." : errorRaw === "tidy_unavailable" ? "Couldn't tidy up right now. Nothing was changed; try again in a minute." : "Nothing was tidied: that person couldn't be found."}</p>
        </section>
      )}
      {noticeRaw === "removed" && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-zinc-500/30 bg-zinc-500/6 p-4">
          <p className="text-[13px] text-zinc-300 ">Member removed from workspace.{leftBehindScene && leftBehindScene.tone !== "ok" && <> <a href="#left-behind" className="underline">See what they still hold</a>.</>}</p>
        </section>
      )}
      {(noticeRaw === "signed_out" || noticeRaw === "signed_out_all") && (
        <section role="status" aria-live="polite" className="mb-6 rounded-md border border-zinc-500/30 bg-zinc-500/6 p-4">
          <p className="text-[13px] text-zinc-300 ">{noticeRaw === "signed_out_all"
            ? "Everyone else is signed out of this workspace. Their browsers ask them to sign in again on the next click, and their paired desktop apps were disconnected. Owners and admins got a security alert."
            : "Signed out everywhere. Their browsers ask them to sign in again on the next click, and their paired desktop apps were disconnected. Owners and admins got a security alert."}</p>
        </section>
      )}
      {errorRaw === "invite_pending" && (
        <section role="alert" aria-live="assertive" className="mb-6 rounded-md border border-white/10 bg-white/4 p-4">
          <p className="text-[13px] text-zinc-100">{pendingRefusal ? <>An invitation to <span className="break-all font-medium">{pendingRefusal.email}</span> is already pending. No second link was created.</> : "An invitation to that email is already pending. No second link was created."} Resend to issue a fresh link, or cancel the pending invite.</p>
          {pendingRefusal && (
            <div className="mt-3 flex flex-wrap gap-2">
              <form action="/api/team/invite" method="POST"><input type="hidden" name="email" value={pendingRefusal.email} /><input type="hidden" name="role" value={pendingRefusal.role} /><input type="hidden" name="resend" value="1" /><button type="submit" className="cockpit-btn">Resend invite</button></form>
              <form action="/api/team/invite/revoke" method="POST"><input type="hidden" name="email" value={pendingRefusal.email} /><button type="submit" className="h-8 rounded-lg border border-rose-400/30 px-3 text-xs text-rose-200 hover:bg-rose-500/10">Cancel invite</button></form>
            </div>
          )}
        </section>
      )}
      {errorRaw && errorRaw !== "invite_pending" && (
        <section role="alert" aria-live="assertive" className="mb-6 rounded-md border border-rose-500/30 bg-rose-500/6 p-4">
          <p className="text-[13px] text-rose-200 ">{errorRaw === "audit_unconfirmed" ? "The request may already have completed, but its audit record was not confirmed. Review current workspace state before retrying. Invitation links are shown only after audit confirmation." : SIGN_OUT_ERRORS[errorRaw] ? SIGN_OUT_ERRORS[errorRaw] : DOMAIN_ERRORS[errorRaw] ? DOMAIN_ERRORS[errorRaw] : errorRaw === "domain_invalid" ? `${entryRaw ? `“${entryRaw}”` : "One entry"} isn't a domain like example.com. Nothing was changed.` : errorRaw === "governance_enrolled_privilege_increase" ? "This workspace is enrolled in Governance, so promotions and new invitations wait until membership changes have reviewed Governance coverage. Demoting or removing members still works. Nothing was changed." : INVITE_ERRORS[errorRaw] ?? "The invitation couldn't be created. Try again; if it keeps happening, contact support."}</p>
        </section>
      )}

      <SectionTabs label="Members sections" keepMounted items={[{ id: "people", label: "People",
      // Same rule as the keyholders "needs you" list above: only invitations that stop working within a
      // day (resend them) wait on the admin; an invite still waiting on the invitee does not.
      count: canManage ? invites.filter((invite) => { const left = invite.expiresAt.getTime() - Date.now(); return left > 0 && left <= 86_400_000; }).length : 0, content: <>
      {canManage && invites.length > 0 && (
        <section aria-labelledby="pending-invites-heading" className="mb-6">
          <h2 id="pending-invites-heading" className="mb-3 text-sm font-medium text-zinc-100">Pending invitations</h2>
          <ul className="divide-y divide-white/[0.07] rounded-xl border border-white/8">
            {invites.map((invite) => {
              const now = new Date();
              const expiry = inviteExpiryLabel(invite.expiresAt, now);
              const sent = inviteSentLabel(invite.sentAt, now);
              return (
              <li key={invite.email} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                <span className="break-all text-zinc-200">{invite.email} <span className="text-xs capitalize text-zinc-500">· {invite.role.replaceAll("_", " ")}</span></span>
                <span className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                  <span title={`Sent ${invite.sentAt.toISOString().slice(0, 16).replace("T", " ")} UTC. Link expires ${invite.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`}>
                    {sent.charAt(0).toUpperCase() + sent.slice(1)} · <span className={expiry.soon ? "font-medium text-zinc-200" : undefined}>link {expiry.text}</span>
                  </span>
                  <form action="/api/team/invite" method="POST"><input type="hidden" name="email" value={invite.email} /><input type="hidden" name="role" value={invite.role} /><input type="hidden" name="resend" value="1" /><button type="submit" aria-label={`Resend invitation to ${invite.email}`} className="text-zinc-200 underline underline-offset-2">Resend</button></form>
                  <details className="relative">
                    <summary aria-label={`Cancel invitation for ${invite.email}`} className="cursor-pointer list-none text-rose-300 underline underline-offset-2 [&::-webkit-details-marker]:hidden">Cancel invite</summary>
                    <div className="absolute right-0 z-10 mt-2 w-64 rounded-lg border border-white/10 bg-zinc-950 p-3 text-left shadow-lg">
                      <p className="text-xs leading-5 text-zinc-300">Cancel the invitation for <span className="break-all text-zinc-100">{invite.email}</span>? Every link sent to that address stops working.</p>
                      <form action="/api/team/invite/revoke" method="POST" className="mt-2"><input type="hidden" name="email" value={invite.email} /><button type="submit" className="h-7 rounded-md border border-rose-400/40 px-2.5 text-xs text-rose-200 hover:bg-rose-500/10">Cancel invitation</button></form>
                    </div>
                  </details>
                </span>
              </li>);
            })}
          </ul>
          <p className="mt-2 text-xs text-zinc-500">Links are shown only once, when created. Resend emails a fresh {INVITE_LIFETIME_DAYS}-day link for the same role; earlier links keep working until they expire. Cancel stops every link for that address.</p>
        </section>
      )}

      {/* Member list */}
      <section className="mb-6" aria-label="Workspace members">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-zinc-100">Workspace members</h2>
          <span className="text-xs tabular-nums text-zinc-500">{membersUnavailable ? "Unavailable" : `${members.length} ${members.length === 1 ? "member" : "members"}`}</span>
        </div>
        <ul className="rounded-xl border border-white/8 bg-white/1.5 divide-y divide-white/6 overflow-hidden">
          {membersUnavailable ? <li role="alert" className="px-4 py-6 text-sm text-zinc-300">Member records are temporarily unavailable. Refresh to retry; no member count or empty workspace is inferred.</li> : members.length === 0 ? (
            <li className="px-4 py-6 text-center">
              <p className="cockpit-empty-line">No members recorded yet.</p>
              <p className="text-[12px] text-zinc-500 mt-1 ">Invite a teammate when you are ready.</p>
            </li>
          ) : (
            members.map((m) => (
              <li key={m.id} id={`member-${m.id}`} className="scroll-mt-20 px-4 py-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="w-8 h-8 border border-white/10 bg-white/4 flex items-center justify-center shrink-0 rounded-full text-xs font-medium text-zinc-300">
                    {m.email.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="break-all text-[13px] font-medium text-zinc-100">
                      {m.email}
                      {m.isSelf && (
                        <span className="ml-2 text-xs text-zinc-500">you</span>
                      )}
                    </p>
                    <p className="text-xs text-zinc-500 mt-1">
                      <span className="text-zinc-400">{ROLE_LABEL[m.role as InviteRole]?.label ?? m.role}{templateForRole(m.role) && templateForRole(m.role)!.label !== (ROLE_LABEL[m.role as InviteRole]?.label ?? m.role) && <span className="text-zinc-500"> ({templateForRole(m.role)!.label})</span>}</span>
                      {m.acceptedAt ? (
                        <>
                          <span className="text-zinc-700 mx-1.5">·</span>
                          <span>joined {m.acceptedAt.toISOString().slice(0, 10)}</span>
                          {canManage && (
                            <>
                              <span className="text-zinc-700 mx-1.5">·</span>
                              <span className={m.activity.state === "inactive" ? "text-zinc-200 font-medium" : undefined}>{activityLabel(m.activity)}</span>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="text-zinc-700 mx-1.5">·</span>
                          <span className="text-zinc-300">pending acceptance</span>
                        </>
                      )}
                      {m.providerScopes.length > 0 && (
                        <>
                          <span className="text-zinc-700 mx-1.5">·</span>
                          <span>scope {m.providerScopes.join(",")}</span>
                        </>
                      )}
                    </p>
                  </div>
                  {canManage && !m.isSelf && m.role !== "owner" && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <RoleChangeForm
                        membershipId={m.id}
                        email={m.email}
                        currentRole={m.role}
                        options={ASSIGNABLE_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r].label }))}
                        hidden={navigation ? [["returnIntent", "members_handoff"], ...BROWSER_NAVIGATION_FIELDS.map((key): [string, string] => [key, String(navigation[key])])] : []}
                        preview={rolePreviewFor(m.id)}
                        suggestion={roleSuggestionFor(m.id)}
                      />
                      {/* Two steps: opening the disclosure is not a removal; only the confirm button submits. */}
                      <details className="relative w-full sm:w-auto">
                        <summary className="flex h-8 cursor-pointer list-none items-center rounded-lg border border-white/10 px-3 text-xs text-rose-300 hover:bg-rose-500/10 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-rose-400">Remove</summary>
                        <form action="/api/team/role" method="POST" className="mt-2 rounded-lg border border-rose-400/30 bg-rose-500/5 p-3">
                          {navigation && <><input type="hidden" name="returnIntent" value="members_handoff" />{BROWSER_NAVIGATION_FIELDS.map(key => <input key={key} type="hidden" name={key} value={navigation[key]} />)}</>}
                          <input type="hidden" name="membershipId" value={m.id} />
                          <input type="hidden" name="action" value="remove" />
                          <p className="mb-2 max-w-56 break-all text-xs text-zinc-300">Remove {m.email}? They lose access to this workspace at once, and earlier invites for this email stop working.</p>
                          <button type="submit" className="h-8 rounded-lg bg-rose-500/80 px-3 text-xs font-medium text-white hover:bg-rose-500 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-rose-300">
                            Remove member
                          </button>
                        </form>
                      </details>
                    </div>
                  )}
                  {canManage && !m.isSelf && m.acceptedAt && (m.role !== "owner" || currentRole === "owner") && (
                    <details className="relative w-full sm:w-auto">
                      <summary className="flex h-8 cursor-pointer list-none items-center rounded-lg border border-white/10 px-3 text-xs text-zinc-300 hover:bg-white/5 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400">Sign out everywhere</summary>
                      <form action="/api/control/members/sign-out" method="POST" className="mt-2 rounded-lg border border-white/10 bg-white/4 p-3">
                        <input type="hidden" name="userId" value={m.userId} />
                        <p className="mb-2 max-w-60 break-all text-xs text-zinc-300">Sign {m.email} out of this workspace on every browser and paired desktop app? They stay a member and can sign in again. Use this for a lost laptop or a suspected stolen session.</p>
                        <button type="submit" className="cockpit-btn">Sign them out</button>
                      </form>
                    </details>
                  )}
                </div>
              </li>
            ))
          )}
        </ul>
      </section>

      {currentRole === "owner" && members.length > 1 && (
        <section id="sign-everyone-out" aria-labelledby="sign-everyone-out-heading" className="mb-8 rounded-lg border border-white/10 bg-white/3 p-4">
          <h2 id="sign-everyone-out-heading" className="text-[13px] font-medium text-zinc-100">Sign everyone else out</h2>
          <p className="mt-1 max-w-2xl text-xs text-zinc-400">For a suspected breach: ends every other person&apos;s sessions in this workspace on every browser and paired desktop app. You stay signed in. Nobody loses their membership, and everyone can sign in again (with your company sign-in, if it&apos;s required). Owners only; recorded in the audit log and sent to owners and admins as a high security alert.</p>
          <details className="mt-3">
            <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-lg border border-white/10 px-3 text-xs text-zinc-200 hover:bg-white/5 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400">Sign everyone else out…</summary>
            <form action="/api/control/members/sign-out" method="POST" className="mt-2 rounded-lg border border-white/10 bg-white/4 p-3">
              <input type="hidden" name="everyone" value="1" />
              <p className="mb-2 text-xs text-zinc-300">Everyone except you is signed out right away. Continue?</p>
              <button type="submit" className="cockpit-btn">Sign everyone else out</button>
            </form>
          </details>
        </section>
      )}

      {/* Invite */}
      {canManage && (
        <section className="mb-6 rounded-xl border border-white/8 bg-white/1.5 p-4">
          <h2 id="invite-heading" className="text-sm font-medium text-zinc-100">Invite a teammate</h2>
          <p className="mb-4 mt-1 text-xs leading-5 text-zinc-500">{inviteTemplate ? `${inviteTemplate.label} template: the ${inviteTemplate.roleLabel} role is selected below.` : "Create an invitation link with the appropriate workspace role."}</p>
          <form action="/api/team/invite" method="POST" className="space-y-3">
            <InviteFields roles={ASSIGNABLE_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r].label }))} defaultRole={inviteTemplate?.role ?? "operator"} />
            <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
              <p className="text-[12px] text-zinc-500 ">V19 emails them a link that expires after 7 days. You also see the link once, to share yourself.</p>
              <TeamInviteButton />
            </div>
          </form>
        </section>
      )}

      {canManage && (
        <section id="email-domains" aria-labelledby="email-domains-heading" className="mb-6 rounded-xl border border-white/8 bg-white/1.5 p-4">
          <h2 id="email-domains-heading" className="text-sm font-medium text-zinc-100">Allowed email domains</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-500">Limit invitations to your company email, so a mistyped or personal address never gets a link. A domain also covers its subdomains (example.com allows eu.example.com). Leave it empty to allow any address. Links already sent stop working for addresses the list excludes. People who join through your company sign-in or SCIM follow your identity provider instead. Changes are audited and sent to owners and admins as a security alert.</p>
          {emailDomains === null ? (
            <p role="alert" className="mt-3 text-xs text-zinc-300">The list couldn&apos;t be read right now, so new invitations are paused until it can be. Refresh to retry.</p>
          ) : (
            <>
              <p className="mt-3 text-xs text-zinc-300">{emailDomains.length ? <>Invitations go only to <span className="break-all font-medium text-zinc-100">{emailDomains.join(", ")}</span>.</> : "Any email address can be invited."}</p>
              {outsideDomains.length > 0 && (
                <p className="mt-2 break-all text-xs text-zinc-400">{outsideDomains.length === 1 ? "1 current member is" : `${outsideDomains.length} current members are`} outside this list and keep their access: {outsideDomains.slice(0, 10).map((m) => m.email).join(", ")}{outsideDomains.length > 10 ? ` and ${outsideDomains.length - 10} more` : ""}. Remove anyone who shouldn&apos;t be here above.</p>
              )}
              {currentRole === "owner" ? (
                <form action="/api/control/members/email-domains" method="POST" className="mt-3 space-y-2">
                  <label htmlFor="email-domains-input" className="block text-xs text-zinc-400">Domains, separated by commas or new lines (at most {MAX_EMAIL_DOMAINS})</label>
                  <textarea id="email-domains-input" name="domains" rows={2} maxLength={2000} defaultValue={emailDomains.join(", ")} placeholder="example.com, example.co.uk" className="w-full max-w-xl rounded-lg border border-white/10 bg-[#171717] px-3 py-2 text-xs text-zinc-200 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400" />
                  <button type="submit" className="cockpit-btn">Save domains</button>
                </form>
              ) : (
                <p className="mt-2 text-xs text-zinc-500">Only an owner can change this list.</p>
              )}
            </>
          )}
        </section>
      )}

      </> }, { id: "roles", label: "Roles", content: <>
      {accessMap && <AccessMap {...accessMap} />}
      {!membersUnavailable && (
        <section aria-labelledby="custom-roles-heading" className="mb-6 rounded-xl border border-white/8 bg-white/1.5 p-4">
          <h2 id="custom-roles-heading" className="text-sm font-medium text-zinc-100">Custom roles</h2>
          <div className="mt-3"><CustomRolesPanel members={members.filter((m) => m.acceptedAt).map((m) => ({ userId: m.userId, email: m.email, role: m.role }))} /></div>
        </section>
      )}

      {!membersUnavailable && <RoleTemplatesPanel canInvite={canManage} />}

      <details className="mb-6 rounded-xl border border-white/8 bg-white/1.5 p-4">
        <summary className="cursor-pointer text-sm font-medium text-zinc-200 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400">Role permissions</summary>
        <dl className="mt-4 space-y-4">
          {(Object.keys(ROLE_LABEL) as InviteRole[]).map((r) => (
            <div key={r} className="grid gap-1 sm:grid-cols-[150px_1fr] sm:gap-4">
              <dt className="text-xs font-medium text-zinc-200">{ROLE_LABEL[r].label}</dt>
              <dd className="text-xs leading-5 text-zinc-500">{ROLE_LABEL[r].description}</dd>
            </div>
          ))}
        </dl>
        <div role="region" aria-label="What each role can do" tabIndex={0} className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <caption className="sr-only">What each role can do in the desktop app and cockpit</caption>
            <thead className="text-zinc-400"><tr><th scope="col" className="py-2 pr-3 font-medium">Can</th>{(Object.keys(ROLE_LABEL) as InviteRole[]).map((r) => <th key={r} scope="col" className="px-2 py-2 font-medium">{ROLE_LABEL[r].label}</th>)}</tr></thead>
            <tbody className="divide-y divide-white/[0.06]">{DESKTOP_CAPABILITIES.map((cap) => (
              <tr key={cap}><th scope="row" className="py-2 pr-3 font-normal text-zinc-300">{CAPABILITY_LABEL[cap]}</th>{(Object.keys(ROLE_LABEL) as InviteRole[]).map((r) => { const yes = capabilitiesForRole(r).includes(cap); return <td key={r} className="px-2 py-2 text-center">{yes ? <span className="text-zinc-100">Yes<span className="sr-only">: {ROLE_LABEL[r].label} can {CAPABILITY_LABEL[cap].toLowerCase()}</span></span> : <span className="text-zinc-600">No</span>}</td>; })}</tr>))}
            </tbody>
          </table>
        </div>
      </details>
      </> }]} />
    </div>
  );
}

function parsePendingRefusal(raw: string | undefined): { email: string; role: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { email?: unknown; role?: unknown };
    if (typeof v.email !== "string" || typeof v.role !== "string" || !ASSIGNABLE_ROLES.includes(v.role as InviteRole)) return null;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email) && v.email.length <= 200 ? { email: v.email, role: v.role } : null;
  } catch { return null; }
}

function isOwnInviteUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  const configured = process.env.NEXTAUTH_URL?.trim();
  let origin: string | null = null;
  try { origin = configured ? new URL(configured).origin : null; } catch { origin = null; }
  if (origin && u.origin !== origin) return false;
  if (!origin && u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") return false;
  return /^\/accept-invite\/[A-Za-z0-9._~-]+$/.test(u.pathname) && !u.search && !u.hash && !u.username && !u.password;
}
