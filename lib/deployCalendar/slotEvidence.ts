/**
 * Planned vs what happened, for a release evidence pack (pure). Each successful deployment of the commit is
 * matched with a booked slot on its environment by the calendar's own `reconcile`: on time (sent from
 * 15 minutes before the slot to its end), late (up to 2 hours after), or without a slot. Only this commit's
 * deployments are matched, so a slot another commit used can still show here as this commit's slot.
 */
import { reconcile, type CalendarSlot } from "./calendarKernel";

export interface SlotEvidenceDeployment {
  id: string; environmentId: string; environment: string; createdAt: string; status: string; conclusion: string | null;
  repositoryFullName: string; rollbackOf?: string | null;
}
export type SlotEvidenceOutcome = "on_time" | "late" | "no_slot";
export interface PackSlotRecord {
  deploymentId: string; environment: string; sentAt: string; outcome: SlotEvidenceOutcome;
  /** The environment needed a booked slot (slot-gate:on) when the pack was exported. */
  slotRequired: boolean;
  rollback: boolean;
  slotId: string | null; slotTitle: string | null; slotStartsAt: string | null; slotEndsAt: string | null; slotBookedBy: string | null;
  lateByMinutes: number | null;
}

export function slotEvidence(input: { deployments: readonly SlotEvidenceDeployment[]; slots: readonly CalendarSlot[]; slotRequiredEnvironmentIds: ReadonlySet<string>; now: Date }): PackSlotRecord[] {
  const done = input.deployments.filter((d) => d.status === "completed" && d.conclusion === "success");
  const { slots } = reconcile(input.slots, done.map((d) => ({ id: d.id, environmentId: d.environmentId, at: d.createdAt, startedAt: d.createdAt, repositoryFullName: d.repositoryFullName })), input.now);
  const bySlot = new Map(slots.filter((s) => s.deploy).map((s) => [s.deploy!.id, s]));
  return done.map((d): PackSlotRecord => {
    const m = bySlot.get(d.id);
    return {
      deploymentId: d.id, environment: d.environment, sentAt: d.createdAt,
      outcome: m ? (m.outcome === "late" ? "late" : "on_time") : "no_slot",
      slotRequired: input.slotRequiredEnvironmentIds.has(d.environmentId), rollback: Boolean(d.rollbackOf),
      slotId: m?.slot.id ?? null, slotTitle: m?.slot.title ?? null, slotStartsAt: m?.slot.startsAt ?? null, slotEndsAt: m?.slot.endsAt ?? null, slotBookedBy: m?.slot.bookedBy ?? null,
      lateByMinutes: m?.lateByMs != null ? Math.round(m.lateByMs / 60_000) : null,
    };
  }).sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.deploymentId.localeCompare(b.deploymentId));
}

/** A deploy to an environment that needs a slot, sent without one, is a gap (a rollback or an emergency bypass). */
export function slotEvidenceGaps(records: readonly PackSlotRecord[]): string[] {
  const envs = [...new Set(records.filter((r) => r.slotRequired && r.outcome === "no_slot").map((r) => r.environment))].sort();
  return envs.length ? [`A deployment to ${envs.join(", ")} went out without a booked slot although the environment needs one (a rollback or an emergency bypass; the slot rule never holds those).`] : [];
}

export function slotEvidenceLine(records: readonly PackSlotRecord[]): string {
  if (!records.length) return "no successful deployment to match with the calendar";
  const n = (o: SlotEvidenceOutcome) => records.filter((r) => r.outcome === o).length;
  return `${n("on_time")} on time in a booked slot, ${n("late")} late, ${n("no_slot")} without a slot`;
}
