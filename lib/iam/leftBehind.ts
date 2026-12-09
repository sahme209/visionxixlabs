/**
 * Left behind: what people who no longer belong to the workspace still hold. Pure: no I/O, no clock.
 * Drawn by components/cockpit/LeftBehind.tsx on Members → People (owners and admins), read by
 * lib/iam/leftBehindFacts.ts, tidied by POST /api/control/members/left-behind.
 *
 * Removing someone (or their identity provider turning them off over SCIM) ends their sessions and
 * their API keys, but the things they set up stay where they were:
 *   - on-call: a rotation or a cover shift that still names them, or an escalation step that pages
 *     them directly, so a page can reach nobody (never tidied here: someone has to take the shift);
 *   - V19 Watch rolling back as them: the rollback runs as that person, so it now can't run;
 *   - V19 change tickets they raised that are still open;
 *   - approval hand-offs they gave the V19 Agent, Agent goals and routines they started, deploy
 *     slots they booked ahead, API keys they made that still work.
 * The last group can be tidied in one step (take back, stop, switch off, cancel, revoke); every
 * one of those already refuses to act for someone who left, so tidying removes noise and risk, never
 * work a current member owns. A source that couldn't be read is listed as not known, never as clear.
 */

export type LbKind =
  | "on_call_rotation"
  | "on_call_cover"
  | "escalation_step"
  | "watch_rollback"
  | "change_ticket"
  | "approval_handoff"
  | "agent_goal"
  | "agent_routine"
  | "deploy_slot"
  | "api_key";

export type LbSource = "on_call" | "watch" | "tickets" | "handoffs" | "goals" | "routines" | "slots" | "api_keys";

export interface LbFacts {
  /** Accepted members right now. */
  memberUserIds: string[];
  /** Email of each accepted member (API keys name their maker by email). */
  memberEmails: string[];
  /** userId → how people read them (name or email); missing means the account is gone. */
  people: Record<string, string>;
  /** Each list is null when it couldn't be read. */
  schedules: { id: string; name: string; participantUserIds: string[] }[] | null;
  /** Cover shifts that haven't ended. */
  overrides: { scheduleId: string; userId: string; startsAt: string; endsAt: string }[] | null;
  policies: { id: string; name: string; userTargets: string[] }[] | null;
  /** Services in rollback mode. */
  watch: { id: string; name: string; rollbackUserId: string | null }[] | null;
  /** Open tickets (awaiting approval or approved). */
  tickets: { number: number; title: string; state: string; requestedBy: string }[] | null;
  /** Active hand-offs that haven't expired. */
  handoffs: { id: string; grantedBy: string; scope: string; environment: string }[] | null;
  /** Goals still active or waiting for a person. */
  goals: { id: string; title: string; createdByUserId: string }[] | null;
  /** Routines still switched on. */
  routines: { id: string; name: string; createdByUserId: string }[] | null;
  /** Booked slots that haven't ended; forTicket = a change ticket's own slot (the ticket owns it). */
  slots: { id: string; title: string; startsAt: string; bookedByUserId: string | null; forTicket: boolean }[] | null;
  /** Keys not revoked; createdBy is the maker's email. */
  apiKeys: { id: string; name: string; createdBy: string | null }[] | null;
}

export interface LbItem {
  kind: LbKind;
  tone: "bad" | "wait";
  title: string;
  detail: string;
  /** Tidied by the one-step clean-up; false means a person has to choose who takes it over. */
  tidy: boolean;
  href: string;
}

export interface LbPerson {
  /** userId, or "key:<email>" for keys whose maker has no account here. */
  id: string;
  label: string;
  items: LbItem[];
  tidyCount: number;
}

export interface LeftBehindScene {
  headline: string;
  sub: string;
  people: LbPerson[];
  /** Sources that couldn't be read: the list may be missing items from them. */
  unknown: LbSource[];
  tone: "ok" | "wait" | "bad";
}

const SOURCE_LABEL: Record<LbSource, string> = {
  on_call: "on-call", watch: "V19 Watch", tickets: "change tickets", handoffs: "approval hand-offs",
  goals: "Agent goals", routines: "Agent routines", slots: "deploy slots", api_keys: "API keys",
};

/** Kinds that leave something unguarded go first. */
const ORDER: LbKind[] = ["escalation_step", "on_call_rotation", "on_call_cover", "watch_rollback", "approval_handoff", "api_key", "change_ticket", "agent_goal", "agent_routine", "deploy_slot"];

const norm = (e: string) => e.trim().toLowerCase();
const day = (iso: string) => iso.slice(0, 10);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function listSources(): LbSource[] {
  return Object.keys(SOURCE_LABEL) as LbSource[];
}

export function leftBehind(f: LbFacts): LeftBehindScene {
  const members = new Set(f.memberUserIds);
  const memberEmails = new Set(f.memberEmails.map(norm));
  const byPerson = new Map<string, LbPerson>();
  const label = (id: string) => f.people[id] ?? "Someone who left";
  const add = (id: string, personLabel: string, item: LbItem) => {
    const p = byPerson.get(id) ?? { id, label: personLabel, items: [], tidyCount: 0 };
    p.items.push(item);
    if (item.tidy) p.tidyCount += 1;
    byPerson.set(id, p);
  };
  const gone = (id: string | null | undefined): id is string => typeof id === "string" && id.length > 0 && !members.has(id);
  const unknown: LbSource[] = [];

  if (f.schedules && f.overrides && f.policies) {
    const scheduleName = new Map(f.schedules.map((s) => [s.id, s.name]));
    for (const s of f.schedules) {
      for (const u of new Set(s.participantUserIds)) {
        if (!gone(u)) continue;
        add(u, label(u), {
          kind: "on_call_rotation", tone: "bad", tidy: false, href: "/control/on-call?tab=schedules",
          title: `Still in the ${s.name} rotation`,
          detail: "When their turn comes, a page goes to someone who can't answer it. Take them out of the rotation.",
        });
      }
    }
    for (const o of f.overrides) {
      if (!gone(o.userId)) continue;
      add(o.userId, label(o.userId), {
        kind: "on_call_cover", tone: "bad", tidy: false, href: "/control/on-call?tab=schedules",
        title: `Covers ${scheduleName.get(o.scheduleId) ?? "a schedule"} from ${day(o.startsAt)} to ${day(o.endsAt)}`,
        detail: "That cover shift replaces whoever the rotation names. Give it to someone who's here.",
      });
    }
    for (const p of f.policies) {
      for (const u of new Set(p.userTargets)) {
        if (!gone(u)) continue;
        add(u, label(u), {
          kind: "escalation_step", tone: "bad", tidy: false, href: "/control/on-call?tab=escalation",
          title: `Paged directly by the ${p.name} escalation policy`,
          detail: "That step pages nobody now. Point it at a schedule or a current member.",
        });
      }
    }
  } else unknown.push("on_call");

  if (f.watch) {
    for (const w of f.watch) {
      if (!gone(w.rollbackUserId)) continue;
      add(w.rollbackUserId, label(w.rollbackUserId), {
        kind: "watch_rollback", tone: "bad", tidy: false, href: "/control/watch",
        title: `V19 Watch rolls ${w.name} back as them`,
        detail: "A rollback runs as that person, so it can't run now. Choose someone who's here to roll back as.",
      });
    }
  } else unknown.push("watch");

  if (f.tickets) {
    for (const t of f.tickets) {
      if (!gone(t.requestedBy)) continue;
      add(t.requestedBy, label(t.requestedBy), {
        kind: "change_ticket", tone: "wait", tidy: false, href: "/control/tickets",
        title: `V19-${t.number} is still ${t.state === "approved" ? "approved" : "waiting for approval"}`,
        detail: `“${t.title}” has nobody to carry it out. Withdraw it, or raise it again under someone who's here.`,
      });
    }
  } else unknown.push("tickets");

  if (f.handoffs) {
    for (const h of f.handoffs) {
      if (!gone(h.grantedBy)) continue;
      add(h.grantedBy, label(h.grantedBy), {
        kind: "approval_handoff", tone: "wait", tidy: true, href: "/control/governance?tab=handoffs",
        title: h.scope === "standing" ? `Handed ${h.environment} deploys to the V19 Agent` : `Handed a ${h.environment} approval to the V19 Agent`,
        detail: "The Agent won't approve for someone who left, so this hand-off only waits. Take it back.",
      });
    }
  } else unknown.push("handoffs");

  if (f.goals) {
    for (const g of f.goals) {
      if (!gone(g.createdByUserId)) continue;
      add(g.createdByUserId, label(g.createdByUserId), {
        kind: "agent_goal", tone: "wait", tidy: true, href: "/control/ai-agents",
        title: `Agent goal “${g.title}” is still open`,
        detail: "Each step rechecks membership, so it can't run again. Stop it.",
      });
    }
  } else unknown.push("goals");

  if (f.routines) {
    for (const r of f.routines) {
      if (!gone(r.createdByUserId)) continue;
      add(r.createdByUserId, label(r.createdByUserId), {
        kind: "agent_routine", tone: "wait", tidy: true, href: "/control/ai-agents",
        title: `Agent routine “${r.name}” is still on`,
        detail: "It can't run for someone who left. Switch it off.",
      });
    }
  } else unknown.push("routines");

  if (f.slots) {
    for (const s of f.slots) {
      if (!gone(s.bookedByUserId)) continue;
      add(s.bookedByUserId, label(s.bookedByUserId), {
        kind: "deploy_slot", tone: "wait", tidy: !s.forTicket, href: "/control/governance?tab=calendar",
        title: `Deploy slot “${s.title}” on ${day(s.startsAt)}`,
        detail: s.forTicket ? "It belongs to a change ticket; withdrawing the ticket frees it." : "It holds time on the calendar nobody will use. Cancel it.",
      });
    }
  } else unknown.push("slots");

  if (f.apiKeys) {
    const idByEmail = new Map(Object.entries(f.people).map(([id, l]) => [norm(l), id]));
    for (const k of f.apiKeys) {
      if (!k.createdBy || !k.createdBy.includes("@") || memberEmails.has(norm(k.createdBy))) continue;
      const id = idByEmail.get(norm(k.createdBy)) ?? `key:${norm(k.createdBy)}`;
      add(id, byPerson.get(id)?.label ?? k.createdBy, {
        kind: "api_key", tone: "bad", tidy: true, href: "/control/api-keys",
        title: `API key “${k.name}” still works`,
        detail: "Someone who left made it, so whoever holds it can still reach the workspace. Revoke it.",
      });
    }
  } else unknown.push("api_keys");

  const people = [...byPerson.values()];
  for (const p of people) p.items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const rank = (p: LbPerson) => (p.items.some((i) => i.tone === "bad") ? 0 : 1);
  people.sort((a, b) => rank(a) - rank(b) || b.items.length - a.items.length || a.label.localeCompare(b.label));

  const items = people.reduce((n, p) => n + p.items.length, 0);
  const tone: LeftBehindScene["tone"] = people.some((p) => rank(p) === 0) ? "bad" : items ? "wait" : "ok";
  const unknownLine = unknown.length ? ` Couldn't read ${unknown.map((u) => SOURCE_LABEL[u]).join(", ")}, so this may be missing some.` : "";
  if (!items) {
    return {
      headline: unknown.length ? "Nothing found from people who left, but not everything could be read" : "Nothing is left with people who left",
      sub: `On-call, V19 Watch, change tickets, hand-offs, Agent goals and routines, deploy slots and API keys all name current members.${unknownLine}`,
      people, unknown, tone: unknown.length ? "wait" : "ok",
    };
  }
  const tidy = people.reduce((n, p) => n + p.tidyCount, 0);
  return {
    headline: `${plural(people.length, "person", "people")} who left still ${people.length === 1 ? "holds" : "hold"} ${plural(items, "thing")}`,
    sub: `${tidy ? `${tidy} can be tidied in one step. ` : ""}${items - tidy ? `${plural(items - tidy, "needs", "need")} someone here to take ${items - tidy === 1 ? "it" : "them"} over.` : ""}${unknownLine}`.trim(),
    people, unknown, tone,
  };
}

/** What the one-step tidy-up will do for one person, said before they press it. */
export function tidySentence(p: LbPerson): string {
  const n = (k: LbKind) => p.items.filter((i) => i.kind === k && i.tidy).length;
  const parts = [
    n("approval_handoff") && `take back ${plural(n("approval_handoff"), "hand-off")}`,
    n("agent_goal") && `stop ${plural(n("agent_goal"), "Agent goal")}`,
    n("agent_routine") && `switch off ${plural(n("agent_routine"), "routine")}`,
    n("deploy_slot") && `cancel ${plural(n("deploy_slot"), "deploy slot")}`,
    n("api_key") && `revoke ${plural(n("api_key"), "API key")}`,
  ].filter((x): x is string => Boolean(x));
  if (!parts.length) return "";
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return text[0].toUpperCase() + text.slice(1) + ".";
}
