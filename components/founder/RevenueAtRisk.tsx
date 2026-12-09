import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import { RISK_FILTER, RISK_TEXT, type RevenueAtRisk } from "@/lib/founder/revenueAtRisk";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);

/** Revenue at risk, above the workspace list: one sentence, one bar split by sign, the largest accounts. */
export function RevenueAtRiskView({ data }: { data: RevenueAtRisk | null }) {
  if (data === null) return null;
  const total = data.atRiskCents;
  return (
    <section aria-labelledby="risk-heading" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="risk-heading" className="text-base font-medium">Revenue at risk</h2>
        {data.groups.length > 0 ? <span className="text-2xl font-semibold tabular-nums text-zinc-50">{usd(total)}</span> : null}
      </div>
      <p className="text-sm text-zinc-200">{data.headline}</p>
      {data.groups.length > 0 && total > 0 ? (
        <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-white/[0.06]">
          {data.groups.map((g, i) => <span key={g.sign} className={i % 2 === 0 ? "bg-zinc-200" : "bg-zinc-500"} style={{ width: `${(g.paid12mCents / total) * 100}%` }} />)}
        </div>
      ) : null}
      {data.groups.length > 0 ? (
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">{data.groups.map((g) => (
          <li key={g.sign} className="flex items-baseline justify-between gap-2">
            <Link href={`/founder/workspaces?filter=${RISK_FILTER[g.sign]}&sort=paid`} className="text-zinc-200 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{RISK_TEXT[g.sign]}</Link>
            <span className="tabular-nums text-zinc-400">{g.workspaces} · {usd(g.paid12mCents)}</span>
          </li>
        ))}</ul>
      ) : null}
      {data.largest.length > 0 ? (
        <div>
          <h3 className="text-xs font-medium text-zinc-400">Largest first</h3>
          <ol className="mt-1 space-y-1 text-sm">{data.largest.map((a) => (
            <li key={a.organizationId} className="flex items-baseline justify-between gap-2">
              <Link href={`/founder/workspaces/${a.organizationId}`} className="text-zinc-100 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{workspaceLabel(a.organizationId)}</Link>
              <span className="text-xs text-zinc-400">{RISK_TEXT[a.sign]} · <span className="tabular-nums text-zinc-200">{usd(a.paid12mCents)}</span></span>
            </li>
          ))}</ol>
        </div>
      ) : null}
      {!data.featuresRead && data.payingCents > 0 ? <p role="status" className="text-xs text-zinc-400">Feature use could not be read right now, so accounts that stopped a feature are not counted here.</p> : null}
      {data.groups.length > 0 ? <p className="text-xs text-zinc-500">What these accounts paid in the last 12 months, each counted once under its strongest sign. It is not a forecast: many accounts with a sign stay. <Link href="/founder/outreach" className="underline underline-offset-4 hover:text-zinc-300">Reach out today</Link> has a drafted note for the most urgent.</p> : null}
    </section>
  );
}
