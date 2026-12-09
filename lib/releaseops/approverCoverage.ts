/**
 * Approver coverage on Governance → Approvers (owners and admins): can every environment's approval rule
 * actually be met by the people who are here now?
 *
 * Pure. Facts are read by approverCoverageFacts.ts. An environment's approvers are its approver group's
 * members, or the workspace's owners and admins; only accepted members count, and nobody approves their
 * own request (lib/releaseops/approverGroups.ts eligibleApprovers). A fact that couldn't be read is named
 * in `unknown`, never treated as clear.
 */

export const QUIET_DAYS = 30;
const DAY = 86_400_000;

export interface AcEnvironment { id: string; name: string; tier: string; required: number; approverGroupId: string | null }
export interface AcGroup { id: string; slug: string; name: string; memberUserIds: string[] }
export interface AcMember { userId: string; role: string; lastActiveAt: Date | null }
export interface AcFacts {
  environments: AcEnvironment[];
  groups: AcGroup[];
  /** Accepted members only. */
  members: AcMember[];
  labels: Record<string, string>;
  /** False when last-use times couldn't be read: quiet approvers are then not judged. */
  activityRead: boolean;
}

export type AcKind = "group_gone" | "cannot_be_met" | "one_away" | "quiet" | "group_has_leavers";
export interface AcNeed { kind: AcKind; tone: "bad" | "wait"; title: string; detail: string; href: string; action: string }
export interface AcRow { environmentId: string; name: string; required: number; who: string; approvers: number; active: number | null }
export interface ApproverCoverageScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: AcNeed[]; rows: AcRow[]; unknown: string[] }

const RULES = "#environment-approvals-heading";
const GROUPS = "#approver-groups-heading";

function plural(n: number, one: string, many = `${one}s`): string { return `${n} ${n === 1 ? one : many}`; }
function names(ids: readonly string[], labels: Record<string, string>, max = 3): string {
  const shown = ids.slice(0, max).map((id) => labels[id] ?? "someone who left");
  return ids.length > max ? `${shown.join(", ")} and ${ids.length - max} more` : shown.join(", ");
}

export function approverCoverage(f: AcFacts, now: Date): ApproverCoverageScene {
  const accepted = new Set(f.members.map((m) => m.userId));
  const ownersAndAdmins = f.members.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.userId);
  const lastUse = new Map(f.members.map((m) => [m.userId, m.lastActiveAt]));
  const solo = f.members.length === 1;
  const needs: AcNeed[] = [];
  const rows: AcRow[] = [];
  const unknown = f.activityRead ? [] : ["when approvers last used V19"];

  for (const env of f.environments) {
    if (env.required <= 0) continue;
    const group = env.approverGroupId ? f.groups.find((g) => g.id === env.approverGroupId) ?? null : null;
    if (env.approverGroupId && !group) {
      needs.push({ kind: "group_gone", tone: "bad", title: `Nobody can approve deploys to ${env.name}`, detail: "Its approver group was deleted, so every deploy request there waits forever. Pick another group, or owners and admins.", href: RULES, action: "Choose who approves" });
      rows.push({ environmentId: env.id, name: env.name, required: env.required, who: "a deleted group", approvers: 0, active: 0 });
      continue;
    }
    const pool = (group ? group.memberUserIds : ownersAndAdmins).filter((u) => accepted.has(u));
    const active = f.activityRead ? pool.filter((u) => { const at = lastUse.get(u); return !!at && now.getTime() - at.getTime() <= QUIET_DAYS * DAY; }).length : null;
    const who = group ? group.name : "owners and admins";
    rows.push({ environmentId: env.id, name: env.name, required: env.required, who, approvers: pool.length, active });
    // A one-person workspace's owner may approve their own request when the rule needs one approval.
    if (!group && solo && env.required === 1) continue;
    const needed = plural(env.required, "approval");
    if (pool.length < env.required) {
      needs.push({ kind: "cannot_be_met", tone: "bad", title: `Deploys to ${env.name} can't be approved`, detail: `It needs ${needed} and only ${plural(pool.length, "person")} in ${who} can give ${pool.length === 1 ? "it" : "them"}. Add approvers or lower the rule.`, href: group ? GROUPS : RULES, action: group ? "Add approvers" : "Change the rule" });
    } else if (pool.length === env.required) {
      needs.push({ kind: "one_away", tone: "wait", title: `${env.name} has no spare approver`, detail: `It needs ${needed} and exactly ${plural(pool.length, "person")} in ${who} can give them. If one of them asks to deploy, nobody is left to approve it.`, href: group ? GROUPS : RULES, action: group ? "Add an approver" : "Change the rule" });
    } else if (active !== null && active < env.required) {
      needs.push({ kind: "quiet", tone: "wait", title: `Most of ${env.name}'s approvers aren't around`, detail: `It needs ${needed}, but only ${active} of the ${pool.length} people in ${who} used V19 in the last ${QUIET_DAYS} days. A request may wait a long time.`, href: group ? GROUPS : "/control/members", action: group ? "Review the group" : "See members" });
    }
  }

  // Groups still listing people who left the workspace (only owners remove people from a group).
  for (const g of f.groups) {
    const gone = g.memberUserIds.filter((u) => !accepted.has(u));
    if (!gone.length) continue;
    needs.push({ kind: "group_has_leavers", tone: "wait", title: `${g.name} still lists ${plural(gone.length, "person", "people")} who left`, detail: `${names(gone, f.labels)}. They can't approve, so the group is smaller than it looks. An owner can remove them.`, href: GROUPS, action: "Tidy the group" });
  }

  const order: Record<AcKind, number> = { group_gone: 0, cannot_be_met: 1, one_away: 2, quiet: 3, group_has_leavers: 4 };
  needs.sort((a, b) => order[a.kind] - order[b.kind]);
  const bad = needs.filter((n) => n.tone === "bad").length;
  const tone: ApproverCoverageScene["tone"] = bad ? "bad" : needs.length || unknown.length ? "wait" : "ok";
  const ruled = rows.length;
  const headline = bad ? `${plural(bad, "environment")} can't get a deploy approved` : needs.length ? `${plural(needs.length, "thing")} could hold up approvals` : ruled ? "Every approval rule can be met" : "No environment needs approval";
  const subParts = [ruled ? `${plural(ruled, "environment")} with an approval rule.` : "Add a rule under Environment rules."];
  if (unknown.length) subParts.push(`Couldn't read ${unknown.join(" or ")}.`);
  return { tone, headline, sub: subParts.join(" "), needs, rows, unknown };
}
