/**
 * Words and shapes shared by the cockpit and desktop change-ticket screens. Browser-safe.
 */
import { TICKET_ERROR_TEXT } from "./ticketKernel";

export { TICKET_ERROR_TEXT };

export interface TicketRow {
  id: string; key: string; title: string; summary: string | null; state: string; risk: string; riskReasons: string[];
  environmentId: string; environmentName: string; environmentSlug: string; windowStart: string; windowEnd: string;
  repositoryFullName: string | null; commitSha: string | null; rollbackPlan: string | null; testPlan: string | null; requiredApprovals: number;
  requestedBy: { id: string; name: string }; approvals: Array<{ userId: string; name: string; at: string; note?: string }>;
  decidedBy: string | null; decisionNote: string | null; createdAt: string;
  progress: { phase: string; deploymentId?: string; reviewEndsAt?: string; closure?: { outcome: string; closedAt: string; deploymentId: string | null; incidentIds: string[]; summary: string } };
  canDecide: boolean; canCancel: boolean;
}
export interface TicketEnvironment { id: string; name: string; slug: string; production: boolean; requiresV19Ticket: boolean }
export interface TicketList { now: string; me: string; environments: TicketEnvironment[]; tickets: TicketRow[]; needsYou: number }

export interface SlotData { environment: { id: string; name: string }; slots: Array<{ start: string; end: string; failureNote: string | null }>; quietest: { start: string; end: string; failureNote: string | null } | null; ruleUnreadable: boolean; historyDeploys: number }

/** Where a ticket is, in one short phrase, and the dot colour that keys it. */
export function phaseLabel(t: Pick<TicketRow, "progress" | "approvals" | "requiredApprovals">): { text: string; tone: "neutral" | "blue" | "green" | "red" | "amber" } {
  const p = t.progress;
  switch (p.phase) {
    case "awaiting_approval": return { text: `Waiting for approval (${t.approvals.length} of ${t.requiredApprovals})`, tone: "amber" };
    case "scheduled": return { text: "Approved, window not open yet", tone: "blue" };
    case "window_open": return { text: "Approved, window open now", tone: "green" };
    case "deploying": return { text: "Deploying", tone: "blue" };
    case "in_review": return { text: `Deployed, in review until ${shortTime(p.reviewEndsAt ?? "")}`, tone: "blue" };
    case "rejected": return { text: "Rejected", tone: "red" };
    case "cancelled": return { text: "Withdrawn", tone: "neutral" };
    case "closed": return { text: `Closed: ${OUTCOME_LABEL[p.closure?.outcome ?? ""] ?? "done"}`, tone: p.closure?.outcome === "successful" ? "green" : p.closure?.outcome === "not_implemented" ? "neutral" : "red" };
    default: return { text: p.phase.replaceAll("_", " "), tone: "neutral" };
  }
}

export const OUTCOME_LABEL: Record<string, string> = {
  successful: "successful", successful_with_issues: "deployed with issues", failed: "failed", not_implemented: "not implemented",
};
export const RISK_LABEL: Record<string, string> = { low: "Low risk", medium: "Medium risk", high: "High risk" };

export function shortTime(isoText: string): string {
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
export function windowText(start: string, end: string): string {
  const s = new Date(start), e = new Date(end);
  const sameDay = s.toDateString() === e.toDateString();
  return `${shortTime(start)} to ${sameDay ? e.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : shortTime(end)}`;
}

/** datetime-local value (local time) for an ISO instant, and back. */
export function toLocalInput(isoText: string): string {
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(value: string): string | null {
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function ticketError(code: string | undefined, fallback: string): string {
  return (code && TICKET_ERROR_TEXT[code]) || fallback;
}

