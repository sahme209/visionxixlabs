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
/** Providers whose state is pushed to V19 (POST /api/v1/change-tickets). */
export const CHANGE_PROVIDERS = ["jira", "servicenow"] as const;
/** Providers an environment rule may require: the pushed ones, plus V19's own change tickets. */
export const RULE_PROVIDERS = [...CHANGE_PROVIDERS, "v19"] as const;
export type ChangeProvider = (typeof RULE_PROVIDERS)[number];
export const CHANGE_STATES = ["approved", "rejected", "cancelled", "closed"] as const;
export type ChangeState = (typeof CHANGE_STATES)[number];

export interface ChangeTicketRule {
  provider: ChangeProvider; keyPattern?: string;
  /** Allow one ticket to cover several deployments here (default: one deployment per ticket). */
  reusable?: boolean;
  /** "servicenow": V19 also reads the change from ServiceNow at deploy time and it must agree. */
  verify?: "servicenow";
}
export interface ChangeTicketRecordView {
  provider: string; ticketKey: string; state: string; environmentSlug: string | null; commitSha: string | null;
  windowStart: Date | null; windowEnd: Date | null; createdAt: Date;
  sourceUpdatedAt?: Date | null;
}

const KEY: Record<ChangeProvider, RegExp> = {
  jira: /^[A-Z][A-Z0-9_]{1,19}-[1-9]\d{0,9}$/,
  servicenow: /^CHG\d{5,12}$/,
  v19: /^V19-[1-9]\d{0,8}$/,
};

/**
 * True when `after` is at least as strict as `before`: adding a rule, or adding ServiceNow
 * verification, a project prefix or one-deployment-per-ticket to the same provider. Anything else
 * (removing, switching provider, dropping verification or a prefix, making tickets reusable) weakens it.
 */
export function ticketRuleTightens(before: ChangeTicketRule | null, after: ChangeTicketRule | null): boolean {
  if (!before) return true;
  if (!after || after.provider !== before.provider) return false;
  if (before.verify && !after.verify) return false;
  if (before.keyPattern && after.keyPattern !== before.keyPattern) return false;
  if (!before.reusable && after.reusable) return false;
  return true;
}

export function isChangeProvider(v: unknown): v is ChangeProvider {
  return typeof v === "string" && (RULE_PROVIDERS as readonly string[]).includes(v);
}

export function validTicketKey(provider: ChangeProvider, key: string): boolean {
  return KEY[provider].test(provider === "v19" ? key.toUpperCase() : key);
}

/** Stored rule → rule, null (no rule) or "unreadable" (fail closed). */
export function parseChangeTicketRule(json: unknown): ChangeTicketRule | null | "unreadable" {
  if (json === null || json === undefined) return null;
  if (typeof json !== "object" || Array.isArray(json)) return "unreadable";
  const r = json as Record<string, unknown>;
  if (!isChangeProvider(r.provider)) return "unreadable";
  if (r.reusable !== undefined && typeof r.reusable !== "boolean") return "unreadable";
  if (r.verify !== undefined && !(r.verify === "servicenow" && r.provider === "servicenow")) return "unreadable";
  const reusable = { ...(r.reusable === true ? { reusable: true } : {}), ...(r.verify === "servicenow" ? { verify: "servicenow" as const } : {}) };
  if (r.keyPattern !== undefined) {
    // A Jira project key such as "CHG" or "OPS": letters, digits and underscore only.
    if (r.provider !== "jira" || typeof r.keyPattern !== "string" || !/^[A-Z][A-Z0-9_]{0,19}$/.test(r.keyPattern)) return "unreadable";
    return { provider: r.provider, keyPattern: r.keyPattern, ...reusable };
  }
  return { provider: r.provider, ...reusable };
}

export type ChangeTicketGate =
  | { ok: true; ticketKey: string | null }
  | { ok: false; error: "change_ticket_rule_unreadable" | "change_ticket_required" | "change_ticket_invalid" | "change_ticket_not_recorded" | "change_ticket_not_approved" | "change_ticket_wrong_environment" | "change_ticket_wrong_commit" | "change_ticket_outside_window" | "change_ticket_already_used" | "change_ticket_recorded_by_deployer" | "change_ticket_approved_by_deployer" | "servicenow_change_not_found" | "servicenow_change_not_approved" | "servicenow_verification_unavailable"; ticketKey?: string; state?: string };

/**
 * The record that decides a ticket's state: ordered by when it changed in the source system (then by
 * arrival), and a closed or cancelled ticket stays closed, so a late or replayed "approved" can never
 * reopen it.
 */
export function decidingRecord<T extends ChangeTicketRecordView>(records: readonly T[]): T | null {
  if (!records.length) return null;
  const terminal = records.find((r) => r.state === "closed" || r.state === "cancelled");
  if (terminal) return terminal;
  const key = (r: T) => (r.sourceUpdatedAt ?? r.createdAt).getTime();
  return [...records].sort((a, b) => key(b) - key(a) || b.createdAt.getTime() - a.createdAt.getTime())[0];
}

/** Decide whether a deploy may proceed under the environment's change-ticket rule. */
export function evaluateChangeTicket(input: {
  rule: ChangeTicketRule | null | "unreadable";
  ticketKey: string | null;
  latest: ChangeTicketRecordView | null;
  environmentSlug: string;
  /** The commit being deployed; null when nothing is deployed (a runbook run), so only the environment counts. */
  commitSha: string | null;
  now: Date;
}): ChangeTicketGate {
  if (input.rule === "unreadable") return { ok: false, error: "change_ticket_rule_unreadable" };
  if (input.rule === null) return { ok: true, ticketKey: null };
  const key = (input.ticketKey ?? "").trim();
  if (!key) return { ok: false, error: "change_ticket_required" };
  if (!validTicketKey(input.rule.provider, key) || (input.rule.keyPattern && !key.startsWith(`${input.rule.keyPattern}-`))) return { ok: false, error: "change_ticket_invalid", ticketKey: key };
  const r = input.latest;
  if (!r) return { ok: false, error: "change_ticket_not_recorded", ticketKey: key };
  if (r.state !== "approved") return { ok: false, error: "change_ticket_not_approved", ticketKey: key, state: r.state };
  if (r.environmentSlug && r.environmentSlug !== input.environmentSlug) return { ok: false, error: "change_ticket_wrong_environment", ticketKey: key };
  if (r.commitSha && (input.commitSha === null || r.commitSha.toLowerCase() !== input.commitSha.toLowerCase())) return { ok: false, error: "change_ticket_wrong_commit", ticketKey: key };
  const t = input.now.getTime();
  if ((r.windowStart && t < r.windowStart.getTime()) || (r.windowEnd && t >= r.windowEnd.getTime())) return { ok: false, error: "change_ticket_outside_window", ticketKey: key };
  return { ok: true, ticketKey: key };
}
