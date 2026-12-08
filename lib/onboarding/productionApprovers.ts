/**
 * Who can approve Production, and how an invited approver is let in. Pure.
 *
 * Production's approvers are the members of its approver group when it names one, otherwise the
 * workspace's owners and admins (the same pool decideDeployApproval.ts and eligibleApprovers use).
 * The person deploying never counts: an approval must come from someone else.
 *
 * An approver is invited with the Approver role template (security_reviewer), which cannot deploy,
 * change settings or manage people. To let them approve Production, the owner puts them in a
 * Production approver group: Production's existing group gains them, or, when Production has none,
 * a "Production approvers" group is made of today's owners and admins plus them, so nobody who
 * could approve before loses that.
 */
import { MAX_GROUP_MEMBERS } from "../releaseops/approverGroups";

export const PRODUCTION_APPROVERS_SLUG = "production-approvers";
export const PRODUCTION_APPROVERS_NAME = "Production approvers";

export interface ApproverEnvironment { id: string; name: string; tier: string; slug?: string | null; approverGroupId: string | null }
export interface ApproverGroupRow { id: string; slug: string; name: string; memberUserIds: string[] }
export interface ApproverMember { userId: string; role: string; name: string }

/** The environment called Production: a prod-tier one, preferring slug or name "production". */
export function productionEnvironmentOf<E extends ApproverEnvironment>(environments: readonly E[]): E | null {
  const prod = environments.filter((e) => e.tier === "prod");
  return prod.find((e) => e.slug === "production" || e.name.trim().toLowerCase() === "production") ?? prod[0] ?? null;
}

/** The people who can approve Production: its group's members, or owners and admins. Accepted members only. */
export function productionApproverPool(input: { groupMembers: readonly string[] | null; members: readonly ApproverMember[] }): string[] {
  const accepted = new Set(input.members.map((m) => m.userId));
  const pool = input.groupMembers ?? input.members.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.userId);
  return [...new Set(pool)].filter((u) => accepted.has(u));
}

/** The pool minus the person deploying, who never approves their own production deploy here. */
export const approversOtherThan = (pool: readonly string[], deployerUserId: string | null | undefined) => pool.filter((u) => u !== deployerUserId);

/** Members who joined with the Approver template and cannot approve Production yet: the step offers each one. */
export function approverCandidates(members: readonly ApproverMember[], pool: readonly string[]): ApproverMember[] {
  return members.filter((m) => m.role === "security_reviewer" && !pool.includes(m.userId));
}

export type LetApprovePlan =
  | {
      ok: true;
      /** Groups to create (id null) or update, with members before and after. */
      groups: { id: string | null; slug: string; name: string; before: string[] | null; after: string[] }[];
      /** Production environments to point at the new or updated default group. */
      assign: string[];
      /** True when the person can already approve every Production environment. */
      unchanged: boolean;
    }
  | { ok: false; error: "no_production" | "group_full" };

/**
 * What letting userId approve Production changes. Every prod-tier environment that names a group
 * gains them in that group. Every one that names none is pointed at "Production approvers", made
 * (or topped up) with today's owners and admins plus them, so no current approver is dropped.
 */
export function planLetApproveProduction(input: {
  environments: readonly ApproverEnvironment[];
  groups: readonly ApproverGroupRow[];
  ownersAndAdmins: readonly string[];
  userId: string;
}): LetApprovePlan {
  const prod = input.environments.filter((e) => e.tier === "prod");
  if (!prod.length) return { ok: false, error: "no_production" };
  const changes = new Map<string, { id: string | null; slug: string; name: string; before: string[] | null; after: string[] }>();
  const grow = (key: string, base: { id: string | null; slug: string; name: string; before: string[] | null }, add: readonly string[]) => {
    const current = changes.get(key) ?? { ...base, after: [...(base.before ?? [])] };
    for (const u of add) if (!current.after.includes(u)) current.after.push(u);
    changes.set(key, current);
  };
  for (const env of prod) {
    if (!env.approverGroupId) continue;
    const group = input.groups.find((g) => g.id === env.approverGroupId);
    if (!group) continue; // a dangling reference is left for the owner in Settings; nothing is guessed
    grow(group.id, { id: group.id, slug: group.slug, name: group.name, before: [...group.memberUserIds] }, [input.userId]);
  }
  const ungrouped = prod.filter((e) => !e.approverGroupId).map((e) => e.id);
  if (ungrouped.length) {
    const existing = input.groups.find((g) => g.slug === PRODUCTION_APPROVERS_SLUG);
    grow(existing?.id ?? PRODUCTION_APPROVERS_SLUG,
      { id: existing?.id ?? null, slug: PRODUCTION_APPROVERS_SLUG, name: existing?.name ?? PRODUCTION_APPROVERS_NAME, before: existing ? [...existing.memberUserIds] : null },
      [...input.ownersAndAdmins, input.userId]);
  }
  const groups = [...changes.values()].filter((g) => g.before === null || g.after.length !== g.before.length);
  if (groups.some((g) => g.after.length > MAX_GROUP_MEMBERS)) return { ok: false, error: "group_full" };
  return { ok: true, groups, assign: ungrouped, unchanged: groups.length === 0 && ungrouped.length === 0 };
}

/** What to tell the owner when letting someone approve Production is refused. */
export function letApproveErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case "workspace_owner_required": return "Only an owner can choose who approves Production.";
    case "member_not_found": return "That person is no longer a member of this workspace. Refresh to see who is.";
    case "no_production": return "There is no Production environment yet. Create Staging and Production first.";
    case "group_full": return "Production's approver group is full (50 people). Remove someone in Governance first.";
    case "group_limit_reached": return "This workspace already has 50 approver groups. Remove one in Governance first.";
    case "governance_configuration_mutation_unavailable": return "Settings changes are paused while Governance is set up for this workspace, or your session changed. Try again shortly.";
    default: return "That could not be saved just now. Nothing changed; try again.";
  }
}
