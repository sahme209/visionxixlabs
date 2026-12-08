/**
 * Keyholders: who holds which keys to the workspace, drawn as rings around the centre of power. Owners sit
 * in the middle, then admins, then people who change things day to day, then people who can only look.
 * Each person is a dot on their ring: solid when they used the workspace in the last 90 days, hollow and
 * red when they haven't, faint when nothing has been recorded yet. Invitations still waiting are dashed
 * dots on the ring they would join. Beside the rings is the short list of what needs an owner or admin,
 * most urgent first, each with the one next step. Pure layout: no I/O and no clock of its own. Drawn by
 * keyholdersRender.ts, shared by the cockpit and the desktop app.
 */
import { buildCloseUp, closeUpSpan, type CloseUp, type CloseUpStepInput } from "../closeUp/closeUp";
import { INACTIVE_AFTER_DAYS, TRACKING_STARTED } from "./memberActivity";

export type KhActivity = "active" | "inactive" | "unknown";
export type KhTone = "none" | "ok" | "wait" | "bad";

/** What this picture reads about one accepted member. */
export interface KhMember {
  id: string; label: string; role: string; self?: boolean;
  activity: KhActivity;
  /** ISO times; null when not recorded. */
  joinedAt: string | null; lastActiveAt: string | null;
  /** True when the workspace has an allowed email domain list and this person's address is not on it. */
  outsideDomains?: boolean;
}

export interface KhInvite { email: string; role: string; sentAt: string; expiresAt: string }

export interface KhInput {
  members: readonly KhMember[]; invites?: readonly KhInvite[] | null;
  /** Access requests sent through Ask V19 in the last 30 days; null when the caller could not say. */
  accessRequests?: number | null;
  now: Date; width: number; timeZone?: string;
}

export interface KhRing { id: KhRingId; label: string; r: number; people: number }
export interface KhDot {
  id: string; kind: "member" | "invite"; ring: KhRingId; x: number; y: number; r: number;
  tone: KhTone; activity: KhActivity | "invited"; self: boolean; label: string; title: string;
}
export type KhNeedKind = "second_admin" | "inactive_power" | "inactive" | "outside_domains" | "invite_expiring" | "access_requests";
export interface KhNeed { kind: KhNeedKind; tone: KhTone; title: string; detail: string; action: string; count: number; ids: string[] }

export interface KhScene {
  size: number; cx: number; cy: number; rings: KhRing[]; dots: KhDot[]; overflow: { ring: KhRingId; x: number; y: number; label: string }[];
  needs: KhNeed[]; headline: string; sub: string;
  people: number; powerful: number; inactive: number; invited: number;
}

export type KhRingId = "owner" | "admin" | "doer" | "viewer";
const RINGS: { id: KhRingId; label: string; roles: readonly string[] }[] = [
  { id: "owner", label: "Full control", roles: ["owner"] },
  { id: "admin", label: "Manage people", roles: ["admin"] },
  { id: "doer", label: "Change things", roles: ["operator", "security_reviewer"] },
  { id: "viewer", label: "Look only", roles: ["finance_viewer", "read_only"] },
];
const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer", read_only: "Read only" };
export function khRoleLabel(role: string): string { return ROLE_LABEL[role] ?? role.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()); }
export function khRingOf(role: string): KhRingId { return RINGS.find((r) => r.roles.includes(role))?.id ?? "viewer"; }

const DAY = 86_400_000;
/** An invitation is "about to expire" in its last day, matching the Pending invitations list. */
const INVITE_SOON_MS = DAY;
const DOT_R = 6;
const GAP_DEG = 56;

function plural(n: number, one: string, many: string): string { return n === 1 ? one : many; }
function names(list: readonly string[], max = 3): string {
  if (list.length <= max) return list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return `${list.slice(0, max).join(", ")} and ${list.length - max} more`;
}
function untilWords(ms: number): string {
  const h = Math.max(1, Math.ceil(ms / 3_600_000));
  return h >= 24 ? `${Math.ceil(h / 24)} days` : `${h} ${plural(h, "hour", "hours")}`;
}

/**
 * Whether "only one person (or nobody) can manage this workspace" needs an owner or admin. Not in a
 * one-person workspace: there is nobody to promote yet, and inviting is the next setup step.
 */
export function secondAdminNeeded(counts: { members: number; managers: number }): boolean {
  if (counts.managers >= 2) return false;
  return counts.members >= 2 || counts.managers === 0;
}

/** The ranked list of what needs an owner or admin, most urgent first. Empty when nothing does. */
export function keyholderNeeds(input: Pick<KhInput, "members" | "invites" | "accessRequests" | "now">): KhNeed[] {
  const now = input.now.getTime();
  const needs: KhNeed[] = [];
  const managers = input.members.filter((m) => m.role === "owner" || m.role === "admin");
  const waitingAdmins = (input.invites ?? []).filter((i) => i.role === "owner" || i.role === "admin").length;
  // A one-person workspace (a new company, a solo developer) has nobody to promote yet: inviting is the
  // next setup step, shown right below, not an alarm. The cockpit Overview uses the same rule
  // (secondAdminNeeded), so the two pages never disagree on whether this needs you.
  if (secondAdminNeeded({ members: input.members.length, managers: managers.length })) {
    const waiting = waitingAdmins;
    needs.push({ kind: "second_admin", tone: "bad", count: managers.length, ids: managers.map((m) => m.id),
      title: managers.length === 0 ? "Nobody can manage this workspace" : "Only one person can manage this workspace",
      detail: waiting > 0 ? `${waiting} admin ${plural(waiting, "invitation is", "invitations are")} waiting to be accepted. Until then, a lost laptop or a holiday leaves nobody to change roles or pay the bill.` : "A lost laptop or a holiday leaves nobody to change roles, approve two-person changes or pay the bill.",
      action: waiting > 0 ? "See the invitation" : "Invite a second admin" });
  }
  const others = (m: KhMember) => !m.self;
  const inactivePower = input.members.filter((m) => others(m) && m.activity === "inactive" && (m.role === "owner" || m.role === "admin"));
  if (inactivePower.length) needs.push({ kind: "inactive_power", tone: "bad", count: inactivePower.length, ids: inactivePower.map((m) => m.id),
    title: `${inactivePower.length} ${plural(inactivePower.length, "person who can manage everything hasn't", "people who can manage everything haven't")} been here in ${INACTIVE_AFTER_DAYS}+ days`,
    detail: `${names(inactivePower.map((m) => m.label))}. An unused admin account is the easiest way in for an attacker.`, action: "Start an access review" });
  const outside = input.members.filter((m) => others(m) && m.outsideDomains);
  if (outside.length) needs.push({ kind: "outside_domains", tone: "bad", count: outside.length, ids: outside.map((m) => m.id),
    title: `${outside.length} ${plural(outside.length, "member's address isn't", "members' addresses aren't")} on your allowed domains`,
    detail: `${names(outside.map((m) => m.label))}. They joined before the list or were added another way.`, action: "Check allowed domains" });
  const inactive = input.members.filter((m) => others(m) && m.activity === "inactive" && m.role !== "owner" && m.role !== "admin");
  if (inactive.length) needs.push({ kind: "inactive", tone: "wait", count: inactive.length, ids: inactive.map((m) => m.id),
    title: `${inactive.length} ${plural(inactive.length, "person hasn't", "people haven't")} been here in ${INACTIVE_AFTER_DAYS}+ days`,
    detail: `${names(inactive.map((m) => m.label))}. Remove the ones who no longer need access.`, action: "Start an access review" });
  const soon = (input.invites ?? []).filter((i) => { const left = Date.parse(i.expiresAt) - now; return left > 0 && left <= INVITE_SOON_MS; })
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  if (soon.length) needs.push({ kind: "invite_expiring", tone: "wait", count: soon.length, ids: soon.map((i) => `invite:${i.email}`),
    title: soon.length === 1 ? `The invitation to ${soon[0].email} stops working in ${untilWords(Date.parse(soon[0].expiresAt) - now)}` : `${soon.length} invitations stop working within a day`,
    detail: soon.length === 1 ? "They haven't accepted yet. Resend to give them a fresh 7-day link." : `${names(soon.map((i) => i.email))} haven't accepted yet.`, action: soon.length === 1 ? "Resend it" : "Resend them" });
  const requests = input.accessRequests ?? 0;
  if (requests > 0) needs.push({ kind: "access_requests", tone: "wait", count: requests, ids: [],
    title: `${requests} ${plural(requests, "person asked", "people asked")} for more access`, detail: "Nothing changes until you change a role.", action: "See the requests" });
  return needs;
}

export function buildKeyholders(input: KhInput): KhScene {
  const now = input.now.getTime();
  const size = Math.round(Math.max(240, Math.min(340, input.width)));
  const cx = size / 2; const cy = size / 2;
  const inner = 30; const outer = size / 2 - 12;
  const step = (outer - inner) / (RINGS.length - 1);
  const invites = (input.invites ?? []).filter((i) => Date.parse(i.expiresAt) > now);
  const dots: KhDot[] = []; const overflow: KhScene["overflow"] = []; const rings: KhRing[] = [];
  RINGS.forEach((ring, ri) => {
    const r = inner + ri * step;
    const members = input.members.filter((m) => khRingOf(m.role) === ring.id)
      // The ones that need attention first, so they never fall into the "+N".
      .sort((a, b) => rank(b) - rank(a) || a.label.localeCompare(b.label));
    const waiting = invites.filter((i) => khRingOf(i.role) === ring.id).sort((a, b) => a.email.localeCompare(b.email));
    rings.push({ id: ring.id, label: ring.label, r, people: members.length });
    type Item = { kind: "member"; m: KhMember } | { kind: "invite"; i: KhInvite };
    const items: Item[] = [...members.map((m) => ({ kind: "member" as const, m })), ...waiting.map((i) => ({ kind: "invite" as const, i }))];
    const sweep = 360 - GAP_DEG;
    const capacity = Math.max(1, Math.floor(((sweep / 360) * 2 * Math.PI * r) / (DOT_R * 2 + 6)));
    const shown = items.length > capacity ? items.slice(0, capacity - 1) : items;
    const slots = shown.length + (items.length > shown.length ? 1 : 0);
    const at = (k: number) => { const deg = -90 + GAP_DEG / 2 + ((k + 0.5) * sweep) / Math.max(1, slots); const rad = (deg * Math.PI) / 180; return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }; };
    shown.forEach((item, k) => {
      const { x, y } = at(k);
      if (item.kind === "member") {
        const m = item.m;
        const tone: KhTone = m.activity === "inactive" || m.outsideDomains ? "bad" : m.activity === "active" ? "ok" : "none";
        const state = m.activity === "inactive" ? `hasn't been here in ${INACTIVE_AFTER_DAYS}+ days` : m.activity === "active" ? "active in the last 90 days" : "no activity recorded yet";
        dots.push({ id: m.id, kind: "member", ring: ring.id, x, y, r: DOT_R, tone, activity: m.activity, self: Boolean(m.self), label: m.label,
          title: `${m.label}${m.self ? " (you)" : ""}, ${khRoleLabel(m.role)}: ${state}${m.outsideDomains ? ", address outside your allowed domains" : ""}` });
      } else {
        const i = item.i;
        dots.push({ id: `invite:${i.email}`, kind: "invite", ring: ring.id, x, y, r: DOT_R - 1, tone: "wait", activity: "invited", self: false, label: i.email,
          title: `${i.email}, invited as ${khRoleLabel(i.role)}: link stops working in ${untilWords(Date.parse(i.expiresAt) - now)}` });
      }
    });
    if (items.length > shown.length) { const { x, y } = at(shown.length); overflow.push({ ring: ring.id, x, y, label: `+${items.length - shown.length}` }); }
  });

  const needs = keyholderNeeds({ ...input, invites });
  const powerful = input.members.filter((m) => m.role === "owner" || m.role === "admin").length;
  const inactive = input.members.filter((m) => m.activity === "inactive").length;
  const people = input.members.length;
  const headline = powerful === 0 ? "Nobody can manage this workspace" : `${powerful} ${plural(powerful, "person can", "people can")} manage everything here`;
  const parts = [`${people} ${plural(people, "person", "people")} in all`];
  if (inactive > 0) parts.push(`${inactive} not seen in ${INACTIVE_AFTER_DAYS}+ days`);
  if (invites.length > 0) parts.push(`${invites.length} ${plural(invites.length, "invitation", "invitations")} waiting`);
  const sub = needs.length === 0 ? `${parts.join(", ")}. Nothing needs you.` : `${parts.join(", ")}. ${needs.length === 1 ? "One thing needs you." : `${needs.length} things need you, most urgent first.`}`;
  return { size, cx, cy, rings, dots, overflow, needs, headline, sub, people, powerful, inactive, invited: invites.length };
}

function rank(m: KhMember): number { return (m.activity === "inactive" ? 2 : 0) + (m.outsideDomains ? 2 : 0) + (m.self ? 1 : 0); }

/**
 * The close-up of one dot: when the person joined and was last here, to the second, and the day they will
 * count as inactive if they don't come back. For an invitation: when it was sent and when the link stops.
 */
export function khCloseUp(input: Pick<KhInput, "members" | "invites" | "now" | "timeZone">, id: string): CloseUp | null {
  const now = input.now;
  if (id.startsWith("invite:")) {
    const inv = (input.invites ?? []).find((i) => `invite:${i.email}` === id);
    if (!inv) return null;
    return buildCloseUp({ id, kicker: "One invitation", title: `${inv.email} · ${khRoleLabel(inv.role)}`, tone: "wait", now, timeZone: input.timeZone,
      steps: [
        { at: inv.sentAt, label: `Invited as ${khRoleLabel(inv.role)}`, tone: "none" },
        { label: "Waiting for them to accept", note: "They get no access until they accept.", tone: "wait", planned: true },
        { at: inv.expiresAt, label: "The link stops working", by: "V19, by itself", planned: true },
      ],
      facts: [{ label: "Link left", value: closeUpSpan(Math.max(0, Date.parse(inv.expiresAt) - now.getTime())) }, { label: "Role", value: khRoleLabel(inv.role) }] });
  }
  const m = input.members.find((x) => x.id === id);
  if (!m) return null;
  const steps: CloseUpStepInput[] = [{ at: m.joinedAt, label: `Joined as ${khRoleLabel(m.role)}` }];
  const last = m.lastActiveAt ? Date.parse(m.lastActiveAt) : NaN;
  if (Number.isFinite(last)) steps.push({ at: m.lastActiveAt, label: "Last used the workspace", note: "Web or the desktop app.", tone: m.activity === "inactive" ? "bad" : "ok" });
  else steps.push({ label: "No visit recorded yet", note: `Visits are recorded from ${TRACKING_STARTED.toISOString().slice(0, 10)}.`, tone: "none" });
  if (m.activity === "inactive") steps.push({ at: Number.isFinite(last) ? new Date(last + INACTIVE_AFTER_DAYS * DAY).toISOString() : null, label: `Counted as inactive after ${INACTIVE_AFTER_DAYS} days away`, note: "An access review will suggest removing them.", tone: "bad" });
  else {
    const from = Number.isFinite(last) ? last : Math.max(m.joinedAt ? Date.parse(m.joinedAt) || 0 : 0, TRACKING_STARTED.getTime());
    steps.push({ at: new Date(from + INACTIVE_AFTER_DAYS * DAY).toISOString(), label: "Counts as inactive if they don't come back", by: "V19, by itself", planned: true });
  }
  return buildCloseUp({ id, kicker: "One person", title: `${m.label}${m.self ? " (you)" : ""} · ${khRoleLabel(m.role)}`, tone: m.activity === "inactive" || m.outsideDomains ? "bad" : m.activity === "active" ? "ok" : "none", now, timeZone: input.timeZone, steps,
    facts: [
      { label: "Can", value: RINGS.find((r) => r.id === khRingOf(m.role))?.label.toLowerCase() ?? "look only" },
      Number.isFinite(last) && { label: "Last here", value: `${closeUpSpan(Math.max(0, now.getTime() - last))} ago` },
      m.outsideDomains === true && { label: "Address", value: "Outside your allowed domains" },
      { label: "Record", value: m.id, mono: true },
    ] });
}
