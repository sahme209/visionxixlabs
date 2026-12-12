import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import { HEALTH_LABEL, type HealthBand } from "@/lib/founder/operations";
import { usageDropText, usageRiseText } from "@/lib/founder/usageDrop";
import { FILTER_TEXT, QUIET_DAYS, SORT_TEXT, daysQuiet, fallingUse, isGoneQuiet, risingUse, stoppedAFeature, FREE_ACTIVE_MIN, type CustomerFilter, type CustomerList, type CustomerSort } from "@/lib/founder/customerList";
import { BTN_SECONDARY } from "./buttons";

const BAND_TONE: Record<HealthBand, string> = { healthy: "bg-emerald-400/15 text-emerald-200", watch: "bg-white/[0.04] text-zinc-100", at_risk: "bg-rose-400/15 text-rose-100", new: "bg-sky-400/15 text-sky-100" };
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Never");
const href = (filter: CustomerFilter, sort: CustomerSort, tag: string | null = null) => {
  const q = new URLSearchParams();
  if (filter !== "all") q.set("filter", filter);
  if (sort !== "attention") q.set("sort", sort);
  if (tag) q.set("tag", tag);
  const s = q.toString();
  return `/founder/workspaces${s ? `?${s}` : ""}`;
};

/** Every customer workspace, filterable and sortable from the address bar. Read-only. */
export function CustomerListView({ list }: { list: CustomerList | null }) {
  if (list === null) return <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">The workspace list could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>;
  const asOf = new Date(list.asOf);
  const quietText = (r: CustomerList["rows"][number]) => { const d = daysQuiet(r, asOf); return d === null ? "never used" : `quiet ${d} days`; };
  const changeBadge = (r: CustomerList["rows"][number]) => {
    const c = fallingUse(r, asOf);
    if (c) return <span className="ml-1.5 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-300" title={usageDropText(c)}>use down {Math.abs(c.changePct ?? 0)}%</span>;
    const stopped = stoppedAFeature(r, asOf) ? r.stoppedFeature : undefined;
    if (stopped) return <span className="ml-1.5 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-300" title={`${stopped.prev30} uses in the 30 days before, none in the last 30`}>stopped {stopped.label}</span>;
    const up = risingUse(r, asOf);
    if (up) return <span className="ml-1.5 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-300" title={usageRiseText(up)}>use up {Math.abs(up.changePct ?? 0)}%</span>;
    return !r.paying && r.topFeature ? <span className="ml-1.5 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-300" title={`${r.topFeature.last30} uses in the last 30 days`}>uses {r.topFeature.label}</span> : null;
  };
  return (
    <section aria-labelledby="customers-heading" className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <h2 id="customers-heading" className="text-lg font-medium">All workspaces <span className="text-sm font-normal text-zinc-500">({list.total})</span></h2>
        <a href={`/api/founder/workspaces-csv${href(list.filter, list.sort, list.tag ?? null).slice("/founder/workspaces".length)}`} className={BTN_SECONDARY}>Download CSV</a>
        <nav aria-label="Sort" className="ml-auto flex flex-wrap gap-1 text-xs">{(Object.keys(SORT_TEXT) as CustomerSort[]).map((s) => (
          <Link key={s} href={href(list.filter, s, list.tag ?? null)} aria-current={s === list.sort ? "true" : undefined} className={`rounded-md px-2 py-1 ${s === list.sort ? "bg-white/10 text-zinc-50" : "text-zinc-400 hover:text-white"}`}>{SORT_TEXT[s]}</Link>
        ))}</nav>
      </div>
      <nav aria-label="Filter" className="flex flex-wrap gap-1.5 text-xs">{(Object.keys(FILTER_TEXT) as CustomerFilter[]).map((f) => (
        <Link key={f} href={href(f, list.sort, list.tag ?? null)} aria-current={f === list.filter ? "true" : undefined} className={`rounded-full border px-2.5 py-1 ${f === list.filter ? "border-white/30 bg-white/10 text-zinc-50" : "border-white/10 text-zinc-400 hover:text-white"}`}>{FILTER_TEXT[f]} <span className="tabular-nums text-zinc-500">{f === "feature_stopped" && !list.featuresRead ? "?" : list.counts[f]}</span></Link>
      ))}</nav>
      {list.tags === null && list.tag ? <p role="status" className="text-sm text-zinc-300">Your tags could not be read right now, so V19 cannot say which workspaces carry &ldquo;{list.tag}&rdquo;. Nothing is shown rather than a guess; reload to try again.</p> : list.tags && list.tags.length > 0 ? (
        <nav aria-label="Your tags" className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-zinc-500">Your tags</span>{list.tags.map(({ tag, accounts }) => (
          <Link key={tag} href={href(list.filter, list.sort, tag === list.tag ? null : tag)} aria-current={tag === list.tag ? "true" : undefined} className={`rounded-full border px-2.5 py-1 ${tag === list.tag ? "border-white/30 bg-white/10 text-zinc-50" : "border-white/10 text-zinc-400 hover:text-white"}`}>#{tag} <span className="tabular-nums text-zinc-500">{accounts}</span></Link>
        ))}{list.tag ? <Link href={href(list.filter, list.sort)} className="px-1 text-zinc-400 underline underline-offset-4 hover:text-white">Clear tag</Link> : null}</nav>
      ) : null}
      {list.filter === "gone_quiet" && list.rows.length > 0 ? <p className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-zinc-100">These workspaces pay but have not used V19 for {QUIET_DAYS} days or more, the earliest sign of a cancellation. Start with <Link href={href("gone_quiet", "paid")} className="underline underline-offset-4">the ones that paid most</Link>, and open each one for its members and history, or <Link href="/founder/outreach" className="underline underline-offset-4">open the drafted notes</Link> for the most urgent.</p> : null}
      {list.filter === "usage_rising" && list.rows.length > 0 ? <p className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-zinc-100">These workspaces pay and used V19 at least twice as much in the last 4 weeks as in the 4 before (deployments and product use counted together), a rise too large to be chance. A team growing into V19 is the moment to offer more environments or approvers and to ask for a reference. Each workspace page has a drafted note.</p> : null}
      {list.filter === "free_active" && list.rows.length > 0 ? <p className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-zinc-100">These workspaces do not pay yet but were active this week, with {FREE_ACTIVE_MIN} or more events in the last 4 weeks. They already rely on V19, so they are the best upgrade prospects. Each row names the feature the workspace used most in the last 30 days, and each workspace page has a drafted note that names it.</p> : null}
      {list.filter === "usage_falling" && list.rows.length > 0 ? <p className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-zinc-100">These workspaces pay and still use V19, but used it half as much or less in the last 4 weeks as in the 4 before (deployments and product use counted together), a drop too large to be chance. That often comes before going quiet. It is a reason to ask, not proof they are leaving. Start with <Link href={href("usage_falling", "paid")} className="underline underline-offset-4">the ones that paid most</Link>, or <Link href="/founder/outreach" className="underline underline-offset-4">open the drafted notes</Link>.</p> : null}
      {list.filter === "feature_stopped" && list.rows.length > 0 ? <p className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-zinc-100">These workspaces pay and still use V19, but one feature they used at least 3 times in the 30 days before was not used at all in the last 30. Something may have broken or been replaced elsewhere; it is not proof they are leaving. Each workspace page has a drafted note naming the feature, and <Link href="/founder/outreach" className="underline underline-offset-4">Reach out today</Link> lists the most urgent.</p> : null}
      {list.filter === "feature_stopped" && !list.featuresRead ? <p role="status" className="text-sm text-zinc-300">Feature use could not be read right now, so V19 cannot say who stopped a feature. Nothing is shown rather than a guess; reload to try again.</p> : list.tags === null && list.tag ? null : list.rows.length === 0 ? <p className="text-sm text-zinc-400">No workspace matches this filter{list.tag ? ` with the tag “${list.tag}”` : ""}.</p> : (
        <div className="overflow-x-auto rounded-2xl border border-white/8 bg-[#0f0f0f]">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Workspaces, {FILTER_TEXT[list.filter].toLowerCase()}, {list.tag ? `, tagged ${list.tag}` : ""}, sorted by {SORT_TEXT[list.sort].toLowerCase()}</caption>
            <thead className="text-xs text-zinc-500"><tr>
              <th className="px-4 py-2 font-normal">Workspace</th><th className="px-2 py-2 font-normal">Health</th><th className="px-2 py-2 font-normal">Plan</th>
              <th className="px-2 py-2 text-right font-normal">Members</th><th className="px-2 py-2 text-right font-normal">Paid, 12 months</th><th className="px-2 py-2 font-normal">Last active</th><th className="px-4 py-2 font-normal">Joined</th>
            </tr></thead>
            <tbody className="divide-y divide-white/[0.06]">{list.rows.map((r) => (
              <tr key={r.organizationId} className="hover:bg-white/[0.02]">
                <td className="px-4 py-2"><Link href={`/founder/workspaces/${r.organizationId}`} className="text-zinc-100 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{workspaceLabel(r.organizationId)}</Link>{(r.tags ?? []).map((t) => <Link key={t} href={href(list.filter, list.sort, t)} className="ml-1.5 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-400 hover:text-white">#{t}</Link>)}</td>
                <td className="px-2 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] ${BAND_TONE[r.band]}`} title={r.reasons.join(" · ") || undefined}>{HEALTH_LABEL[r.band]}{r.band === "new" ? "" : ` · ${r.score}`}</span></td>
                <td className="px-2 py-2 capitalize text-zinc-300">{r.tier ?? "free"}{r.planStatus === "trialing" ? " (trial)" : r.planStatus === "past_due" ? " (payment failed)" : ""}</td>
                <td className="px-2 py-2 text-right tabular-nums text-zinc-300">{r.members}</td>
                <td className="px-2 py-2 text-right tabular-nums text-zinc-200">{usd(r.paid12mCents)}</td>
                <td className="px-2 py-2 text-zinc-400">{date(r.lastActiveAt)}{isGoneQuiet(r, asOf) ? <span className="ml-1.5 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-300">{quietText(r)}</span> : null}{changeBadge(r)}</td>
                <td className="px-4 py-2 text-zinc-500">{date(r.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-zinc-500">{list.shown < list.counts[list.filter] ? `Showing the first ${list.shown} of ${list.counts[list.filter]}. ` : ""}Health uses the same score as Customer health on Run the business; hover a badge for its reasons. Paid is AI credits and add-ons net of refunds plus usage billing sent to Stripe.</p>
    </section>
  );
}
