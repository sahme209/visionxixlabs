/**
 * Admin sign-out (pure kernel, no I/O).
 *
 * An owner or admin can end someone's sessions in this workspace (for example a lost laptop or a
 * suspected compromise), or end everyone's except their own. V19 records a "not before" time; any
 * session that signed in before it no longer opens this workspace, so the person signs in again.
 * The person's sign-in to other workspaces is untouched. Paired desktop sessions for this workspace
 * are revoked outright by the service.
 */

export const EVERYONE = "*";

export interface SignOutRow { userId: string; notBefore: Date; exemptUserId?: string | null }

/** True when this session (signed in at authAt, Unix seconds) was ended by an admin sign-out. */
export function sessionSignedOutByAdmin(authAt: unknown, userId: string, rows: readonly SignOutRow[]): boolean {
  const applies = rows.filter((r) => r.userId === userId || (r.userId === EVERYONE && r.exemptUserId !== userId));
  if (!applies.length) return false;
  if (typeof authAt !== "number" || !Number.isFinite(authAt) || authAt <= 0) return true;
  return applies.some((r) => r.notBefore.getTime() > authAt * 1000);
}

export type SignOutRefusal = "workspace_admin_required" | "member_not_found" | "cannot_sign_out_yourself" | "owner_required_for_owner" | "owner_required_for_everyone";

/** Who may sign out whom. Uses the membership role, never a time-limited elevation. */
export function checkSignOut(input: { actorRole: string | undefined; actorUserId: string; target: { userId: string; role: string } | null | "everyone" }): { ok: true } | { ok: false; error: SignOutRefusal } {
  if (input.actorRole !== "owner" && input.actorRole !== "admin") return { ok: false, error: "workspace_admin_required" };
  if (input.target === "everyone") return input.actorRole === "owner" ? { ok: true } : { ok: false, error: "owner_required_for_everyone" };
  if (!input.target) return { ok: false, error: "member_not_found" };
  if (input.target.userId === input.actorUserId) return { ok: false, error: "cannot_sign_out_yourself" };
  if (input.target.role === "owner" && input.actorRole !== "owner") return { ok: false, error: "owner_required_for_owner" };
  return { ok: true };
}
