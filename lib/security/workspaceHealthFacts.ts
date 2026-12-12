/**
 * Reads every area for Workspace health (lib/security/workspaceHealth.ts) through the area's own reader
 * and kernel, each on its own: one area that can't be read is null ("Not known right now") and never
 * stops the others. Owners and admins only; the caller checks the role.
 */
import { readCompanySignInHealthFacts } from "@/lib/identity/companySignInHealthFacts";
import { companySignInHealth } from "@/lib/identity/companySignInHealth";
import { readPrivilegedAccessHealthFacts } from "@/lib/iam/privilegedAccessHealthFacts";
import { privilegedAccessHealth } from "@/lib/iam/privilegedAccessHealth";
import { readApproverCoverageFacts } from "@/lib/releaseops/approverCoverageFacts";
import { approverCoverage } from "@/lib/releaseops/approverCoverage";
import { readWebhookHealthFacts } from "@/lib/webhooks/webhookHealthFacts";
import { webhookHealth } from "@/lib/webhooks/webhookHealth";
import { readLeftBehindFacts } from "@/lib/iam/leftBehindFacts";
import { leftBehind } from "@/lib/iam/leftBehind";
import { readUncheckedSecurityAlerts } from "@/lib/cockpit/reviewQueue";
import { readCustomRoleHealthFacts } from "@/lib/iam/customRoleHealthFacts";
import { customRoleHealth } from "@/lib/iam/customRoleHealth";
import { ROLE_LABEL, type InviteRole } from "@/lib/workforce/domains/inviteLinks";
import { prisma } from "@/lib/db";
import { readDesktopSessions } from "./desktopSessionFacts";
import { desktopSessionHealth } from "./desktopSessionHealth";
import { apiKeyHealthScene } from "./apiKeyHealth";
import type { WhsInput, WhsScene } from "./workspaceHealth";

async function safe<T>(read: () => Promise<T | null | undefined>): Promise<T | null> {
  try { return (await read()) ?? null; } catch { return null; }
}

/** The audit trail scene is already read by the Audit & security page; pass it in to avoid reading twice. */
export async function readWorkspaceHealthInput(organizationId: string, auditTrail: WhsScene | null, now = new Date()): Promise<WhsInput> {
  const [sign_in, privileged_access, custom_roles, approvers, webhooks, api_keys, desktop_sessions, left_behind, security_alerts] = await Promise.all([
    safe(async () => {
      const f = await readCompanySignInHealthFacts(organizationId);
      if (!f) return null;
      // Nothing set up is not a problem, but it isn't "working as set" either.
      return f.providers.length ? companySignInHealth(f, now) : { tone: "ok" as const, headline: "Not set up; people sign in with their own accounts", needs: [] };
    }),
    safe(async () => { const f = await readPrivilegedAccessHealthFacts(organizationId, now); return f ? privilegedAccessHealth(f, now) : null; }),
    safe(async () => {
      const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true, role: true, customRoleId: true }, take: 2000 });
      const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, email: true } });
      const email = new Map(users.map((u) => [u.id, u.email]));
      const f = await readCustomRoleHealthFacts(organizationId, rows.map((r) => ({
        userId: r.userId, label: email.get(r.userId) ?? "A member V19 couldn't name", role: r.role,
        roleLabel: ROLE_LABEL[r.role as InviteRole]?.label ?? r.role, customRoleId: r.customRoleId,
      })));
      if (!f) return null;
      // No custom roles at all is fine, and says so plainly rather than "apply as set".
      if (!f.roles.length && !f.members.some((m) => m.customRoleId)) return { tone: "ok" as const, headline: "No custom roles; everyone has their built-in role", needs: [] };
      return customRoleHealth(f);
    }),
    safe(async () => { const f = await readApproverCoverageFacts(organizationId); return f ? approverCoverage(f, now) : null; }),
    safe(async () => { const f = await readWebhookHealthFacts(organizationId, now); return f ? webhookHealth(f, now) : null; }),
    safe(async () => {
      // Revoked keys need nothing; expired ones are counted out by the kernel.
      const rows = await prisma.apiKey.findMany({ where: { organizationId, revokedAt: null }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, name: true, prefix: true, scopes: true, createdAt: true, expiresAt: true, revokedAt: true, rotatedAt: true, lastUsedAt: true } });
      const iso = (d: Date | null) => (d ? d.toISOString() : null);
      return apiKeyHealthScene(rows.map((r) => ({ id: r.id, name: r.name, prefix: r.prefix, scopes: Array.isArray(r.scopes) ? r.scopes.filter((x): x is string => typeof x === "string") : [], createdAt: r.createdAt.toISOString(), expiresAt: iso(r.expiresAt), revokedAt: iso(r.revokedAt), rotatedAt: iso(r.rotatedAt), lastUsedAt: iso(r.lastUsedAt) })), now);
    }),
    safe(async () => {
      const { sessions, membersRead } = await readDesktopSessions(organizationId, now);
      // Without membership V19 can't tell a member's device from one that left; say unknown, not clear.
      if (!membersRead) return null;
      if (!sessions.length) return { tone: "ok" as const, headline: "No desktop is signed in", needs: [] };
      return desktopSessionHealth(sessions, now);
    }),
    safe(async () => {
      const f = await readLeftBehindFacts(organizationId, now);
      if (!f) return null;
      const s = leftBehind(f);
      // Each person who left with something still in their name is one thing to look at.
      return { tone: s.tone, headline: s.headline, needs: s.people.map((p) => ({ tone: p.items.some((i) => i.tone === "bad") ? "bad" as const : "wait" as const })) };
    }),
    safe(() => readUncheckedSecurityAlerts(organizationId, now)),
  ]);
  return { sign_in, privileged_access, custom_roles, approvers, audit_trail: auditTrail, webhooks, api_keys, desktop_sessions, left_behind, security_alerts };
}
