/**
 * Directory match: does the workspace's member list agree with the company directory that provisions it
 * over SCIM (Okta, Entra ID)? Pure: no I/O, no clock. Drawn by components/cockpit/DirectoryMatch.tsx on
 * Members → People, and the role form on the same page offers the directory's role.
 *
 * SCIM in V19 never grants access (lib/iam/scim/scimService.ts): deprovisioning suspends a member, and a
 * mapped group sets the role of people who already belong. So the member list and the directory can still
 * drift apart, and each way is worth a look:
 *   - someone the directory turned off still has access (an admin re-admitted them, or they're an owner,
 *     whom SCIM never suspends so a directory mistake can't lock the workspace out),
 *   - someone has access but isn't in the directory at all (a local account the company can't turn off),
 *   - someone's role differs from the role their mapped groups give (changed by hand, or a raise held
 *     back while Governance enrollment holds privilege increases).
 * People are matched by email, case-insensitively, exactly as SCIM applies roles. Nothing is judged when
 * the directory has no active people: provisioning isn't in use.
 */

export interface DmMember { id: string; email: string; role: string; self?: boolean }
export interface DmIdentity { id: string; email: string; active: boolean; deprovisionedAt: string | null }
export interface DmGroup { displayName: string; memberIds: string[]; mappedRole: string | null }

export interface DirectoryMatchInput {
  /** Accepted members only. */
  members: DmMember[];
  /** Provisioned identities, deleted ones included (their row is kept). */
  identities: DmIdentity[];
  groups: DmGroup[];
  roleLabels: Record<string, string>;
}

export type DmKind = "turned_off_still_in" | "not_in_directory" | "role_differs";

export interface DmFinding {
  kind: DmKind;
  tone: "bad" | "wait";
  memberId: string;
  title: string;
  detail: string;
  /** For role_differs: the role the directory gives. */
  directoryRole?: string;
  action: "remove" | "role" | "check";
}

export interface DirectoryMatchScene {
  /** false: provisioning isn't in use, so nothing is shown. */
  inUse: boolean;
  headline: string;
  sub: string;
  findings: DmFinding[];
  /** Active in the directory, not a member here (SCIM never adds people; they need an invitation). */
  notJoined: number;
}

/** Lower is more privilege; the most privileged mapped group wins, as in applyGroupRoles. */
const RANK: Record<string, number> = { owner: 0, admin: 1, operator: 2, security_reviewer: 3, finance_viewer: 4, read_only: 5 };

const norm = (e: string) => e.trim().toLowerCase();

export function directoryRoleFor(identityId: string, groups: DmGroup[]): { role: string; group: string } | null {
  const mapped = groups.filter((g) => g.mappedRole && g.mappedRole in RANK && g.memberIds.includes(identityId));
  if (!mapped.length) return null;
  const best = [...mapped].sort((a, b) => RANK[a.mappedRole!] - RANK[b.mappedRole!] || a.displayName.localeCompare(b.displayName))[0];
  return { role: best.mappedRole!, group: best.displayName };
}

export function directoryMatch(input: DirectoryMatchInput): DirectoryMatchScene {
  const label = (r: string) => input.roleLabels[r] ?? r;
  // One identity per email: an active one beats a turned-off one (re-provisioned people keep the old row).
  const byEmail = new Map<string, DmIdentity>();
  for (const i of input.identities) {
    const k = norm(i.email);
    const prev = byEmail.get(k);
    if (!prev || (i.active && !prev.active)) byEmail.set(k, i);
  }
  const activeCount = input.identities.filter((i) => i.active).length;
  if (activeCount === 0) return { inUse: false, headline: "", sub: "", findings: [], notJoined: 0 };

  const findings: DmFinding[] = [];
  let matched = 0;
  for (const m of input.members) {
    const id = byEmail.get(norm(m.email));
    if (!id) {
      findings.push({
        kind: "not_in_directory", tone: "wait", memberId: m.id, action: m.role === "owner" || m.self ? "check" : "remove",
        title: `${m.email} isn't in your directory`,
        detail: m.role === "owner"
          ? "An owner outside the directory can't be turned off from your identity provider. One emergency owner like this is common; make sure it's on purpose."
          : `They're ${label(m.role)} here, but turning someone off in your identity provider won't reach this account. Add them there, or remove them here.`,
      });
      continue;
    }
    if (!id.active) {
      const when = id.deprovisionedAt ? ` on ${id.deprovisionedAt.slice(0, 10)}` : "";
      findings.push({
        kind: "turned_off_still_in", tone: "bad", memberId: m.id, action: m.role === "owner" || m.self ? "check" : "remove",
        title: `${m.email} was turned off in your directory${when} but still has access`,
        detail: m.role === "owner"
          ? "SCIM never suspends an owner, so a directory mistake can't lock the workspace out. If they've left, make someone else owner and remove them."
          : `They're ${label(m.role)} here. Someone re-admitted them after the directory turned them off, or the directory turned them off again later.`,
      });
      continue;
    }
    matched++;
    if (m.role === "owner" || m.self) continue;
    const want = directoryRoleFor(id.id, input.groups);
    if (want && want.role !== m.role) {
      matched--; // in the directory, but not as the directory wants
      const raise = RANK[want.role] < (RANK[m.role] ?? 99);
      findings.push({
        kind: "role_differs", tone: "wait", memberId: m.id, action: "role", directoryRole: want.role,
        title: `${m.email} is ${label(m.role)} here, ${label(want.role)} in your directory`,
        detail: `Their group ${want.group} gives ${label(want.role)}. ${raise ? "A raise from the directory waits while Governance enrollment holds privilege increases, or the role was lowered by hand here." : "The role was changed by hand here, and the directory applies it again the next time it updates their groups."}`,
      });
    }
  }
  const memberEmails = new Set(input.members.map((m) => norm(m.email)));
  const notJoined = [...byEmail.values()].filter((i) => i.active && !memberEmails.has(norm(i.email))).length;

  const order: Record<DmKind, number> = { turned_off_still_in: 0, not_in_directory: 1, role_differs: 2 };
  findings.sort((a, b) => order[a.kind] - order[b.kind] || a.title.localeCompare(b.title));

  const people = input.members.length;
  const headline = findings.length === 0
    ? `All ${people} ${people === 1 ? "person matches" : "people match"} your directory`
    : `${matched} of ${people} ${people === 1 ? "person matches" : "people match"} your directory`;
  const off = findings.filter((f) => f.kind === "turned_off_still_in").length;
  const sub = [
    off ? `${off} turned off there still ${off === 1 ? "has" : "have"} access` : null,
    notJoined ? `${notJoined} in your directory ${notJoined === 1 ? "hasn't" : "haven't"} joined yet (SCIM never adds people; invite them)` : null,
  ].filter(Boolean).join(" · ") || "Turning someone off in your identity provider reaches everyone here.";
  return { inUse: true, headline, sub, findings, notJoined };
}
