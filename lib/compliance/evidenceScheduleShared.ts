/**
 * Scheduled evidence delivery: browser-safe constants, period arithmetic and messages, shared by the
 * service, the cockpit, the desktop app and tests. Pure; no I/O.
 *
 * A schedule builds a regulator evidence pack for each finished period (month, quarter or year, UTC),
 * signs its digest with V19's published key, keeps a copy in V19 and, when chosen, writes it to the
 * workspace's own bucket through an object-storage audit stream.
 */
export const EVIDENCE_FRAMEWORKS = ["dora", "sox", "soc2", "pci", "iso27001", "hipaa", "hitrust", "nist80053"] as const;
export type EvidenceFramework = (typeof EVIDENCE_FRAMEWORKS)[number];
export const EVIDENCE_FRAMEWORK_LABELS: Record<EvidenceFramework, string> = {
  dora: "DORA (EU)", sox: "SOX ITGC", soc2: "SOC 2 CC8.1", pci: "PCI DSS 6.5", iso27001: "ISO 27001 A.8.32", hipaa: "HIPAA Security Rule", hitrust: "HITRUST CSF", nist80053: "NIST SP 800-53 CM-3",
};
export const EVIDENCE_CADENCES = ["monthly", "quarterly", "annual"] as const;
export type EvidenceCadence = (typeof EVIDENCE_CADENCES)[number];
export const EVIDENCE_CADENCE_LABELS: Record<EvidenceCadence, string> = { monthly: "Every month", quarterly: "Every quarter", annual: "Every year" };
export const MAX_EVIDENCE_SCHEDULES = 20;
export const EVIDENCE_SCHEDULE_NAME_MAX = 80;
/** Packs are built one hour into the new period, so late records from the old period have landed. */
export const EVIDENCE_SETTLE_MS = 60 * 60 * 1000;
export const EVIDENCE_SIGNATURE_AUDIENCE = "v19:evidence-delivery";
export const EVIDENCE_DELIVERY_FORMAT = "v19.evidence-delivery.v1";

const monthsIn: Record<EvidenceCadence, number> = { monthly: 1, quarterly: 3, annual: 12 };

/** Start (UTC) of the period that contains `at`. */
export function periodStart(cadence: EvidenceCadence, at: Date): Date {
  const y = at.getUTCFullYear(), m = at.getUTCMonth();
  if (cadence === "monthly") return new Date(Date.UTC(y, m, 1));
  if (cadence === "quarterly") return new Date(Date.UTC(y, m - (m % 3), 1));
  return new Date(Date.UTC(y, 0, 1));
}

const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));

/** The last finished period before `at`: from its first instant to its last millisecond. */
export function previousPeriod(cadence: EvidenceCadence, at: Date): { from: Date; to: Date } {
  const end = periodStart(cadence, at);
  return { from: addMonths(end, -monthsIn[cadence]), to: new Date(end.getTime() - 1) };
}

/** When the next pack is due: one hour into the next period. */
export function nextRunAt(cadence: EvidenceCadence, at: Date): Date {
  return new Date(addMonths(periodStart(cadence, at), monthsIn[cadence]).getTime() + EVIDENCE_SETTLE_MS);
}

export function periodLabel(cadence: EvidenceCadence, from: Date): string {
  const y = from.getUTCFullYear();
  if (cadence === "annual") return String(y);
  if (cadence === "quarterly") return `${y} Q${Math.floor(from.getUTCMonth() / 3) + 1}`;
  return `${y}-${String(from.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type ScheduleInput =
  | { ok: true; value: { name: string; framework: EvidenceFramework; cadence: EvidenceCadence; destinationStream: string | null } }
  | { ok: false; error: "schedule_name_required" | "schedule_name_too_long" | "framework_invalid" | "cadence_invalid" | "destination_invalid" };

export function checkScheduleInput(input: Record<string, unknown>): ScheduleInput {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return { ok: false, error: "schedule_name_required" };
  if (name.length > EVIDENCE_SCHEDULE_NAME_MAX) return { ok: false, error: "schedule_name_too_long" };
  if (!(EVIDENCE_FRAMEWORKS as readonly unknown[]).includes(input.framework)) return { ok: false, error: "framework_invalid" };
  if (!(EVIDENCE_CADENCES as readonly unknown[]).includes(input.cadence)) return { ok: false, error: "cadence_invalid" };
  const d = input.destinationStream;
  if (d !== undefined && d !== null && d !== "" && (typeof d !== "string" || d.length > 64)) return { ok: false, error: "destination_invalid" };
  return { ok: true, value: { name, framework: input.framework as EvidenceFramework, cadence: input.cadence as EvidenceCadence, destinationStream: typeof d === "string" && d ? d : null } };
}

/** Object key in the customer's bucket: one file per schedule and period, so a re-run rewrites it. */
export function evidenceObjectKey(prefix: string | undefined, workspaceId: string, framework: string, scheduleId: string, from: Date, to: Date): string {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  return `${prefix ?? ""}v19-evidence/${workspaceId}/${framework}/${day(from)}_${day(to)}_${scheduleId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`;
}

export interface EvidenceScheduleView {
  id: string; name: string; framework: EvidenceFramework; cadence: EvidenceCadence; destinationStream: string | null; enabled: boolean;
  nextRunAt: string; lastRunAt: string | null; lastStatus: string | null; lastError: string | null; createdByUserId: string; createdAt: string;
}
export interface EvidenceDeliveryView {
  id: string; scheduleId: string; scheduleName: string; framework: string; period: string; from: string; to: string; digest: string | null;
  signed: boolean; status: "delivered" | "stored" | "failed"; objectKey: string | null; error: string | null; trigger: "schedule" | "manual"; createdAt: string;
}

const ERRORS: Record<string, string> = {
  schedule_name_required: "Give the schedule a name.",
  schedule_name_too_long: `Keep the name under ${EVIDENCE_SCHEDULE_NAME_MAX} characters.`,
  framework_invalid: "Choose a framework.",
  cadence_invalid: "Choose how often to deliver.",
  destination_invalid: "Choose one of your bucket audit streams, or keep the pack in V19 only.",
  destination_not_object_stream: "Packs can be delivered to an S3, Azure Blob or Google Cloud Storage audit stream. Add one under audit streams first.",
  schedule_name_taken: "A schedule with that name already exists.",
  schedule_limit_reached: `A workspace can have up to ${MAX_EVIDENCE_SCHEDULES} schedules.`,
  schedule_not_found: "That schedule no longer exists.",
  delivery_not_found: "That delivery no longer exists.",
  workspace_admin_required: "Only workspace owners and admins can manage evidence schedules.",
};
export function evidenceScheduleErrorText(code: string): string { return ERRORS[code] ?? "That didn't work. Try again."; }

/** Plain words for a delivery's storage error code. */
export function deliveryErrorText(code: string | null): string {
  if (!code) return "";
  if (code === "pack_unavailable") return "The evidence couldn't be read for that period.";
  if (code === "stream_missing") return "The chosen audit stream was removed or turned off; the pack was kept in V19.";
  if (code === "issuer_not_configured") return "V19's signing identity isn't configured, so the bucket couldn't be reached.";
  return `Your bucket refused the upload (${code}). The pack was kept in V19.`;
}
