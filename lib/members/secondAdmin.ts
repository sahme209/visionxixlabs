/**
 * Second admin (owner-approved 2026-11-29). Pure.
 *
 * A workspace with only one accepted owner or admin is one lost laptop or one vacation away from
 * being stuck: nobody else can change roles, approve a policy change that needs a second approver,
 * rotate keys or pay an invoice. Members shows a prompt until a second owner or admin accepts.
 */
export interface MemberRole { role: string; acceptedAt: Date | null }

export function acceptedAdmins(members: readonly MemberRole[]): number {
  return members.filter((m) => m.acceptedAt && (m.role === "owner" || m.role === "admin")).length;
}

export function secondAdminPrompt(members: readonly MemberRole[]): { show: boolean; pendingAdminInvites: number } {
  const accepted = acceptedAdmins(members);
  const pending = members.filter((m) => !m.acceptedAt && (m.role === "owner" || m.role === "admin")).length;
  return { show: accepted < 2, pendingAdminInvites: pending };
}
