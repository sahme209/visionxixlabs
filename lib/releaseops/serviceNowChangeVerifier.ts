/**
 * Read a change request's state from ServiceNow itself (parity: Harness's ServiceNow approval step,
 * which polls). Used when an environment's change-ticket rule says `verify: "servicenow"`: V19 asks
 * ServiceNow at deploy time instead of relying only on states the ITSM pushed. Read-only Table API
 * call with the workspace's ServiceNow connection; never writes. Pure except for the injected fetch.
 */
import type { ChangeTicketRecordView } from "./changeTickets";

const ORIGIN = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.service-now\.com$/;
const NUMBER = /^CHG\d{5,12}$/;
// ServiceNow change states (Table API, display_value=false).
const STATE = { new: "-5", assess: "-4", authorize: "-3", scheduled: "-2", implement: "-1", review: "0", closed: "3", canceled: "4" } as const;

export type ServiceNowChangeRead = { ok: true; record: ChangeTicketRecordView & { approvedBy: string | null } } | { ok: false; error: "servicenow_change_not_found" | "servicenow_verification_unavailable" };

/** "2026-12-01 22:00:00" (UTC in the Table API) → Date. */
function snDate(v: unknown): Date | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(`${v.replace(" ", "T")}Z`);
  return Number.isFinite(d.getTime()) ? d : null;
}

export async function readServiceNowChange(input: { instanceOrigin: string; accessToken: string; number: string; fetchImpl?: typeof fetch; signal?: AbortSignal; now?: Date }): Promise<ServiceNowChangeRead> {
  if (!ORIGIN.test(input.instanceOrigin) || !NUMBER.test(input.number) || !input.accessToken || /[\s]/.test(input.accessToken)) return { ok: false, error: "servicenow_verification_unavailable" };
  const q = new URLSearchParams({ sysparm_query: `number=${input.number}`, sysparm_fields: "number,state,approval,start_date,end_date,sys_updated_on", sysparm_limit: "2", sysparm_display_value: "false", sysparm_exclude_reference_link: "true" });
  try {
    const signal = input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
    const res = await (input.fetchImpl ?? fetch)(`${input.instanceOrigin}/api/now/table/change_request?${q.toString()}`, { method: "GET", redirect: "error", credentials: "omit", cache: "no-store", headers: { accept: "application/json", Authorization: `Bearer ${input.accessToken}` }, signal });
    if (res.status !== 200) return { ok: false, error: "servicenow_verification_unavailable" };
    const text = await res.text();
    if (text.length > 64 * 1024) return { ok: false, error: "servicenow_verification_unavailable" };
    const body = JSON.parse(text) as { result?: unknown };
    if (!Array.isArray(body.result)) return { ok: false, error: "servicenow_verification_unavailable" };
    const rows = body.result.filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && (r as Record<string, unknown>).number === input.number);
    if (rows.length === 0) return { ok: false, error: "servicenow_change_not_found" };
    if (rows.length > 1) return { ok: false, error: "servicenow_verification_unavailable" };
    const r = rows[0];
    const state = String(r.state ?? "");
    const approval = String(r.approval ?? "");
    const mapped = state === STATE.closed ? "closed" : state === STATE.canceled ? "cancelled" : approval === "rejected" ? "rejected"
      : approval === "approved" && (state === STATE.scheduled || state === STATE.implement) ? "approved" : "pending";
    const at = input.now ?? new Date();
    return { ok: true, record: { provider: "servicenow", ticketKey: input.number, state: mapped, environmentSlug: null, commitSha: null, windowStart: snDate(r.start_date), windowEnd: snDate(r.end_date), createdAt: at, sourceUpdatedAt: snDate(r.sys_updated_on), approvedBy: mapped === "approved" ? "ServiceNow (read by V19)" : null } };
  } catch {
    return { ok: false, error: "servicenow_verification_unavailable" };
  }
}
