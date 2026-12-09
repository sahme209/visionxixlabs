/**
 * Custom role health (pure): are the workspace's custom roles doing what owners think they do.
 * A member pointing at a custom role that no longer exists is refused on every request that checks
 * custom roles (the desktop app, cockpit and API key deploys) until it is cleared; an owner or admin
 * still carrying a custom role from before a promotion is narrowed although owners and admins now keep
 * their full role; and a custom role that removes "See the workspace" leaves the people given it unable
 * to see anything. Facts are read by customRoleHealthFacts.ts; drawn by components/cockpit/CustomRoleHealth.tsx
 * on Members → People (owners and admins). It only reads; clearing goes through the audited
 * POST /api/control/roles/assign. A role that removes nothing is said on the access map, not here.
 */
import { CAPABILITY_CATALOG, customRoleApplies } from "@/lib/desktop/customRoleCapabilities";

export interface CrhRole { id: string; name: string; removed: string[] }
export interface CrhMember { userId: string; label: string; role: string; roleLabel: string; customRoleId: string | null }
export interface CrhFacts { roles: CrhRole[]; members: CrhMember[] }

export type CrhKind = "role_missing" | "owner_admin_narrowed" | "cannot_see";
export interface CrhNeed {
  kind: CrhKind; tone: "bad" | "wait"; title: string; detail: string; action: string;
  /** Clear this member's custom role (through the audited assign route); otherwise follow href. */
  clearUserId?: string;
  href?: string;
}
export interface CustomRoleScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: CrhNeed[] }

export const ROLES_HREF = "#custom-roles-heading";
const SEE = "workspace:read";
const LABEL = new Map<string, string>(CAPABILITY_CATALOG.map((c) => [c.id, c.label.toLowerCase()]));
const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
function list(ids: string[]): string {
  const words = ids.map((id) => LABEL.get(id) ?? id);
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
function names(ms: CrhMember[]): string {
  const shown = ms.slice(0, 3).map((m) => m.label);
  const rest = ms.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

export function customRoleHealth(f: CrhFacts): CustomRoleScene {
  const needs: CrhNeed[] = [];
  const byId = new Map(f.roles.map((r) => [r.id, r]));
  const carrying = f.members.filter((m) => m.customRoleId);

  for (const m of carrying) {
    if (!byId.has(m.customRoleId!)) {
      needs.push({
        kind: "role_missing", tone: "bad", title: `${m.label} is refused until their custom role is cleared`,
        detail: "Their custom role no longer exists, so V19 can't tell what it removed and refuses what they try in the desktop app and every deploy. Clearing it leaves them with their built-in role.",
        action: "Clear it", clearUserId: m.userId,
      });
    }
  }

  for (const m of carrying) {
    const role = byId.get(m.customRoleId!);
    if (!role || customRoleApplies(m.role)) continue;
    needs.push({
      kind: "owner_admin_narrowed", tone: "wait", title: `${m.label} is ${m.roleLabel} but their custom role ${role.name} still applies`,
      detail: `It was kept from before they became ${m.roleLabel}, and still removes ${list(role.removed)}. Owners and admins now keep their full role, so a new one can't be given. Clearing it gives them everything ${m.roleLabel} can do.`,
      action: "Clear it", clearUserId: m.userId,
    });
  }

  for (const role of f.roles) {
    if (!role.removed.includes(SEE)) continue;
    const given = carrying.filter((m) => m.customRoleId === role.id && customRoleApplies(m.role));
    if (!given.length) continue;
    needs.push({
      kind: "cannot_see", tone: "wait", title: `${names(given)} can't see the workspace`,
      detail: `The custom role ${role.name} removes “See the workspace”, so ${given.length === 1 ? "they" : "these " + people(given.length)} can't read environments, releases, checks or history in the desktop app. If that isn't intended, give them another role.`,
      action: "Open custom roles", href: ROLES_HREF,
    });
  }

  const order: Record<CrhKind, number> = { role_missing: 0, owner_admin_narrowed: 1, cannot_see: 2 };
  needs.sort((a, b) => order[a.kind] - order[b.kind]);
  const bad = needs.filter((n) => n.tone === "bad").length;
  const sub = `${f.roles.length.toLocaleString("en-US")} custom role${f.roles.length === 1 ? "" : "s"}, given to ${people(carrying.length)}.`;
  if (bad) return { tone: "bad", headline: `${people(bad)} ${bad === 1 ? "is" : "are"} refused because a custom role is gone`, sub, needs };
  if (needs.length) return { tone: "wait", headline: needs.length === 1 ? "One custom role needs a look" : `${needs.length} custom role problems need a look`, sub, needs };
  return { tone: "ok", headline: "Custom roles apply as set", sub, needs };
}
