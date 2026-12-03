/**
 * Every customer workspace on one list for the founder (pure): health, plan, money and activity,
 * with simple filters and sorts chosen from the page's address. Read-only.
 */
import { rankHealth, type HealthBand, type WorkspaceHealth } from "./operations";

export type CustomerFilter = "all" | "paying" | "at_risk" | "watch" | "new" | "trial" | "never_active";
export type CustomerSort = "attention" | "paid" | "active" | "newest";
export const FILTER_TEXT: Record<CustomerFilter, string> = {
  all: "All", paying: "Paying", at_risk: "At risk", watch: "Watch", new: "New", trial: "On trial", never_active: "Never active",
};
export const SORT_TEXT: Record<CustomerSort, string> = { attention: "Needs attention first", paid: "Paid most", active: "Recently active", newest: "Newest" };

export interface CustomerRow extends WorkspaceHealth { createdAt: string; planStatus: string | null; paid12mCents: number }
export interface CustomerList { rows: CustomerRow[]; total: number; shown: number; counts: Record<CustomerFilter, number>; filter: CustomerFilter; sort: CustomerSort }

const isFilter = (v: unknown): v is CustomerFilter => typeof v === "string" && Object.hasOwn(FILTER_TEXT, v);
const isSort = (v: unknown): v is CustomerSort => typeof v === "string" && Object.hasOwn(SORT_TEXT, v);
export const parseFilter = (v: unknown): CustomerFilter => (isFilter(v) ? v : "all");
export const parseSort = (v: unknown): CustomerSort => (isSort(v) ? v : "attention");

const BANDS: HealthBand[] = ["at_risk", "watch", "new"];
function matches(r: CustomerRow, f: CustomerFilter): boolean {
  if (f === "all") return true;
  if (f === "paying") return r.paying;
  if (f === "trial") return r.planStatus === "trialing";
  if (f === "never_active") return r.lastActiveAt === null;
  return BANDS.includes(f as HealthBand) && r.band === f;
}

export function customerList(all: CustomerRow[], filter: CustomerFilter, sort: CustomerSort, limit = 200): CustomerList {
  const counts = Object.fromEntries((Object.keys(FILTER_TEXT) as CustomerFilter[]).map((f) => [f, all.filter((r) => matches(r, f)).length])) as Record<CustomerFilter, number>;
  const picked = all.filter((r) => matches(r, filter));
  const byId = (a: CustomerRow, b: CustomerRow) => a.organizationId.localeCompare(b.organizationId);
  const sorted =
    sort === "attention" ? (rankHealth(picked) as CustomerRow[]) :
    sort === "paid" ? [...picked].sort((a, b) => b.paid12mCents - a.paid12mCents || byId(a, b)) :
    sort === "active" ? [...picked].sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? "") || byId(a, b)) :
    [...picked].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byId(a, b));
  const rows = sorted.slice(0, limit);
  return { rows, total: all.length, shown: rows.length, counts, filter, sort };
}

const cell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
const csvHealth: Record<HealthBand, string> = { healthy: "Healthy", watch: "Watch", at_risk: "At risk", new: "New" };

/** The same list as the page (same filter, sort and limit), one line per workspace, money in US dollars. */
export function customerListCsv(list: CustomerList): string {
  const head = ["Workspace id", "Health", "Score", "Why", "Plan", "Plan status", "Paying", "Members", "Paid, 12 months (USD)", "Deployments, 30 days", "AI calls, 30 days", "Last active", "Joined"];
  const lines = list.rows.map((r) => [
    r.organizationId, csvHealth[r.band], r.band === "new" ? null : r.score, r.reasons.join("; "), r.tier ?? "free", r.planStatus, r.paying ? "yes" : "no",
    r.members, (r.paid12mCents / 100).toFixed(2), r.deployments30, r.aiCalls30, r.lastActiveAt?.slice(0, 10) ?? "never", r.createdAt.slice(0, 10),
  ].map(cell).join(","));
  return [head.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
}
