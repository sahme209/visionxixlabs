import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DAY_STATE_LABEL, dayElapsedHours, type DayBar, type DayState } from "@/lib/status/statusHistory";
import { loadPublicWatchPage } from "@/lib/watch/watchStatusPage";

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

export default async function WatchStatusPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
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
                <span>{c.uptime90 === null ? "Not checked yet" : `${c.uptime90}% of hours checked and operational (90 days) · ${c.uptime30 ?? 0}% (30 days)`}</span>
                <span>Today</span>
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-10 text-xs leading-5 text-zinc-500">Measured from outside every few minutes. An hour with no check counts as not checked, never as operational. Updated {page.generatedAt.slice(0, 16).replace("T", " ")} UTC. Status page by V19 Watch.</p>
      </div>
    </main>
  );
}
