import Link from "next/link";
import type { ChannelQuality, PageRow } from "@/lib/founder/channelQuality";
import { channelAdvice } from "@/lib/founder/nextMoves";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const share = (p: number | null) => (p === null ? "—" : `${p}%`);

/** Which sign-up channels turn into customers. Read-only. */
export function ChannelQualityView({ data }: { data: ChannelQuality | null }) {
  return (
    <div className="max-w-5xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Where customers come from</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">Each sign-up channel, followed through to what those people did next: ran a deployment, and paid. The advice at the top says where to put your time; click a channel to see its accounts.</p>
      </div>
      {data === null ? (
        <p role="status" className="rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 text-sm text-amber-100">Sign-up sources could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : data.signups === 0 ? (
        <p className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5 text-sm text-zinc-400">No sign-up sources recorded in the last {data.days} days. A source is recorded only when the visitor allowed site measurement.</p>
      ) : <Body d={data} />}
    </div>
  );
}

function Body({ d }: { d: ChannelQuality }) {
  return (
    <>
      <Advice d={d} />
      <section aria-labelledby="channels-total-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="channels-total-heading" className="text-base font-medium text-zinc-50">Last {d.days} days</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div><dt className="text-xs text-zinc-500">Sign-ups with a source</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{d.signups}</dd></div>
          <div><dt className="text-xs text-zinc-500">Ran a deployment</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{d.deployed}</dd></div>
          <div><dt className="text-xs text-zinc-500">Paying</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{d.paying}</dd></div>
          <div><dt className="text-xs text-zinc-500">Paid, last 12 months</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{usd(d.paidCents)}</dd></div>
        </dl>
        <p className="mt-3 text-sm text-zinc-300">{d.best ? `${d.best.label} has brought the most paying customers so far (${d.best.paying}).` : "No channel has brought a paying customer yet."}</p>
      </section>
      <section aria-labelledby="channels-table-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="channels-table-heading" className="text-base font-medium text-zinc-50">By channel</h2>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
          <caption className="sr-only">Sign-up channels, most paying customers first</caption>
          <thead className="text-xs text-zinc-500"><tr>{["Channel", "Sign-ups", "Has a workspace", "Ran a deployment", "Paying", "Paid, 12 months"].map((h, i) => <th key={h} scope="col" className={`pb-1.5 pr-3 font-normal ${i > 0 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-white/[0.06]">{d.channels.map((c) => (
            <tr key={c.channel}>
              <th scope="row" className="py-1.5 pr-3 font-normal"><Link href={`/founder/funnel?channel=${c.channel}`} className="text-zinc-100 underline-offset-4 hover:underline">{c.label}</Link></th>
              <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-300">{c.signups}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-300">{c.workspaces}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-300">{c.deployed} <span className="text-zinc-500">({share(c.deployedPct)})</span></td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-100">{c.paying} <span className="text-zinc-500">({share(c.payingPct)})</span></td>
              <td className="py-1.5 text-right tabular-nums text-zinc-200">{usd(c.paidCents)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
      <div className="grid gap-5 md:grid-cols-2">
        <Top id="landings-heading" title="First page seen" empty="No landing pages recorded." rows={d.landings} />
        <Top id="campaigns-heading" title="Campaigns" empty="No campaign tags recorded yet. Add utm_campaign to links you share to see them here." rows={d.campaigns} />
      </div>
      <p className="text-xs text-zinc-500">Only sign-ups whose visitor allowed site measurement have a source, so totals here are lower than all sign-ups. Each person counts once, under the first source recorded for them. Paying and money count once per workspace, under the member from it who signed up first. Paying means an active paid plan or money paid in the last 12 months, net of refunds.</p>
    </>
  );
}

function Advice({ d }: { d: ChannelQuality }) {
  const moves = channelAdvice(d);
  return (
    <section aria-labelledby="channels-advice-heading" className="rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-white/[0.01] p-5">
      <h2 id="channels-advice-heading" className="text-base font-medium text-zinc-50">What to do</h2>
      {moves.length === 0 ? <p className="mt-2 text-sm text-zinc-400">Your channels convert about the same so far; keep posting where you get the most sign-ups.</p> : (
        <ul className="mt-2 space-y-2">{moves.map((m) => (
          <li key={m.id}>
            <p className="text-sm font-medium text-zinc-50">{m.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{m.detail}</p>
            {m.href && m.href !== "/founder/channels" && <Link href={m.href} className="mt-1.5 inline-block text-xs text-zinc-200 underline underline-offset-4 hover:text-white">{m.hrefLabel ?? "Open"}</Link>}
          </li>
        ))}</ul>
      )}
    </section>
  );
}

function Top({ id, title, empty, rows }: { id: string; title: string; empty: string; rows: PageRow[] }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id={id} className="text-base font-medium text-zinc-50">{title}</h2>
      {rows.length === 0 ? <p className="mt-2 text-sm text-zinc-500">{empty}</p> : (
        <ul className="mt-2 space-y-1 text-xs">{rows.map((r) => (
          <li key={r.key} className="flex justify-between gap-3"><span className="truncate text-zinc-200">{r.key}</span><span className="shrink-0 tabular-nums text-zinc-400">{r.signups} sign-up{r.signups === 1 ? "" : "s"} · {r.deployed} deployed · {r.paying} paying</span></li>
        ))}</ul>
      )}
    </section>
  );
}
