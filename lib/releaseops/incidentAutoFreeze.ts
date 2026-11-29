/**
 * Incident auto-freeze (owner-approved defaults, 2026-11-29). Pure.
 *
 * Opt-in per workspace. A P1 incident that is triggered freezes production (tier prod) for at most
 * 12 hours, with a reason that names the incident. When the same incident resolves, freezes with
 * that incident's reason prefix end. Acknowledged incidents change nothing. It can only tighten:
 * a lost "resolved" event is capped by the 12-hour maximum, and people can end it early.
 */
export const INCIDENT_AUTO_FREEZE = {
  flag: "releaseops.incident_auto_freeze",
  severities: ["p1"] as readonly string[],
  maxHours: 12,
  scope: "production" as const,
} as const;

export interface IncidentSignal { provider: string; externalId: string; title: string; severity: string; status: string }

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

/** Stable prefix for one incident, used to find and end its freeze. */
export const incidentFreezePrefix = (i: Pick<IncidentSignal, "provider" | "externalId">) =>
  `Incident ${clean(i.provider).slice(0, 20)}:${clean(i.externalId).slice(0, 60)}:`;

export const incidentFreezeReason = (i: IncidentSignal) => `${incidentFreezePrefix(i)} ${clean(i.title).slice(0, 110) || "critical incident"}`.slice(0, 200);

export type AutoFreezeAction = { kind: "start"; reason: string; prefix: string } | { kind: "end"; prefix: string } | { kind: "none" };

export function autoFreezeAction(i: IncidentSignal): AutoFreezeAction {
  if (!i.externalId || !i.provider) return { kind: "none" };
  const prefix = incidentFreezePrefix(i);
  if (i.status === "resolved") return { kind: "end", prefix };
  if (i.status === "triggered" && INCIDENT_AUTO_FREEZE.severities.includes(i.severity)) return { kind: "start", reason: incidentFreezeReason(i), prefix };
  return { kind: "none" };
}
