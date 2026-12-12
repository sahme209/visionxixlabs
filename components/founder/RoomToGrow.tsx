import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import type { GrowAccount, RoomToGrow } from "@/lib/founder/roomToGrow";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const link = "underline decoration-white/20 underline-offset-4 hover:decoration-white/60";

function Accounts({ title, href, label, rows, money }: { title: string; href: string; label: string; rows: GrowAccount[]; money: boolean }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-medium text-zinc-400">{title}</h3>
        <Link href={href} className={`text-xs text-zinc-300 ${link}`}>{label}</Link>
      </div>
      <ol className="mt-1 space-y-1 text-sm">{rows.map((a) => (
        <li key={a.organizationId} className="flex items-baseline justify-between gap-2">
          <span className="min-w-0">
            <Link href={`/founder/workspaces/${a.organizationId}`} className={`text-zinc-100 ${link}`}>{workspaceLabel(a.organizationId)}</Link>
            {a.topFeature ? <span className="ml-2 text-xs text-zinc-400" title={`${a.topFeature.last30} uses in the last 30 days`}>uses {a.topFeature.label}</span> : null}
          </span>
          <span className="text-xs tabular-nums text-zinc-400">{a.prior} → <span className="text-zinc-200">{a.recent}</span> events{money ? <> · <span className="text-zinc-200">{usd(a.paid12mCents)}</span></> : null}</span>
        </li>
      ))}</ol>
    </div>
  );
}

/** Room to grow, beside revenue at risk: paying accounts growing into V19 and free accounts already relying on it. */
export function RoomToGrowView({ data }: { data: RoomToGrow | null }) {
  if (data === null) return null;
  const any = data.rising.workspaces + data.free.workspaces > 0;
  return (
    <section aria-labelledby="grow-heading" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h2 id="grow-heading" className="text-base font-medium">Room to grow</h2>
      <p className="text-sm text-zinc-200">{data.headline}</p>
      {any ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {data.rising.workspaces > 0 ? <Accounts title={`Paying, use rising (${data.rising.workspaces})`} href="/founder/workspaces?filter=usage_rising&sort=paid" label="See all" rows={data.rising.top} money /> : null}
          {data.free.workspaces > 0 ? <Accounts title={`Free, in steady use (${data.free.workspaces})`} href="/founder/workspaces?filter=free_active&sort=active" label="See all" rows={data.free.top} money={false} /> : null}
        </div>
      ) : null}
      {any && data.leadingFeature ? <p className="text-sm text-zinc-300">Most of them lean on <span className="text-zinc-100">{data.leadingFeature.label}</span>: it is the most used feature for {data.leadingFeature.workspaces} of the {data.leadingFeature.of} workspaces here with feature use recorded.</p> : null}
      {any ? <p className="text-xs text-zinc-500">Events are deployments and product use, last 4 weeks against the 4 before. Rising means at least double and too large to be chance; steady free use means active this week with 20 or more events in 4 weeks. The uses tag names the feature each workspace used most in the last 30 days. A reason to talk, not a promise of more revenue. Each workspace page has a drafted note.</p> : null}
    </section>
  );
}
