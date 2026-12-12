import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DAY_STATE_LABEL, dayElapsedHours, type DayBar, type DayState } from "@/lib/status/statusHistory";
import { loadPublicWatchPage } from "@/lib/watch/watchStatusPage";
import { IMPACT_LABEL, STATE_LABEL, type PublicIncident } from "@/lib/watch/watchPageIncidents";
import { SubscribeForm } from "./SubscribeForm";

export const dynamic = "force-dynamic";

/**
 * A customer's public status page made from V19 Watch services. Same engine and honesty rules as V19's own /status:
 * a day without check runs shows as "not checked", and uptime is measured, never promised.
 */
type Status = "operational" | "degraded" | "down" | "unknown";
const LABEL: Record<Status, string> = { operational: "Operational", degraded: "Degraded", down: "Down", unknown: "Not checked yet" };
const HEADLINE: Record<Status, string> = { operational: "All systems operational", degraded: "Some systems are degraded", down: "Some systems are down", unknown: "Not enough checks yet" };
const DOT: Record<Status, string> = { operational: "bg-emerald-400", degraded: "bg-zinc-300", down: "bg-rose-400", unknown: "bg-zinc-500" };
const DAY_TONE: Record<DayState, string> = { operational: "bg-emerald-400/70", partial: "bg-emerald-400/35", degraded: "bg-zinc-300/70", down: "bg-rose-400/80", no_data: "bg-white/10" };

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = await loadPublicWatchPage((await params).slug).catch(() => null);
  return page ? { title: `${page.title} status`, robots: { index: false } } : { title: "Status page not found", robots: { index: false } };
}

function Bars({ bars, label, now }: { bars: readonly DayBar[]; label: string; now: Date }) {
  return (
    <div className="flex h-8 items-stretch gap-[2px]" role="img" aria-label={label}>
      {bars.map((b) => <span key={b.date} title={`${b.date}: ${DAY_STATE_LABEL[b.state]} · ${b.checkedHours}/${dayElapsedHours(b.date, now)} hours checked`} className={`flex-1 rounded-sm ${DAY_TONE[b.state]}`} />)}
    </div>
  );
}

const when = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
const SUBSCRIPTION_NOTE: Record<string, string> = { confirmed: "You're subscribed. You'll get an email when an incident is posted or updated.", unsubscribed: "You're unsubscribed. No more incident emails from this page." };

function Incident({ i }: { i: PublicIncident }) {
  return (
    <li id={`incident-${i.id}`} className={`rounded-2xl border p-5 ${i.resolvedAt ? "border-white/8 bg-white/[0.02]" : i.impact === "major" ? "border-rose-400/40 bg-rose-400/[0.05]" : "border-white/20 bg-white/[0.04]"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-medium">{i.title}</h3>
        <span className="text-xs text-zinc-400">{i.resolvedAt ? `Resolved ${when(i.resolvedAt)}` : `${IMPACT_LABEL[i.impact]} impact · ${STATE_LABEL[i.state]}`}</span>
      </div>
      {i.services.length > 0 && <p className="mt-1 text-xs text-zinc-500">Affects {i.services.join(", ")}</p>}
      <ol className="mt-3 space-y-2 text-sm">
        {[...i.updates].reverse().map((u) => (
          <li key={u.at}><span className="font-medium text-zinc-200">{STATE_LABEL[u.state]}</span> <span className="text-xs text-zinc-500">{when(u.at)}</span><p className="mt-0.5 whitespace-pre-line text-zinc-300">{u.body}</p></li>
        ))}
      </ol>
    </li>
  );
}

export default async function WatchStatusPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ subscription?: string }> }) {
  const { slug } = await params;
  const note = SUBSCRIPTION_NOTE[(await searchParams).subscription ?? ""];
  const page = await loadPublicWatchPage(slug).catch(() => null);
  if (!page) notFound();
  const now = new Date(page.generatedAt);
  return (
    <main className="min-h-screen bg-black px-5 py-16 text-zinc-100">
      <div className="mx-auto max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-[-0.03em]">{page.title}</h1>
        <p className="mt-6 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 text-lg">
          <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${DOT[page.overall]}`} />{HEADLINE[page.overall]}
        </p>
        {note && <p role="status" className="mt-4 text-sm text-zinc-300">{note}</p>}
        {page.incidents === null && <p className="mt-4 text-sm text-zinc-400">Posted incidents couldn&apos;t be read right now. The measurements below are current.</p>}
        {page.incidents && page.incidents.open.length > 0 && <ul className="mt-6 space-y-4" aria-label="Open incidents">{page.incidents.open.map((i) => <Incident key={i.id} i={i} />)}</ul>}
        <ul className="mt-8 space-y-6">
          {page.components.map((c) => (
            <li key={c.name} className="rounded-2xl border border-white/8 bg-white/[0.02] p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[15px] font-medium">{c.name}</h2>
                <span className="flex items-center gap-2 text-sm text-zinc-300"><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[c.status]}`} />{LABEL[c.status]}</span>
              </div>
              <div className="mt-4"><Bars bars={c.bars} label={`${c.name}: last 90 days`} now={now} /></div>
              <p className="mt-2 flex justify-between text-xs text-zinc-500">
                <span>90 days ago</span>
                <span>{c.uptimeText ?? "Not checked yet"}</span>
                <span>Today</span>
              </p>
            </li>
          ))}
        </ul>
        {page.incidents && page.incidents.past.length > 0 && (
          <section className="mt-10">
            <h2 className="text-lg font-medium">Past incidents</h2>
            <ul className="mt-3 space-y-4">{page.incidents.past.map((i) => <Incident key={i.id} i={i} />)}</ul>
          </section>
        )}
        <section className="mt-10">
          <h2 className="text-sm font-medium text-zinc-300">Get incident updates</h2>
          <div className="mt-2"><SubscribeForm slug={slug} /></div>
          <p className="mt-2 text-xs text-zinc-500">Or follow the <a href={`/watch/${slug}/feed.xml`} className="underline">Atom feed</a>.</p>
        </section>
        <p className="mt-10 text-xs leading-5 text-zinc-500">Measured from outside every few minutes. An hour with no check counts as not checked, never as operational. Updated {page.generatedAt.slice(0, 16).replace("T", " ")} UTC. Status page by V19 Watch.</p>
      </div>
    </main>
  );
}
