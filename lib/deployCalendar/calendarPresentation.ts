/**
 * Words and shapes shared by the desktop Deployments → Calendar tab and the cockpit Governance → Deploy
 * calendar tab. Pure; safe to import from the desktop app.
 */
import type { CalendarDeploy, CalendarEnvironment, CalendarPolicy, CalendarSlot, UpcomingSlot } from "./calendarKernel";
import { calendarTime, checkSentences, clockTime } from "./calendarKernel";
import type { OwBooked } from "../releaseops/openWater";

export interface DeployCalendarData {
  environments: CalendarEnvironment[];
  slots: CalendarSlot[];
  deploys: CalendarDeploy[] | null;
  policy: CalendarPolicy;
  myFeed: { id: string; createdAt: string; lastReadAt: string | null } | null;
  me: string;
  meId: string;
  /** Members a slot can be handed to. Missing on an older server. */
  members?: Array<{ id: string; label: string }>;
  readAt: string;
  canManage: boolean;
}

/** The first sentence that needs a look, for the slot's bar on the picture; none when the slot fits. */
export const slotFirstWarning = (u: UpcomingSlot): string | undefined => (u.check.verdict === "clear" ? undefined : checkSentences(u.check, u.envName, new Date(u.slot.startsAt)).find((s) => !s.startsWith("Inside")));

/** Booked slots as bars on the Open water picture; a slot that needs a look carries its first sentence. */
export function slotsAsBooked(upcoming: readonly UpcomingSlot[], firstWarning: (u: UpcomingSlot) => string | undefined): OwBooked[] {
  return upcoming.map((u) => ({ environmentId: u.slot.environmentId, at: u.slot.startsAt, until: u.slot.endsAt, label: u.slot.title, id: u.slot.id, by: u.slot.bookedBy, warn: firstWarning(u) }));
}

/** "Thu 10 Dec, 14:00 to 15:00" — the end shows only the clock when it is the same day. */
export function slotWhen(slot: Pick<CalendarSlot, "startsAt" | "endsAt">, timeZone?: string): string {
  const a = new Date(slot.startsAt); const b = new Date(slot.endsAt);
  const sameDay = a.toLocaleDateString("en-GB", timeZone ? { timeZone } : {}) === b.toLocaleDateString("en-GB", timeZone ? { timeZone } : {});
  return `${calendarTime(slot.startsAt, timeZone)} to ${sameDay ? clockTime(slot.endsAt, timeZone) : calendarTime(slot.endsAt, timeZone)}`;
}

/** " · through GitHub Actions" for a deploy V19 didn't start itself; empty for V19's own deploys. */
export function deployVia(deploy: Pick<CalendarDeploy, "via"> | undefined): string {
  return deploy?.via ? ` · through ${deploy.via}` : "";
}

/** One deploy that matched no slot: "acme/api · Production · Thu 10 Dec, 14:05 · @dana · through GitHub Actions". */
export function unplannedLine(deploy: CalendarDeploy, environmentName: string, timeZone?: string): string {
  return `${deploy.repositoryFullName ?? "A deploy"} · ${environmentName} · ${calendarTime(deploy.startedAt ?? deploy.at, timeZone)}${deploy.by ? ` · ${deploy.by}` : ""}${deployVia(deploy)}`;
}

export const POLICY_WORDS = {
  feeds: { on: "Members can subscribe in their own calendar", off: "Calendar subscriptions are off" },
  feedDetail: { full: "Subscribed calendars show titles, repositories and who booked", busy: "Subscribed calendars show only that an environment is booked" },
  overlap: { warn: "Overlapping slots are allowed, with a warning to both", refuse: "A slot can't overlap another on the same environment" },
} as const;
