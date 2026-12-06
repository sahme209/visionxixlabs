/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Admin sign-out: the I/O boundary around lib/auth/workspaceSignOut.ts. Records the not-before time,
 * revokes this workspace's paired desktop sessions for the people affected, and audits the action
 * (which also raises a security alert).
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { checkSignOut, EVERYONE, sessionSignedOutByAdmin, type SignOutRefusal, type SignOutRow } from "./workspaceSignOut";

type Db = any;
export type SignOutResult = { ok: true; desktopSessionsEnded: number } | { ok: false; error: SignOutRefusal | "audit_unconfirmed"; status: number };

const STATUS: Record<SignOutRefusal, number> = { workspace_admin_required: 403, member_not_found: 404, cannot_sign_out_yourself: 409, owner_required_for_owner: 403, owner_required_for_everyone: 403 };

export function createWorkspaceSignOutService(db: Db, deps: { clock?: () => Date } = {}) {
  const clock = deps.clock ?? (() => new Date());
  return {
    /** Never throws: an unreadable table doesn't lock anyone out, the same as the session policy. */
    async rows(organizationId: string, userId: string): Promise<SignOutRow[]> {
      try {
        return await db.workspaceSignOut.findMany({ where: { organizationId, userId: { in: [userId, EVERYONE] } }, select: { userId: true, notBefore: true, exemptUserId: true } });
      } catch { return []; }
    },

    async isSignedOut(organizationId: string, userId: string, authAt: unknown): Promise<boolean> {
      return sessionSignedOutByAdmin(authAt, userId, await this.rows(organizationId, userId));
    },

    async signOut(organizationId: string, actor: { userId: string; role: string | undefined }, target: { userId: string } | "everyone"): Promise<SignOutResult> {
      let targetRow: { userId: string; role: string; email: string | null } | null | "everyone" = "everyone";
      if (target !== "everyone") {
        const m = await db.orgMembership.findUnique({ where: { userId_organizationId: { userId: target.userId, organizationId } }, select: { userId: true, role: true } });
        const u = m ? await db.user.findUnique({ where: { id: m.userId }, select: { email: true } }).catch(() => null) : null;
        targetRow = m ? { userId: String(m.userId), role: String(m.role), email: u?.email ?? null } : null;
      }
      const check = checkSignOut({ actorRole: actor.role, actorUserId: actor.userId, target: targetRow });
      if (!check.ok) return { ok: false, error: check.error, status: STATUS[check.error] };
      const now = clock();
      const key = targetRow === "everyone" ? EVERYONE : targetRow!.userId;
      const exemptUserId = targetRow === "everyone" ? actor.userId : null;
      await db.workspaceSignOut.upsert({
        where: { organizationId_userId: { organizationId, userId: key } },
        create: { organizationId, userId: key, notBefore: now, exemptUserId, updatedBy: actor.userId },
        update: { notBefore: now, exemptUserId, updatedBy: actor.userId },
      });
      const ended = await db.desktopSessionRecord.updateMany({
        where: { organizationId, revokedAt: null, ...(key === EVERYONE ? { userId: { not: actor.userId } } : { userId: key }) },
        data: { revokedAt: now, revokeReason: "admin_signed_out" },
      });
      const desktopSessionsEnded = Number(ended?.count ?? 0);
      const everyone = key === EVERYONE;
      const who = everyone ? "" : (targetRow as { email: string | null }).email ?? "a member";
      const audited = await appendAuditEvent(db as AuditEventRepo, {
        organizationId, actorUserId: actor.userId,
        kind: everyone ? "workspace.everyone_signed_out" : "workspace.member_signed_out",
        subjectKind: "workspace_member", subjectId: everyone ? organizationId : key,
        summary: everyone
          ? `Signed everyone else out of the workspace (${desktopSessionsEnded} desktop session${desktopSessionsEnded === 1 ? "" : "s"} ended)`
          : `Signed ${who} out of the workspace everywhere (${desktopSessionsEnded} desktop session${desktopSessionsEnded === 1 ? "" : "s"} ended)`,
        detailJson: { notBefore: now.toISOString(), desktopSessionsEnded, ...(everyone ? { exemptUserId } : { userId: key }) },
      }).catch(() => false);
      // The sign-out already took effect; report that the audit entry wasn't confirmed rather than undo it.
      if (audited === false) return { ok: false, error: "audit_unconfirmed", status: 500 };
      return { ok: true, desktopSessionsEnded };
    },
  };
}
