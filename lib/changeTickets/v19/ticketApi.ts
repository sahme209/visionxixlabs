/**
 * V19 change tickets from a pipeline (/api/v1/v19-change-tickets). Pure: no runtime imports.
 *
 * A CI job raises its own ticket as the API key's owner, waits until it may deploy, then deploys with
 * POST /api/v1/deployments and `changeTicket: "V19-n"`. The rules are the apps' rules: the same
 * validation, risk, approvers and separation of duties. `standing` is what the job waits on.
 */
import { MAX_LEAD_DAYS, MAX_TITLE, MAX_WINDOW_HOURS } from "./ticketKernel";

export const API_TICKET_DEFAULT_MINUTES = 60;
export const API_TICKET_MIN_MINUTES = 5;
export const API_TICKET_MAX_MINUTES = MAX_WINDOW_HOURS * 60;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface ApiTicketRequest {
  environment: string; title: string; start: "now" | "next" | Date; minutes: number;
  summary: string | null; repositoryFullName: string | null; commitSha: string | null; rollbackPlan: string | null; testPlan: string | null;
  changeType: "normal" | "standard" | "emergency"; standardChangeId: string | null; emergencyReason: string | null;
}
export type ApiTicketRequestError = "invalid_payload" | "environment_required" | "title_required" | "title_too_long" | "window_invalid" | "minutes_invalid" | "window_too_far";

/** Reads the body of POST /api/v1/v19-change-tickets. Fields the apps validate (repository, commit, texts) are checked there. */
export function parseApiTicketRequest(raw: unknown, now: Date): { ok: true; value: ApiTicketRequest } | { ok: false; error: ApiTicketRequestError; detail: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_payload", detail: "Send a JSON object." };
  const b = raw as Record<string, unknown>;
  const known = new Set(["environment", "title", "startsAt", "minutes", "endsAt", "summary", "repository", "commit", "rollbackPlan", "testPlan", "changeType", "standardChange", "emergencyReason"]);
  const extra = Object.keys(b).filter((k) => !known.has(k));
  if (extra.length) return { ok: false, error: "invalid_payload", detail: `Unknown field${extra.length === 1 ? "" : "s"}: ${extra.slice(0, 5).join(", ")}.` };
  if (typeof b.environment !== "string" || !SLUG.test(b.environment)) return { ok: false, error: "environment_required", detail: "environment is an environment slug, such as production." };
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (!title) return { ok: false, error: "title_required", detail: "title says what the change is, such as api@1a2b3c4." };
  if (title.length > MAX_TITLE) return { ok: false, error: "title_too_long", detail: `title is at most ${MAX_TITLE} characters.` };
  let start: ApiTicketRequest["start"] = "now";
  if (b.startsAt !== undefined && b.startsAt !== "now") {
    if (b.startsAt === "next") start = "next";
    else if (typeof b.startsAt === "string" && Number.isFinite(Date.parse(b.startsAt)) && /\d{4}-\d{2}-\d{2}T/.test(b.startsAt)) start = new Date(Date.parse(b.startsAt));
    else return { ok: false, error: "window_invalid", detail: 'startsAt is "now", "next" or an ISO time with an offset.' };
  }
  let minutes = API_TICKET_DEFAULT_MINUTES;
  if (b.endsAt !== undefined) {
    if (b.minutes !== undefined) return { ok: false, error: "invalid_payload", detail: "Send endsAt or minutes, not both." };
    if (!(start instanceof Date) || typeof b.endsAt !== "string" || !Number.isFinite(Date.parse(b.endsAt))) return { ok: false, error: "window_invalid", detail: "endsAt needs an exact startsAt; with now or next, send minutes." };
    minutes = Math.round((Date.parse(b.endsAt) - start.getTime()) / 60_000);
  } else if (b.minutes !== undefined) {
    if (typeof b.minutes !== "number" || !Number.isInteger(b.minutes)) return { ok: false, error: "minutes_invalid", detail: `minutes is a whole number from ${API_TICKET_MIN_MINUTES} to ${API_TICKET_MAX_MINUTES}.` };
    minutes = b.minutes;
  }
  if (minutes < API_TICKET_MIN_MINUTES || minutes > API_TICKET_MAX_MINUTES) return { ok: false, error: "minutes_invalid", detail: `The window is ${API_TICKET_MIN_MINUTES} minutes to ${MAX_WINDOW_HOURS} hours.` };
  if (start instanceof Date && start.getTime() > now.getTime() + MAX_LEAD_DAYS * 86_400_000) return { ok: false, error: "window_too_far", detail: `Book at most ${MAX_LEAD_DAYS} days ahead.` };
  const text = (k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string) : null);
  const changeType = b.changeType === undefined ? "normal" : b.changeType;
  if (changeType !== "normal" && changeType !== "standard" && changeType !== "emergency") return { ok: false, error: "invalid_payload", detail: "changeType is normal, standard or emergency." };
  const standardChangeId = typeof b.standardChange === "string" && ID.test(b.standardChange) ? b.standardChange : null;
  if (changeType === "standard" && !standardChangeId) return { ok: false, error: "invalid_payload", detail: "A standard change names its standardChange id (cockpit Tickets → Standard changes)." };
  return { ok: true, value: {
    environment: b.environment, title, start, minutes,
    summary: text("summary"), repositoryFullName: text("repository"), commitSha: text("commit"), rollbackPlan: text("rollbackPlan"), testPlan: text("testPlan"),
    changeType, standardChangeId, emergencyReason: text("emergencyReason"),
  } };
}

/** Where a pipeline's ticket stands: may it deploy now, and if not, what it waits for. */
export type TicketWait = "approval" | "window" | null;
export interface TicketStanding { mayDeployNow: boolean; waitingFor: TicketWait; final: boolean; reason: string }
export function ticketStanding(t: { key: string; approvals: number; requiredApprovals: number; windowStart: Date; windowEnd: Date }, phase: string, now: Date): TicketStanding {
  const left = Math.max(1, t.requiredApprovals - t.approvals);
  switch (phase) {
    case "awaiting_approval": return { mayDeployNow: false, waitingFor: "approval", final: false, reason: `${t.key} needs ${left} more approval${left === 1 ? "" : "s"} from this environment's approvers. The key's owner can't approve it.` };
    case "scheduled": return { mayDeployNow: false, waitingFor: "window", final: false, reason: `${t.key} is approved; its window opens at ${t.windowStart.toISOString()}.` };
    case "window_open": return { mayDeployNow: true, waitingFor: null, final: false, reason: `${t.key} is approved and its window is open until ${t.windowEnd.toISOString()}. Deploy with changeTicket "${t.key}".` };
    case "deploying": case "in_review": return { mayDeployNow: false, waitingFor: null, final: false, reason: `A deploy was already made under ${t.key}; a ticket is used once.` };
    case "rejected": return { mayDeployNow: false, waitingFor: null, final: true, reason: `${t.key} was rejected.` };
    case "cancelled": return { mayDeployNow: false, waitingFor: null, final: true, reason: `${t.key} was withdrawn.` };
    default: return { mayDeployNow: false, waitingFor: null, final: true, reason: now.getTime() >= t.windowEnd.getTime() ? `${t.key} is closed; its window has ended.` : `${t.key} is closed.` };
  }
}
