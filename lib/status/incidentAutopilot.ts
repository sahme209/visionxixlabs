/**
 * Incident autopilot for the public status page. Pure; no I/O.
 *
 * Runs after each hourly status sample. It opens, updates and resolves incidents on its own,
 * so customers see an honest status page without anyone typing one:
 *   - Open: a component that counts toward overall status is degraded or down in the current
 *     sample AND the previous one (two readings, so one blip does not page the world).
 *   - Update: an open automatic incident whose component got worse, or that recovered once
 *     (moves to "monitoring").
 *   - Resolve: every component of an automatic incident is operational in two readings.
 * "unknown" readings never open or close anything: we only say what we measured.
 * Incidents a person published are never touched, and no automatic incident is opened for a
 * component a person's open incident already covers, or for a component inside a scheduled
 * maintenance window that is in progress (planned work is announced separately). When the
 * maintenance windows can't be read (`maintenance: null`), no new incident is opened, because
 * the component may be in planned work; updates and resolves still run, and the next hourly
 * sample opens it if the problem is still there and no window covers it.
 */
import type { StatusComponent, StatusVerdict } from "./publicStatusBuilder";

export const INCIDENT_AUTOPILOT_ACTOR = "v19-ops-autopilot";

export interface OpenIncident {
  id: string;
  title: string;
  impact: string;
  status: string;
  components: string[];
  createdByUserId: string;
}

export type IncidentAction =
  | { kind: "open"; componentId: string; title: string; impact: "minor" | "major"; body: string }
  | { kind: "update"; incidentId: string; status: "investigating" | "monitoring"; impact?: "minor" | "major"; body: string }
  | { kind: "resolve"; incidentId: string; body: string };

const BAD: ReadonlySet<StatusVerdict> = new Set(["degraded", "down"]);
const impactFor = (v: StatusVerdict): "minor" | "major" => (v === "down" ? "major" : "minor");

export function planIncidentActions(input: {
  current: readonly StatusComponent[];
  /** Verdicts from the previous sample, by component id. */
  previous: ReadonlyMap<string, StatusVerdict>;
  open: readonly OpenIncident[];
  /** Components inside a maintenance window in progress now; null when the windows couldn't be read. */
  maintenance?: ReadonlySet<string> | null;
}): IncidentAction[] {
  const actions: IncidentAction[] = [];
  const counted = input.current.filter((c) => !c.informational);
  const byId = new Map(counted.map((c) => [c.id, c]));
  const auto = input.open.filter((i) => i.createdByUserId === INCIDENT_AUTOPILOT_ACTOR);
  const covered = new Set(input.open.flatMap((i) => i.components));

  for (const incident of auto) {
    const comps = incident.components.map((id) => byId.get(id)).filter((c): c is StatusComponent => Boolean(c));
    if (comps.length === 0) continue;
    if (comps.some((c) => c.verdict === "unknown")) continue;
    const worst = comps.some((c) => c.verdict === "down") ? "down" : comps.some((c) => c.verdict === "degraded") ? "degraded" : "operational";
    const labels = comps.map((c) => c.label).join(", ");
    if (worst === "operational") {
      const steady = comps.every((c) => input.previous.get(c.id) === "operational");
      if (steady) actions.push({ kind: "resolve", incidentId: incident.id, body: `${labels} has been working normally in two checks in a row. This incident is resolved.` });
      else if (incident.status !== "monitoring") actions.push({ kind: "update", incidentId: incident.id, status: "monitoring", body: `${labels} is working normally again. We're watching it to confirm it stays that way.` });
      continue;
    }
    const impact = impactFor(worst);
    if (impact === "major" && incident.impact === "minor") {
      actions.push({ kind: "update", incidentId: incident.id, status: "investigating", impact, body: `${labels} is now unavailable. Latest check: ${comps.map((c) => c.detail).join(" ")}`.slice(0, 4000) });
    } else if (incident.status === "monitoring") {
      actions.push({ kind: "update", incidentId: incident.id, status: "investigating", body: `${labels} is having problems again. Latest check: ${comps.map((c) => c.detail).join(" ")}`.slice(0, 4000) });
    }
  }

  for (const c of counted) {
    if (input.maintenance === null) break;
    if (!BAD.has(c.verdict) || covered.has(c.id) || input.maintenance?.has(c.id)) continue;
    const prev = input.previous.get(c.id);
    if (!prev || !BAD.has(prev)) continue;
    const impact = impactFor(c.verdict);
    actions.push({
      kind: "open",
      componentId: c.id,
      impact,
      title: `${c.label} ${c.verdict === "down" ? "unavailable" : "degraded"}`.slice(0, 140),
      body: `Our automatic checks found ${c.label} ${c.verdict === "down" ? "unavailable" : "not working normally"} in two checks in a row. ${c.detail} We'll post updates here as it changes.`.slice(0, 4000),
    });
  }
  return actions;
}

/**
 * Components whose incident would have opened this hour but was held back because the
 * maintenance windows couldn't be read. Pure; used only to record the hold in the audit log.
 */
export function opensHeldForUnreadMaintenance(input: Omit<Parameters<typeof planIncidentActions>[0], "maintenance">): string[] {
  return planIncidentActions({ ...input, maintenance: new Set() })
    .flatMap((a) => (a.kind === "open" ? [a.componentId] : []));
}

/** Samples are hourly; a previous sample counts as the reading just before this one only inside this window. */
export const PREVIOUS_SAMPLE_MIN_GAP_MS = 15 * 60_000;
export const PREVIOUS_SAMPLE_MAX_GAP_MS = 2 * 60 * 60_000;

/**
 * Whether the latest stored sample may stand as "the check before this one". The autopilot
 * opens and resolves only on two readings in a row, so a sample from hours or days ago (the
 * hourly sample stopped for a while) must not count: a component degraded yesterday and now
 * is not "two checks in a row", and neither is one that worked yesterday and works now. A
 * sample taken minutes ago (a repeat run) is too close to be a second reading. Outside the
 * window, or with no readable time, the autopilot plans as if there were no previous sample:
 * it opens and resolves nothing this hour and decides at the next one.
 */
export function previousSampleCounts(takenAt: unknown, now: Date): boolean {
  if (!(takenAt instanceof Date) || Number.isNaN(takenAt.getTime())) return false;
  const gap = now.getTime() - takenAt.getTime();
  return gap >= PREVIOUS_SAMPLE_MIN_GAP_MS && gap <= PREVIOUS_SAMPLE_MAX_GAP_MS;
}
