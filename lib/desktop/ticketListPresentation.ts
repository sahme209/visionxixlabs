/**
 * How a ticket reads in the Tickets list, ordered for the person on call: what is most urgent
 * comes first, the title says what broke, and one meta line says where, since when and who owns it.
 * Raw record ids (depinc_…, cuids) never lead a row; a short reference is shown instead.
 */

type Severity = "critical" | "high" | "medium" | "low" | "unknown";
type Priority = "critical" | "high" | "normal" | "low" | "trivial" | "unknown";

export type ListTicket =
  | { kind: "incident"; id: string; severity: Severity; reportedAt: string; title?: string | null }
  | { kind: "change"; id: string; priority: Priority; reference?: string | null; observedAt?: string | null; title?: string | null };

const urgency: Record<Severity | Priority, number> = { critical: 0, high: 1, medium: 2, normal: 2, low: 3, trivial: 4, unknown: 5 };

/** 0 is the most urgent. Incidents and change tickets share one scale. */
export function ticketUrgency(record: ListTicket): number {
  return urgency[record.kind === "incident" ? record.severity : record.priority] ?? 5;
}

function stamp(record: ListTicket): number {
  const at = Date.parse(record.kind === "incident" ? record.reportedAt : record.observedAt ?? "");
  return Number.isFinite(at) ? at : 0;
}

/** Most urgent first; within one level the newest first. Stable for equal records. */
export function orderForOnCall<T extends ListTicket>(records: readonly T[]): T[] {
  return records
    .map((record, index) => ({ record, index }))
    .sort((a, b) => ticketUrgency(a.record) - ticketUrgency(b.record) || stamp(b.record) - stamp(a.record) || a.index - b.index)
    .map(entry => entry.record);
}

/**
 * A short, readable reference. A change ticket keeps its external key (CHG0031, V19-12).
 * An incident gets INC- plus the first six characters of its id body: depinc_b0a702… → INC-B0A702.
 */
export function shortTicketReference(record: ListTicket): string {
  if (record.kind === "change" && record.reference?.trim()) return record.reference.trim().slice(0, 24);
  const body = (record.id.includes("_") ? record.id.slice(record.id.lastIndexOf("_") + 1) : record.id).replace(/[^a-z0-9]/gi, "");
  return `${record.kind === "incident" ? "INC" : "CHG"}-${(body || record.id).slice(0, 6).toUpperCase()}`;
}

/** A record id that should never be shown as the main text: long, no spaces, ids or cuids. */
export function looksLikeRawId(value: string): boolean {
  return /^[a-z][a-z0-9]*_[a-f0-9]{12,}$/i.test(value) || /^c[a-z0-9]{20,}$/.test(value);
}

/** A short form of a raw id for a secondary line: cmxcjk0p8000e08l2powl86f3 → cmxcjk0p…. */
export function shortRecordId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

/** "just now", "12m ago", "3h ago", "2d ago", then the date. */
export function ticketAge(iso: string | null | undefined, now: number): string {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
