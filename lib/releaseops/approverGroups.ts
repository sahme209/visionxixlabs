/**
 * Approver groups (parity: Harness user-group approvals, Octopus teams on manual interventions).
 *
 * A group is a named set of workspace members, such as a change advisory board. When an environment
 * names a group, only its members may approve deploys there (any workspace role), and an approval
 * only counts while every approver is still in the group and still a member of the workspace.
 * Pure helpers; the database work is in approverGroupStore.ts.
 */
export const MAX_GROUP_MEMBERS = 50;
export const MAX_GROUPS = 50;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface ApproverGroupInput { slug: string; name: string; memberUserIds: string[] }

export function validateApproverGroup(raw: unknown): { ok: true; group: ApproverGroupInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_payload" };
  const r = raw as Record<string, unknown>;
  const slug = typeof r.slug === "string" ? r.slug.trim() : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!SLUG.test(slug)) return { ok: false, error: "group_slug_invalid" };
  if (!name || name.length > 80) return { ok: false, error: "group_name_invalid" };
  if (!Array.isArray(r.memberUserIds) || !r.memberUserIds.every((u) => typeof u === "string" && USER_ID.test(u))) return { ok: false, error: "group_members_invalid" };
  const members = [...new Set(r.memberUserIds as string[])];
  if (members.length === 0 || members.length > MAX_GROUP_MEMBERS) return { ok: false, error: "group_members_invalid" };
  return { ok: true, group: { slug, name, memberUserIds: members } };
}

/**
 * Removing members or deleting a group can make approvals easier to get, so only owners may do it.
 * Owners and admins may create groups and add members, except that once an environment relies on a
 * group (a PCI CAB, say), adding people to it needs an owner too: new members are new approvers.
 */
export function canEditGroup(input: { before: readonly string[] | null; after: readonly string[] | null; isOwner: boolean; isAdmin: boolean; actorId?: string; inUse?: boolean }): boolean {
  if (!input.isOwner && !input.isAdmin) return false;
  if (input.isOwner) return true;
  if (input.after === null) return false; // delete
  // Separation of duties: an admin can't put themselves in a group of approvers; an owner must.
  if (input.actorId && input.after.includes(input.actorId) && !(input.before ?? []).includes(input.actorId)) return false;
  if (input.before === null) return true; // create
  if (!input.before.every((u) => input.after!.includes(u))) return false;
  return !input.inUse || input.after.every((u) => input.before!.includes(u));
}

/** People who could approve a request: group members (or owners/admins) other than the requester. */
export function eligibleApprovers(input: { groupMembers: readonly string[] | null; ownersAndAdmins: readonly string[]; acceptedMembers: readonly string[]; requestedBy: string }): string[] {
  const pool = input.groupMembers ?? input.ownersAndAdmins;
  return pool.filter((u) => u !== input.requestedBy && input.acceptedMembers.includes(u));
}

/** True when every approver is still in the group (or still owner/admin) and still a workspace member. */
export function approvalsStillValid(approverIds: readonly string[], eligible: readonly string[]): boolean {
  return approverIds.every((u) => eligible.includes(u));
}
