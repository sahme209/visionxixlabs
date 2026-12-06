/**
 * What happened after the founder's notes (pure). For every account marked contacted in the last
 * 30 days, compares what the customer records show now with the reason for the note, so the founder
 * can see whether personal outreach is working. Facts only: "active again" means V19 recorded
 * activity after the note, never a guess at why.
 */
import type { CustomerRow } from "./customerList";
import type { OutreachLog } from "./outreachLog";

export const OUTCOME_WINDOW_DAYS = 30;
export type OutcomeKind = "back" | "paid" | "converted" | "kept" | "waiting" | "lost";
export const OUTCOME_TEXT: Record<OutcomeKind, string> = {
  back: "Active again after your note",
  paid: "Payment fixed",
  converted: "Now paying",
  kept: "No longer set to cancel",
  waiting: "No change yet",
  lost: "Cancelled or stopped paying",
};

export const WORKED: ReadonlySet<OutcomeKind> = new Set<OutcomeKind>(["back", "paid", "converted", "kept"]);
export interface Outcome { organizationId: string; action: string; contactedAt: string; kind: OutcomeKind }
export interface OutreachOutcomes { notes: number; worked: number; rows: Outcome[] }

/** Reasons that were about money, judged by the plan; the rest are judged by activity. */
const PAYMENT_ACTIONS = new Set(["payment"]);
const SALE_ACTIONS = new Set(["trial", "upgrade"]);

export function outreachOutcome(action: string, at: string, row: CustomerRow | undefined): OutcomeKind {
  if (!row) return "lost";
  if (PAYMENT_ACTIONS.has(action)) return row.planStatus === "past_due" ? "waiting" : row.paying ? "paid" : "lost";
  if (SALE_ACTIONS.has(action) && row.paying) return "converted";
  if (action === "cancel") return !row.paying ? "lost" : row.reasons.includes("Set to cancel") ? "waiting" : "kept";
  const activeAfter = row.lastActiveAt !== null && Date.parse(row.lastActiveAt) > Date.parse(at);
  return activeAfter ? "back" : "waiting";
}

/** Every note in the window, newest first, with how many worked. */
export function outreachOutcomes(log: OutreachLog, rows: CustomerRow[], now: Date): OutreachOutcomes {
  const byId = new Map(rows.map((r) => [r.organizationId, r]));
  const since = now.getTime() - OUTCOME_WINDOW_DAYS * 86_400_000;
  const out = Object.entries(log.contacted)
    .filter(([, e]) => Date.parse(e.at) >= since)
    .sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at))
    .map(([organizationId, e]) => ({ organizationId, action: e.action, contactedAt: e.at, kind: outreachOutcome(e.action, e.at, byId.get(organizationId)) }));
  return { notes: out.length, worked: out.filter((o) => WORKED.has(o.kind)).length, rows: out };
}
