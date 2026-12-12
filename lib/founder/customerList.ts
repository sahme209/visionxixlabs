/**
 * Every customer workspace on one list for the founder (pure): health, plan, money and activity,
 * with simple filters and sorts chosen from the page's address. Read-only.
 */
import { rankHealth, type HealthBand, type WorkspaceHealth } from "./operations";
import { usageChange, type UsageChange, type WindowCounts } from "./usageDrop";
import { stoppedFeature, topFeatures } from "./accountInsights";
import type { WorkspaceFeatures } from "./featureAdoption";

export type CustomerFilter = "all" | "paying" | "at_risk" | "watch" | "new" | "trial" | "gone_quiet" | "usage_falling" | "usage_rising" | "free_active" | "feature_stopped" | "never_active";
export type CustomerSort = "attention" | "paid" | "active" | "newest";
export const FILTER_TEXT: Record<CustomerFilter, string> = {
  all: "All", paying: "Paying", at_risk: "At risk", watch: "Watch", new: "New", trial: "On trial", gone_quiet: "Paying, gone quiet", usage_falling: "Paying, use falling", usage_rising: "Paying, use rising", free_active: "Free, in steady use", feature_stopped: "Paying, stopped a feature", never_active: "Never active",
};
export const SORT_TEXT: Record<CustomerSort, string> = { attention: "Needs attention first", paid: "Paid most", active: "Recently active", newest: "Newest" };

export interface CustomerRow extends WorkspaceHealth {
  createdAt: string; planStatus: string | null; paid12mCents: number;
  /** The founder's own tags from account notes; absent when the notes were not read. */
  tags?: string[];
  /** Counted activity, last 28 days and the 28 before; absent when it was not read. */
  activity?: WindowCounts;
  /** The feature this workspace used most in the 30 days before and not at all in the last 30; absent when none or not read. */
  stoppedFeature?: { label: string; prev30: number; lastAt: string };
  /** The feature this workspace used most in the last 30 days; absent when none or not read. */
  topFeature?: { label: string; last30: number };
}
/** `featuresRead` is false when feature use could not be read: the "stopped a feature" count is then unknown, never zero. */
export interface CustomerList { rows: CustomerRow[]; total: number; shown: number; counts: Record<CustomerFilter, number>; filter: CustomerFilter; sort: CustomerSort; asOf: string; featuresRead: boolean; tag?: string | null; tags?: Array<{ tag: string; accounts: number }> | null }

/** Each row with the feature it stopped using and the one it used most, from every workspace's own feature use. */
export function withStoppedFeatures(rows: CustomerRow[], byOrg: Map<string, WorkspaceFeatures>): CustomerRow[] {
  return rows.map((r) => {
    const features = byOrg.get(r.organizationId);
    const f = stoppedFeature(features);
    const [top] = topFeatures(features, 1);
    if (!f && !top) return r;
    return { ...r, ...(f ? { stoppedFeature: { label: f.label, prev30: f.prev30, lastAt: f.lastAt } } : {}), ...(top ? { topFeature: { label: top.label, last30: top.last30 } } : {}) };
  });
}

const isFilter = (v: unknown): v is CustomerFilter => typeof v === "string" && Object.hasOwn(FILTER_TEXT, v);
const isSort = (v: unknown): v is CustomerSort => typeof v === "string" && Object.hasOwn(SORT_TEXT, v);
export const parseFilter = (v: unknown): CustomerFilter => (isFilter(v) ? v : "all");
export const parseSort = (v: unknown): CustomerSort => (isSort(v) ? v : "attention");

const BANDS: HealthBand[] = ["at_risk", "watch", "new"];
/** Days a paying workspace may go without activity before it counts as gone quiet. */
export const QUIET_DAYS = 14;
/** Whole days since the workspace was last active, or null when it never was. */
export function daysQuiet(r: Pick<CustomerRow, "lastActiveAt">, now: Date): number | null {
  return r.lastActiveAt === null ? null : Math.max(0, Math.floor((now.getTime() - Date.parse(r.lastActiveAt)) / 86_400_000));
}
/** Paying, but no activity for QUIET_DAYS or more (or never): the earliest sign of a cancellation. */
export function isGoneQuiet(r: CustomerRow, now: Date): boolean {
  const d = daysQuiet(r, now);
  return r.paying && (d === null || d >= QUIET_DAYS);
}
/** The drop in use when a paying, still-active workspace is clearly using V19 less; null otherwise. */
export function fallingUse(r: CustomerRow, now: Date): UsageChange | null {
  if (!r.paying || !r.activity || isGoneQuiet(r, now)) return null;
  const c = usageChange(r.activity);
  return c.falling ? c : null;
}
/** The rise in use when a paying, still-active workspace is clearly using V19 more; null otherwise. */
export function risingUse(r: CustomerRow, now: Date): UsageChange | null {
  if (!r.paying || !r.activity || isGoneQuiet(r, now)) return null;
  const c = usageChange(r.activity);
  return c.rising ? c : null;
}
/** Paying, still active, and stopped a feature it used regularly. A workspace gone quiet stopped everything, so it is left to that filter. */
export function stoppedAFeature(r: CustomerRow, now: Date): boolean {
  return r.paying && !!r.stoppedFeature && !isGoneQuiet(r, now);
}
/** Events in the last 28 days a free workspace needs to count as in steady use. */
export const FREE_ACTIVE_MIN = 20;
/** Days within which a free workspace must have been active to count as in steady use. */
export const FREE_ACTIVE_DAYS = 7;
/** Not paying (trials included), active in the last week and at least FREE_ACTIVE_MIN events in 4 weeks: the best upgrade prospects. */
export function inSteadyFreeUse(r: CustomerRow, now: Date): boolean {
  if (r.paying || !r.activity) return false;
  const d = daysQuiet(r, now);
  return d !== null && d <= FREE_ACTIVE_DAYS && Math.floor(r.activity.recent) >= FREE_ACTIVE_MIN;
}
function matches(r: CustomerRow, f: CustomerFilter, now: Date): boolean {
  if (f === "all") return true;
  if (f === "paying") return r.paying;
  if (f === "trial") return r.planStatus === "trialing";
  if (f === "never_active") return r.lastActiveAt === null;
  if (f === "gone_quiet") return isGoneQuiet(r, now);
  if (f === "usage_falling") return fallingUse(r, now) !== null;
  if (f === "usage_rising") return risingUse(r, now) !== null;
  if (f === "free_active") return inSteadyFreeUse(r, now);
  if (f === "feature_stopped") return stoppedAFeature(r, now);
  return BANDS.includes(f as HealthBand) && r.band === f;
}

/** Puts the founder's own tags (from the account-notes doc) on each row; rows without an entry get none. */
export function withTags(rows: CustomerRow[], tagsByOrg: Record<string, { tags: string[] }>): CustomerRow[] {
  return rows.map((r) => ({ ...r, tags: tagsByOrg[r.organizationId]?.tags ?? [] }));
}

/** `opts.tag` narrows the list further to accounts carrying that tag. `opts.tags` is null when the notes could not be read. */
export function customerList(all: CustomerRow[], filter: CustomerFilter, sort: CustomerSort, limit = 200, now: Date = new Date(), featuresRead = false, opts: { tag?: string | null; tags?: Array<{ tag: string; accounts: number }> | null } = {}): CustomerList {
  const tag = opts.tag ?? null;
  const counts = Object.fromEntries((Object.keys(FILTER_TEXT) as CustomerFilter[]).map((f) => [f, all.filter((r) => matches(r, f, now)).length])) as Record<CustomerFilter, number>;
  const picked = all.filter((r) => matches(r, filter, now) && (!tag || (r.tags ?? []).includes(tag)));
  const byId = (a: CustomerRow, b: CustomerRow) => a.organizationId.localeCompare(b.organizationId);
  const sorted =
    sort === "attention" ? (rankHealth(picked) as CustomerRow[]) :
    sort === "paid" ? [...picked].sort((a, b) => b.paid12mCents - a.paid12mCents || byId(a, b)) :
    sort === "active" ? [...picked].sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? "") || byId(a, b)) :
    [...picked].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byId(a, b));
  const rows = sorted.slice(0, limit);
  return { rows, total: all.length, shown: rows.length, counts, filter, sort, asOf: now.toISOString(), featuresRead, tag, tags: opts.tags };
}

const cell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
const csvHealth: Record<HealthBand, string> = { healthy: "Healthy", watch: "Watch", at_risk: "At risk", new: "New" };

/** The same list as the page (same filter, sort and limit), one line per workspace, money in US dollars. */
export function customerListCsv(list: CustomerList): string {
  const head = ["Workspace id", "Health", "Score", "Why", "Plan", "Plan status", "Paying", "Members", "Paid, 12 months (USD)", "Deployments, 30 days", "AI calls, 30 days", "Activity, last 28 days", "Activity, 28 days before", "Stopped feature", "Most used feature, 30 days", "Tags", "Last active", "Joined"];
  const lines = list.rows.map((r) => [
    r.organizationId, csvHealth[r.band], r.band === "new" ? null : r.score, r.reasons.join("; "), r.tier ?? "free", r.planStatus, r.paying ? "yes" : "no",
    r.members, (r.paid12mCents / 100).toFixed(2), r.deployments30, r.aiCalls30, r.activity?.recent ?? null, r.activity?.prior ?? null, r.stoppedFeature?.label ?? null, r.topFeature?.label ?? null, r.tags?.join(" ") ?? null, r.lastActiveAt?.slice(0, 10) ?? "never", r.createdAt.slice(0, 10),
  ].map(cell).join(","));
  return [head.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
}
