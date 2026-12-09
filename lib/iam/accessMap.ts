/**
 * Access map: who can do what in the workspace, and exactly why. Pure: no I/O, no clock (the caller
 * passes `now`). Drawn by components/cockpit/AccessMap.tsx on Members → Roles.
 *
 * It follows the same three layers the request checks apply, in the same order
 * (lib/desktop/desktopSessionResolverCore.ts):
 *   1. the membership's built-in role,
 *   2. an active time-limited elevation, which replaces the role while it is higher (lib/iam/privilegedAccess.ts),
 *   3. a custom role, which removes capabilities from whatever role is in force and never adds any.
 * Every cell carries the steps that produced it, and when an elevation ends the cell also says what it
 * will be afterwards. A layer that couldn't be read is said, never guessed.
 */

import { memberUse, type LastUsed, type MemberUse } from "./unusedAccess";

export interface AmCapability { id: string; label: string }

export interface AmMember {
  id: string;
  label: string;
  role: string;
  self?: boolean;
  /** Custom role assigned to the member, with the capabilities it removes. */
  customRole: { name: string; removed: string[] } | null;
  /** Active time-limited elevation (already checked as active and higher than `role`). */
  elevation: { role: string; endsAt: string; breakGlass: boolean } | null;
}

export interface AccessMapInput {
  members: AmMember[];
  capabilities: AmCapability[];
  /** Built-in role → capability ids, the same table the request checks use. */
  roleCapabilities: Record<string, readonly string[]>;
  roleLabels: Record<string, string>;
  /** false when custom roles or elevations couldn't be read: the map then says so. */
  customRolesKnown: boolean;
  elevationsKnown: boolean;
  now: number;
  /** Recorded use over the last 90 days (lib/iam/unusedAccess.ts). Absent: the map doesn't speak about use. */
  use?: { lastUsed: LastUsed | null; joinedAt: Record<string, string | null>; assignableRoles: readonly string[] };
}

export type CellState = "role" | "elevated" | "removed" | "none";
export type StepEffect = "grants" | "adds" | "removes" | "lacks" | "unchanged";

export interface TraceStep { layer: "role" | "elevation" | "custom_role"; title: string; effect: StepEffect; detail: string }

export interface AmCell {
  memberId: string;
  capabilityId: string;
  can: boolean;
  state: CellState;
  steps: TraceStep[];
  /** When an elevation ends: whether the person can still do it afterwards. */
  after: { at: string; can: boolean } | null;
  /** The person holds it through their role and there is no recorded use in 90 days. */
  unused?: boolean;
}

export type AmNeedKind = "elevated_power" | "break_glass" | "wide_bypass" | "unused_access" | "custom_role_no_effect";

export interface AmNeed {
  kind: AmNeedKind;
  tone: "bad" | "wait";
  title: string;
  detail: string;
  /** The cell to open when the need is picked. */
  memberId: string;
  capabilityId: string;
}

export interface AccessMapScene {
  capabilities: (AmCapability & { holders: number })[];
  rows: { member: AmMember; roleLabel: string; count: number; cells: AmCell[]; use: MemberUse | null }[];
  needs: AmNeed[];
  headline: string;
  sub: string;
  caveat: string | null;
}

/** Capabilities that change production or who is in the workspace: an elevation that adds one is worth a look. */
export const POWER_CAPABILITIES = ["deploy:production_bypass", "members:manage", "policy:manage", "connections:manage"] as const;
const BYPASS = "deploy:production_bypass";
/** More than this many people able to bypass production gates is flagged. */
export const BYPASS_COMFORT = 3;

function time(iso: string): string {
  return iso.slice(11, 16) + " UTC";
}

export function explainCell(m: AmMember, cap: AmCapability, input: Pick<AccessMapInput, "roleCapabilities" | "roleLabels">): AmCell {
  const label = (r: string) => input.roleLabels[r] ?? r;
  const has = (r: string) => (input.roleCapabilities[r] ?? []).includes(cap.id);
  const steps: TraceStep[] = [];
  const base = has(m.role);
  steps.push({ layer: "role", title: `Built-in role: ${label(m.role)}`, effect: base ? "grants" : "lacks", detail: base ? `${label(m.role)} includes ${cap.label.toLowerCase()}.` : `${label(m.role)} doesn't include ${cap.label.toLowerCase()}.` });

  let inForce = base;
  let viaElevation = false;
  if (m.elevation) {
    const up = has(m.elevation.role);
    const kind = m.elevation.breakGlass ? "Break-glass" : "Time-limited";
    viaElevation = up && !base;
    steps.push({
      layer: "elevation", title: `${kind} ${label(m.elevation.role)} until ${time(m.elevation.endsAt)}`,
      effect: viaElevation ? "adds" : "unchanged",
      detail: viaElevation ? `Adds ${cap.label.toLowerCase()} until the elevation ends.` : up ? `${label(m.elevation.role)} includes it too; nothing changes.` : `${label(m.elevation.role)} doesn't include it either.`,
    });
    inForce = up || base;
  }

  let removed = false;
  if (m.customRole) {
    removed = m.customRole.removed.includes(cap.id);
    steps.push({
      layer: "custom_role", title: `Custom role: ${m.customRole.name}`,
      effect: removed ? (inForce ? "removes" : "unchanged") : "unchanged",
      detail: removed ? (inForce ? `Removes ${cap.label.toLowerCase()}. Checked on every desktop app request.` : "Removes it, though the role in force doesn't include it anyway.") : "Doesn't touch this capability.",
    });
  }

  const can = inForce && !removed;
  const state: CellState = can ? (viaElevation ? "elevated" : "role") : inForce && removed ? "removed" : "none";
  const after = m.elevation ? { at: m.elevation.endsAt, can: base && !removed } : null;
  return { memberId: m.id, capabilityId: cap.id, can, state, steps, after: after && after.can !== can ? after : null };
}

export function buildAccessMap(input: AccessMapInput): AccessMapScene {
  const label = (r: string) => input.roleLabels[r] ?? r;
  const rows = input.members.map((member) => {
    const use = input.use && input.customRolesKnown ? memberUse({
      member: { ...member, joinedAt: input.use.joinedAt[member.id] ?? null },
      capabilities: input.capabilities, roleCapabilities: input.roleCapabilities, roleLabels: input.roleLabels,
      assignableRoles: input.use.assignableRoles, lastUsed: input.use.lastUsed, now: input.now,
    }) : null;
    const cells = input.capabilities.map((c) => {
      const cell = explainCell(member, c, input);
      return use?.unused.includes(c.id) && cell.can ? { ...cell, unused: true } : cell;
    });
    return { member, roleLabel: member.elevation ? `${label(member.role)} → ${label(member.elevation.role)}` : label(member.role), count: cells.filter((c) => c.can).length, cells, use };
  }).sort((a, b) => b.count - a.count || a.member.label.localeCompare(b.member.label));

  const capabilities = input.capabilities.map((c, i) => ({ ...c, holders: rows.filter((r) => r.cells[i].can).length }));

  const needs: AmNeed[] = [];
  for (const r of rows) {
    const e = r.member.elevation;
    if (!e) continue;
    const added = r.cells.filter((c) => c.state === "elevated");
    const power = added.find((c) => (POWER_CAPABILITIES as readonly string[]).includes(c.capabilityId)) ?? added[0];
    if (!power) continue;
    const capLabel = input.capabilities.find((c) => c.id === power.capabilityId)?.label.toLowerCase() ?? power.capabilityId;
    needs.push({
      kind: e.breakGlass ? "break_glass" : "elevated_power", tone: e.breakGlass ? "bad" : "wait",
      title: `${r.member.label} can ${capLabel} until ${time(e.endsAt)}`,
      detail: `${e.breakGlass ? "Break-glass" : "Time-limited"} ${label(e.role)} adds ${added.length} capabilit${added.length === 1 ? "y" : "ies"} their ${label(r.member.role)} role doesn't have.`,
      memberId: r.member.id, capabilityId: power.capabilityId,
    });
  }
  const bypassIdx = input.capabilities.findIndex((c) => c.id === BYPASS);
  if (bypassIdx >= 0 && capabilities[bypassIdx].holders > BYPASS_COMFORT) {
    const first = rows.find((r) => r.cells[bypassIdx].can)!;
    needs.push({
      kind: "wide_bypass", tone: "bad",
      title: `${capabilities[bypassIdx].holders} people can bypass production gates`,
      detail: "Every owner and admin can use the emergency bypass. Fewer admins means fewer ways around your gates.",
      memberId: first.member.id, capabilityId: BYPASS,
    });
  }
  for (const r of rows) {
    const sug = r.use?.suggestion;
    if (!sug) continue;
    const first = (POWER_CAPABILITIES as readonly string[]).find((c) => sug.removes.includes(c)) ?? sug.removes[0];
    needs.push({
      kind: "unused_access", tone: "wait",
      title: `${r.member.label} could be ${sug.label}`,
      detail: sug.sentence,
      memberId: r.member.id, capabilityId: first,
    });
  }
  for (const r of rows) {
    const cr = r.member.customRole;
    if (!cr) continue;
    if (r.cells.some((c) => c.steps.some((s) => s.layer === "custom_role" && s.effect === "removes"))) continue;
    const firstRemoved = cr.removed.find((id) => input.capabilities.some((c) => c.id === id)) ?? input.capabilities[0]?.id;
    if (!firstRemoved) continue;
    needs.push({
      kind: "custom_role_no_effect", tone: "wait",
      title: `${cr.name} changes nothing for ${r.member.label}`,
      detail: `Everything it removes is already missing from ${label(r.member.role)}.`,
      memberId: r.member.id, capabilityId: firstRemoved,
    });
  }
  const order: Record<AmNeedKind, number> = { break_glass: 0, wide_bypass: 1, elevated_power: 2, unused_access: 3, custom_role_no_effect: 4 };
  needs.sort((a, b) => order[a.kind] - order[b.kind]);

  const people = rows.length;
  const bypass = bypassIdx >= 0 ? capabilities[bypassIdx].holders : 0;
  const elevated = rows.filter((r) => r.member.elevation).length;
  const headline = `${people} ${people === 1 ? "person" : "people"}, ${input.capabilities.length} capabilities`;
  const sub: string[] = [
    bypass ? `${bypass} can bypass production gates` : "Nobody can bypass production gates",
    ...(elevated ? [`${elevated} ${elevated === 1 ? "is" : "are"} on time-limited access right now`] : []),
  ];
  const narrow = rows.filter((r) => r.use?.suggestion).length;
  if (narrow) sub.push(`${narrow} could do with a narrower role`);
  const unread = [!input.customRolesKnown ? "custom roles" : null, !input.elevationsKnown ? "time-limited access" : null].filter(Boolean);
  const caveat = unread.length ? `${unread.join(" and ")} couldn't be read just now, so the map shows built-in roles${input.customRolesKnown ? " and custom roles" : ""}${input.elevationsKnown ? " and elevations" : ""} only.`.replace(/^./, (c) => c.toUpperCase()) : null;
  const useCaveat = input.use && input.use.lastUsed === null ? "Recent use couldn't be read just now, so nobody is called unused." : null;
  return { capabilities, rows, needs, headline, sub: sub.join(" · "), caveat: [caveat, useCaveat].filter(Boolean).join(" ") || null };
}
