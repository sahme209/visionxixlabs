/**
 * Change-ticket gate (parity: Harness Jira/ServiceNow approval steps, Octopus ITSM approvals). Pure.
 *
 * An environment can require every deploy to name a change ticket. The customer's Jira Automation rule
 * or ServiceNow business rule records the ticket's state in V19 with a `change:record` API key whenever
 * it changes (approved, rejected, cancelled, closed). A deploy is allowed only when the LATEST record
 * for that ticket says approved, the ticket covers this environment and commit when it names them, and
 * now is inside the ticket's implementation window when it has one. V19 never trusts the deployer's word
 * that a ticket is approved.
 */
export const CHANGE_PROVIDERS = ["jira", "servicenow"] as const;
export type ChangeProvider = (typeof CHANGE_PROVIDERS)[number];
export const CHANGE_STATES = ["approved", "rejected", "cancelled", "closed"] as const;
export type ChangeState = (typeof CHANGE_STATES)[number];

export interface ChangeTicketRule { provider: ChangeProvider; keyPattern?: string }
export interface ChangeTicketRecordView {
  provider: string; ticketKey: string; state: string; environmentSlug: string | null; commitSha: string | null;
  windowStart: Date | null; windowEnd: Date | null; createdAt: Date;
}

const KEY: Record<ChangeProvider, RegExp> = {
  jira: /^[A-Z][A-Z0-9_]{1,19}-[1-9]\d{0,9}$/,
  servicenow: /^CHG\d{5,12}$/,
};

export function isChangeProvider(v: unknown): v is ChangeProvider {
  return typeof v === "string" && (CHANGE_PROVIDERS as readonly string[]).includes(v);
}

export function validTicketKey(provider: ChangeProvider, key: string): boolean {
  return KEY[provider].test(key);
}

/** Stored rule → rule, null (no rule) or "unreadable" (fail closed). */
export function parseChangeTicketRule(json: unknown): ChangeTicketRule | null | "unreadable" {
  if (json === null || json === undefined) return null;
  if (typeof json !== "object" || Array.isArray(json)) return "unreadable";
  const r = json as Record<string, unknown>;
  if (!isChangeProvider(r.provider)) return "unreadable";
  if (r.keyPattern !== undefined) {
    // A project key prefix such as "CHG" or "OPS": letters, digits and underscore only.
    if (typeof r.keyPattern !== "string" || !/^[A-Z][A-Z0-9_]{0,19}$/.test(r.keyPattern)) return "unreadable";
    return { provider: r.provider, keyPattern: r.keyPattern };
  }
  return { provider: r.provider };
}

export type ChangeTicketGate =
  | { ok: true; ticketKey: string | null }
  | { ok: false; error: "change_ticket_rule_unreadable" | "change_ticket_required" | "change_ticket_invalid" | "change_ticket_not_recorded" | "change_ticket_not_approved" | "change_ticket_wrong_environment" | "change_ticket_wrong_commit" | "change_ticket_outside_window"; ticketKey?: string; state?: string };

/** Decide whether a deploy may proceed under the environment's change-ticket rule. */
export function evaluateChangeTicket(input: {
  rule: ChangeTicketRule | null | "unreadable";
  ticketKey: string | null;
  latest: ChangeTicketRecordView | null;
  environmentSlug: string;
  commitSha: string;
  now: Date;
}): ChangeTicketGate {
  if (input.rule === "unreadable") return { ok: false, error: "change_ticket_rule_unreadable" };
  if (input.rule === null) return { ok: true, ticketKey: null };
  const key = (input.ticketKey ?? "").trim();
  if (!key) return { ok: false, error: "change_ticket_required" };
  if (!validTicketKey(input.rule.provider, key) || (input.rule.keyPattern && !key.startsWith(`${input.rule.keyPattern}`))) return { ok: false, error: "change_ticket_invalid", ticketKey: key };
  const r = input.latest;
  if (!r) return { ok: false, error: "change_ticket_not_recorded", ticketKey: key };
  if (r.state !== "approved") return { ok: false, error: "change_ticket_not_approved", ticketKey: key, state: r.state };
  if (r.environmentSlug && r.environmentSlug !== input.environmentSlug) return { ok: false, error: "change_ticket_wrong_environment", ticketKey: key };
  if (r.commitSha && r.commitSha.toLowerCase() !== input.commitSha.toLowerCase()) return { ok: false, error: "change_ticket_wrong_commit", ticketKey: key };
  const t = input.now.getTime();
  if ((r.windowStart && t < r.windowStart.getTime()) || (r.windowEnd && t >= r.windowEnd.getTime())) return { ok: false, error: "change_ticket_outside_window", ticketKey: key };
  return { ok: true, ticketKey: key };
}
