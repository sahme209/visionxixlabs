/**
 * Room to grow (pure): the other side of revenue at risk. Paying workspaces whose use clearly rose
 * (at least double over the last 4 weeks, too large to be chance) are the natural place to talk about
 * more seats, more environments or a reference; free workspaces in steady use (active this week, at
 * least 20 events in 4 weeks) are the best upgrade prospects. A sign to talk, never a promise of
 * more revenue, and the page says so.
 */
import { inSteadyFreeUse, risingUse, type CustomerRow } from "./customerList";

export interface GrowAccount {
  organizationId: string;
  /** Events in the last 4 weeks and the 4 before. */
  recent: number;
  prior: number;
  paid12mCents: number;
  /** The feature this workspace used most in the last 30 days, when feature use was read. */
  topFeature?: { label: string; last30: number };
}
export interface RoomToGrow {
  /** Paying, use clearly rising: largest payers first. */
  rising: { workspaces: number; paid12mCents: number; top: GrowAccount[] };
  /** Not paying, in steady use: most active first. */
  free: { workspaces: number; top: GrowAccount[] };
  headline: string;
  /**
   * The feature that is the most used one for the largest number of these workspaces (rising and free together),
   * out of those whose feature use was read. Left out when fewer than 2 workspaces share it.
   */
  leadingFeature?: LeadingFeature;
}

/** Counts each growing workspace's own most used feature and names the one most of them share. */
/** The feature most of a group of workspaces use most: how many of them, out of those with feature use recorded. */
export interface LeadingFeature { label: string; workspaces: number; of: number }

export function leadingFeature(accounts: readonly { topFeature?: { label: string; last30: number } }[]): LeadingFeature | undefined {
  const counts = new Map<string, number>();
  let of = 0;
  for (const a of accounts) {
    if (!a.topFeature || !(a.topFeature.last30 > 0)) continue;
    of += 1;
    counts.set(a.topFeature.label, (counts.get(a.topFeature.label) ?? 0) + 1);
  }
  const [best] = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  return best && best[1] >= 2 ? { label: best[0], workspaces: best[1], of } : undefined;
}

const paid = (r: CustomerRow) => Math.max(0, Number.isFinite(r.paid12mCents) ? r.paid12mCents : 0);
const events = (v: number | undefined) => (Number.isFinite(v) && (v as number) > 0 ? Math.floor(v as number) : 0);
const account = (r: CustomerRow): GrowAccount => ({
  organizationId: r.organizationId, recent: events(r.activity?.recent), prior: events(r.activity?.prior), paid12mCents: paid(r),
  ...(r.topFeature && r.topFeature.last30 > 0 ? { topFeature: { label: r.topFeature.label, last30: r.topFeature.last30 } } : {}),
});
const usd = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;
const ws = (n: number, kind: string) => `${n} ${kind} workspace${n === 1 ? "" : "s"}`;

export function roomToGrow(rows: readonly CustomerRow[], now: Date, top = 5): RoomToGrow {
  const rising = rows.filter((r) => risingUse(r, now) !== null).map(account)
    .sort((a, b) => b.paid12mCents - a.paid12mCents || b.recent - a.recent || a.organizationId.localeCompare(b.organizationId));
  const free = rows.filter((r) => inSteadyFreeUse(r, now)).map(account)
    .sort((a, b) => b.recent - a.recent || a.organizationId.localeCompare(b.organizationId));
  const risingCents = rising.reduce((t, a) => t + a.paid12mCents, 0);
  const parts: string[] = [];
  if (rising.length) parts.push(`${ws(rising.length, "paying")} at least doubled ${rising.length === 1 ? "its" : "their"} use in the last 4 weeks (they paid ${usd(risingCents)} in 12 months)`);
  if (free.length) parts.push(`${ws(free.length, "free")} ${free.length === 1 ? "is" : "are"} in steady use without paying`);
  const headline = parts.length === 0
    ? "No paying workspace clearly grew its use, and no free workspace is in steady use, right now."
    : `${parts.join("; ")}.`.replace(/^./, (c) => c.toUpperCase());
  const leading = leadingFeature([...rising, ...free]);
  return { rising: { workspaces: rising.length, paid12mCents: risingCents, top: rising.slice(0, top) }, free: { workspaces: free.length, top: free.slice(0, top) }, headline, ...(leading ? { leadingFeature: leading } : {}) };
}
