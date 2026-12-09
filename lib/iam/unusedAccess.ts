/**
 * Unused access: which of their changing powers each person actually used in the last 90 days, and the
 * narrowest built-in role that would still cover everything they did. Pure: no I/O, no clock (the caller
 * passes `now`). Read by components/cockpit/AccessMap.tsx (rings and "Worth a look") and
 * components/cockpit/RoleChangeForm.tsx (the suggested role on Members → People).
 *
 * Honesty rules:
 *   - Only capabilities that leave an audit record are judged. Reads are never recorded, so
 *     "workspace:read" and "github:read" are never called unused.
 *   - "Unused" means no recorded use, never "never used": the signal list below is what V19 records today.
 *   - Someone who joined less than 90 days ago is too new to judge; nothing is suggested for them.
 *   - When the audit log couldn't be read, nothing is called unused (null facts, never an empty map).
 *   - Owners are never suggested a narrower role here; the role form can't change an owner.
 *   - A suggestion keeps every capability the person used and every one that isn't recorded, and the
 *     person's custom role stays applied, exactly as a role change leaves it.
 */

import type { AmCapability, AmMember } from "./accessMap";

export const UNUSED_DAYS = 90;
/** Shown first when a suggestion names what it takes away (kept in step with POWER_CAPABILITIES in accessMap.ts). */
const POWER = ["deploy:production_bypass", "members:manage", "policy:manage", "connections:manage"];
const DAY = 86_400_000;

/** What counts as using each capability: AuditEvent kinds and SecureAuditRecord actions written with the person as actor. */
export const USE_SIGNALS = {
  "github:write": { events: ["github.pull_merged"], records: ["github.branch_created", "github.file_committed", "github.pull_request_opened"] },
  "agent:approve": { events: ["deploy_approval.approved", "deploy_approval.self_approved", "deploy_approval.rejected", "release.production_bypass_agreed", "release.production_bypass_refused"], records: [] },
  "deploy:execute": { events: ["release.deploy_triggered", "release.rollback_triggered"], records: [] },
  "deploy:production_bypass": { events: ["release.production_bypass_used"], records: [] },
  "policy:manage": { events: ["environment.create", "environment.update", "environment.freeze", "environment.freeze_end", "policy_change_requested"], records: ["governance.update", "policy.update", "environment.approvals_changed", "protected_branch.update", "approval.grant", "approval.deny"] },
  "members:manage": { events: ["member.removed", "invite.revoked", "workspace.member_role_changed"], records: ["members.invite", "members.remove"] },
  "connections:manage": { events: [], records: ["connector.connect", "connector.disconnect", "connector.policy_update"] },
} as const satisfies Record<string, { events: readonly string[]; records: readonly string[] }>;

export const TRACKED_CAPABILITIES = Object.keys(USE_SIGNALS);
export const USE_EVENT_KINDS: string[] = [...new Set(Object.values(USE_SIGNALS).flatMap((s) => [...s.events]))];
export const USE_RECORD_ACTIONS: string[] = [...new Set(Object.values(USE_SIGNALS).flatMap((s) => [...s.records]))];

export function capabilityForSignal(source: "event" | "record", kind: string): string | null {
  for (const [cap, s] of Object.entries(USE_SIGNALS)) {
    if (((source === "event" ? s.events : s.records) as readonly string[]).includes(kind)) return cap;
  }
  return null;
}

/** member id → capability id → latest recorded use (ISO). */
export type LastUsed = Record<string, Record<string, string>>;

export interface UseRow { userId: string | null; kind: string; at: Date | string | null }

/** Folds grouped audit rows into last use per member and capability. Rows for unknown people or kinds are ignored. */
export function foldLastUse(events: UseRow[], records: UseRow[], memberIdByUserId: Map<string, string>): LastUsed {
  const out: LastUsed = {};
  const add = (source: "event" | "record", r: UseRow) => {
    if (!r.userId || !r.at) return;
    const member = memberIdByUserId.get(r.userId);
    const cap = capabilityForSignal(source, r.kind);
    if (!member || !cap) return;
    const at = typeof r.at === "string" ? r.at : r.at.toISOString();
    const prev = out[member]?.[cap];
    if (!prev || at > prev) (out[member] ??= {})[cap] = at;
  };
  events.forEach((r) => add("event", r));
  records.forEach((r) => add("record", r));
  return out;
}

export interface UnusedAccessInput {
  /** The person's membership role, custom role and join date. Elevations don't count: they end on their own. */
  member: Pick<AmMember, "id" | "role" | "customRole"> & { joinedAt: string | null };
  capabilities: AmCapability[];
  roleCapabilities: Record<string, readonly string[]>;
  roleLabels: Record<string, string>;
  /** Roles the role form can set, in order. */
  assignableRoles: readonly string[];
  /** null = the audit log couldn't be read. */
  lastUsed: LastUsed | null;
  now: number;
}

export interface CapabilityUse { capabilityId: string; tracked: boolean; lastUsed: string | null; unused: boolean }

export interface MemberUse {
  memberId: string;
  known: boolean;
  /** Joined at least 90 days ago (or the join date isn't known and the person is a member). */
  oldEnough: boolean;
  held: CapabilityUse[];
  unused: string[];
  suggestion: { role: string; label: string; removes: string[]; sentence: string } | null;
}

function settled(role: string, removed: readonly string[], table: Record<string, readonly string[]>): string[] {
  return (table[role] ?? []).filter((c) => !removed.includes(c));
}

function list(labels: string[], word: "or" | "and"): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} ${word} ${labels[labels.length - 1]}`;
}

export function memberUse(input: UnusedAccessInput): MemberUse {
  const { member, now } = input;
  const removed = member.customRole?.removed ?? [];
  const holds = settled(member.role, removed, input.roleCapabilities);
  const known = input.lastUsed !== null;
  const since = now - UNUSED_DAYS * DAY;
  const oldEnough = member.joinedAt === null ? true : Date.parse(member.joinedAt) <= since;
  const mine = input.lastUsed?.[member.id] ?? {};
  const held: CapabilityUse[] = input.capabilities.filter((c) => holds.includes(c.id)).map((c) => {
    const tracked = TRACKED_CAPABILITIES.includes(c.id);
    const last = mine[c.id] ?? null;
    const recent = last !== null && Date.parse(last) >= since;
    return { capabilityId: c.id, tracked, lastUsed: last, unused: known && oldEnough && tracked && !recent };
  });
  const unused = held.filter((h) => h.unused).map((h) => h.capabilityId);

  let suggestion: MemberUse["suggestion"] = null;
  if (known && oldEnough && unused.length > 0 && member.role !== "owner") {
    const keep = held.filter((h) => !h.unused).map((h) => h.capabilityId);
    const candidates = input.assignableRoles
      .filter((r) => r !== member.role)
      .map((r) => ({ role: r, caps: settled(r, removed, input.roleCapabilities) }))
      .filter((r) => keep.every((c) => r.caps.includes(c)) && r.caps.every((c) => holds.includes(c)) && r.caps.length < holds.length)
      .sort((a, b) => a.caps.length - b.caps.length);
    const best = candidates[0];
    if (best) {
      const removes = holds.filter((c) => !best.caps.includes(c));
      const label = input.roleLabels[best.role] ?? best.role;
      const capLabel = (id: string) => (input.capabilities.find((c) => c.id === id)?.label ?? id).toLowerCase();
      const did = keep.filter((c) => TRACKED_CAPABILITIES.includes(c));
      const kept = did.length ? `${label} keeps everything they did: ${list(did.map(capLabel), "and")}.` : `${label} keeps their read access.`;
      // Powers first; past three, name two and count the rest so the line stays short.
      const ordered = [...removes].sort((a, b) => Number(POWER.includes(b)) - Number(POWER.includes(a)));
      const named = ordered.length > 3 ? `${ordered.slice(0, 2).map(capLabel).join(", ")} or ${ordered.length - 2} other powers` : list(ordered.map(capLabel), "or");
      suggestion = { role: best.role, label, removes, sentence: `No recorded use in ${UNUSED_DAYS} days of ${named}. ${kept}` };
    }
  }
  return { memberId: member.id, known, oldEnough, held, unused, suggestion };
}

/** One line for the access map's "why" panel. */
export function useLine(use: MemberUse | null, capabilityId: string, now: number): string | null {
  if (!use) return null;
  const h = use.held.find((x) => x.capabilityId === capabilityId);
  if (!h) return null;
  if (!h.tracked) return "Reading isn't recorded, so V19 can't say when they last did.";
  if (!use.known) return "Their recent use couldn't be read just now.";
  if (h.lastUsed && Date.parse(h.lastUsed) >= now - UNUSED_DAYS * DAY) {
    const days = Math.floor((now - Date.parse(h.lastUsed)) / DAY);
    return `Last used ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`}.`;
  }
  if (!use.oldEnough) return `No recorded use yet; they joined less than ${UNUSED_DAYS} days ago.`;
  return `No recorded use in ${UNUSED_DAYS} days.`;
}
