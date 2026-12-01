import "server-only";
import { prisma } from "@/lib/db";
import { sessionEndedByPolicy } from "./sessionPolicy";

/**
 * For routes that read the NextAuth session directly (not through currentContext): true when the
 * workspace's session rules (absolute limit, idle limit, two-step sign-in) still allow this session
 * in that workspace. An unreadable policy doesn't lock people out, as in currentContext.
 */
export async function sessionAllowedInWorkspace(session: unknown, organizationId: string): Promise<boolean> {
  const policy = await Promise.resolve().then(() => prisma.workspaceSessionPolicy.findUnique({ where: { organizationId }, select: { maxSessionHours: true, idleMinutes: true, requireMfa: true } })).catch(() => null);
  return !(policy && sessionEndedByPolicy(session as { authAt?: unknown; seenAt?: unknown; passwordOnly?: unknown } | null, policy, Date.now()));
}
