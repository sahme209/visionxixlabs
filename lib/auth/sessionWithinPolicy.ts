import "server-only";
import { prisma } from "@/lib/db";
import { sessionEndedByPolicy } from "./sessionPolicy";
import { workspaceSignOut } from "./workspaceSignOutServer";

/**
 * For routes that read the NextAuth session directly (not through currentContext): true when the
 * workspace's session rules (absolute limit, idle limit, two-step sign-in) still allow this session
 * in that workspace, and no owner or admin has signed the person out since it began. An unreadable
 * policy doesn't lock people out, as in currentContext.
 */
export async function sessionAllowedInWorkspace(session: unknown, organizationId: string, userId?: string): Promise<boolean> {
  const policy = await Promise.resolve().then(() => prisma.workspaceSessionPolicy.findUnique({ where: { organizationId }, select: { maxSessionHours: true, idleMinutes: true, requireMfa: true } })).catch(() => null);
  if (policy && sessionEndedByPolicy(session as { authAt?: unknown; seenAt?: unknown; passwordOnly?: unknown } | null, policy, Date.now())) return false;
  const uid = userId ?? (session as { user?: { id?: unknown } } | null)?.user?.id;
  if (typeof uid !== "string" || !uid) return true;
  return !(await workspaceSignOut.isSignedOut(organizationId, uid, (session as { authAt?: unknown } | null)?.authAt));
}
