/**
 * Desktop session health (pure): signed-in desktop sessions that need a look. Shown at the top of cockpit
 * Audit & security → Desktop sessions (owners and admins) by app/control/audit-security/
 * OrganizationSessionsPanel.tsx, from the sessions GET /api/control/audit-security/sessions returns.
 * It never revokes anything itself; the panel's buttons do, one session at a time, as before.
 */

/** A session not seen for this many days is called unused (a lost or retired device, most often). */
export const IDLE_DAYS = 30;
/** One person signed in on more devices than this is worth a look. */
export const MANY_DEVICES = 3;

export interface DshSession {
  id: string;
  userId: string;
  /** The person's name or email, or null when it couldn't be read. */
  person: string | null;
  /** true: an accepted member; false: not a member any more; null: membership couldn't be read. */
  member: boolean | null;
  deviceLabel: string;
  lastSeenAt: Date;
}

export type DshKind = "left_workspace" | "idle" | "many_devices";
export interface DshNeed { kind: DshKind; tone: "bad" | "wait"; title: string; detail: string; sessionIds: string[]; action: string }
export interface DesktopSessionScene { tone: "ok" | "wait" | "bad"; headline: string; needs: DshNeed[] }

const DAY = 86_400_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const devices = (list: DshSession[]) => {
  const names = list.slice(0, 3).map((s) => s.deviceLabel);
  return list.length > 3 ? `${names.join(", ")} and ${list.length - 3} more` : names.join(", ");
};
/** "Dana" for a known person; never a raw id. */
export const personLabel = (s: Pick<DshSession, "person" | "member">) => s.person ?? (s.member === false ? "Someone who left" : "Someone V19 couldn't name");

export function desktopSessionHealth(sessions: readonly DshSession[], now: Date): DesktopSessionScene {
  const needs: DshNeed[] = [];
  const byUser = new Map<string, DshSession[]>();
  for (const s of sessions) byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s]);

  const flagged = new Set<string>();
  for (const list of byUser.values()) {
    if (list[0].member !== false) continue;
    for (const s of list) flagged.add(s.id);
    needs.push({
      kind: "left_workspace", tone: "bad",
      title: `${personLabel(list[0])} isn't a member any more but is still signed in on ${plural(list.length, "device")}`,
      detail: `${devices(list)}. Sign ${list.length === 1 ? "it" : "them"} out so the device can't come back to this workspace.`,
      sessionIds: list.map((s) => s.id), action: list.length === 1 ? "Sign it out" : `Sign out all ${list.length}`,
    });
  }

  const idle = sessions.filter((s) => !flagged.has(s.id) && now.getTime() - s.lastSeenAt.getTime() >= IDLE_DAYS * DAY);
  if (idle.length) {
    for (const s of idle) flagged.add(s.id);
    const who = [...new Set(idle.map(personLabel))];
    needs.push({
      kind: "idle", tone: "wait",
      title: `${plural(idle.length, "desktop session")} unused for ${IDLE_DAYS} days or more`,
      detail: `${devices(idle)} (${who.slice(0, 3).join(", ")}${who.length > 3 ? " and others" : ""}). A device nobody opens is often lost or retired; signing it out costs nothing, since the person can pair it again.`,
      sessionIds: idle.map((s) => s.id), action: idle.length === 1 ? "Sign it out" : `Sign out all ${idle.length}`,
    });
  }

  for (const list of byUser.values()) {
    if (list[0].member === false || list.length <= MANY_DEVICES) continue;
    needs.push({
      kind: "many_devices", tone: "wait",
      title: `${personLabel(list[0])} is signed in on ${list.length} devices`,
      detail: `${devices(list)}. That can be right for someone who moves between machines; if any of them isn't theirs any more, sign that one out below.`,
      sessionIds: [], action: "",
    });
  }

  const tone: DesktopSessionScene["tone"] = needs.some((n) => n.tone === "bad") ? "bad" : needs.length ? "wait" : "ok";
  const headline = needs.length ? `${plural(needs.length, "desktop session problem")} to look at` : "Every signed-in desktop is in use by a member";
  return { tone, headline, needs };
}
