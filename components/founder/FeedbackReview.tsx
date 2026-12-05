import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import { SENTIMENT_TEXT, normalizeSentiment, type FeedbackReview, type SentimentFilter } from "@/lib/founder/feedbackReview";

const TONE: Record<string, string> = { frustrated: "bg-rose-400/15 text-rose-200", neutral: "bg-white/8 text-zinc-300", happy: "bg-emerald-400/15 text-emerald-200" };
const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const WEEK = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const href = (f: SentimentFilter) => (f === "all" ? "/founder/feedback" : `/founder/feedback?sentiment=${f}`);

/** Everything customers said through the in-app feedback button, the last 12 weeks. Read-only. */
export function FeedbackReviewView({ data, capped }: { data: FeedbackReview | null; capped?: boolean }) {
  return (
    <div className="space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Customer feedback</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">Every message sent with the in-app feedback button over the last 12 weeks: how the mood moves, which pages frustrate people most and the words that keep coming back. Read-only; replying happens by email.</p>
      </div>
      {data === null ? (
        <p role="status" className="rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 text-sm text-amber-100">Feedback could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : <Body f={data} capped={capped ?? false} />}
    </div>
  );
}

function Body({ f, capped }: { f: FeedbackReview; capped: boolean }) {
  const max = Math.max(1, ...f.weekly.map((w) => w.happy + w.neutral + w.frustrated));
  return (
    <>
      {capped && <p role="note" className="rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-2 text-sm text-amber-100">Only the latest 5,000 messages were read, so older weeks may look quieter than they were.</p>}
      <section aria-labelledby="fb-mood-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="fb-mood-heading" className="text-base font-medium text-zinc-50">Mood, week by week</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Messages" value={String(f.total)} />
          <Stat label="Frustrated" value={String(f.counts.frustrated)} note={f.frustratedShare === null ? "No feedback yet" : `${Math.round(f.frustratedShare * 100)}% of all`} warn={f.frustratedShare !== null && f.frustratedShare >= 0.4} />
          <Stat label="Neutral" value={String(f.counts.neutral)} />
          <Stat label="Happy" value={String(f.counts.happy)} />
        </dl>
        <div aria-hidden="true" className="mt-5 flex h-24 items-end gap-1.5">
          {f.weekly.map((w) => {
            const n = w.happy + w.neutral + w.frustrated;
            return (
              <div key={w.week} className="flex h-full flex-1 flex-col justify-end" title={`Week of ${w.week}: ${w.happy} happy, ${w.neutral} neutral, ${w.frustrated} frustrated`}>
                <div className="flex w-full flex-col overflow-hidden rounded-t" style={{ height: `${n ? Math.max(4, Math.round((n / max) * 100)) : 0}%` }}>
                  <div className="bg-rose-300/70" style={{ flexGrow: w.frustrated }} /><div className="bg-zinc-400/50" style={{ flexGrow: w.neutral }} /><div className="bg-emerald-300/70" style={{ flexGrow: w.happy }} />
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">Weeks start Monday (UTC), from {WEEK.format(new Date(f.weekly[0].week))}. Red is frustrated, grey neutral, green happy.</p>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="fb-pages-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="fb-pages-heading" className="text-base font-medium text-zinc-50">Pages people were frustrated on</h2>
          {f.pages.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No feedback in the last 12 weeks.</p> : (
            <ul className="mt-3 divide-y divide-white/[0.06] text-sm">
              {f.pages.map((p) => (
                <li key={p.page} className="flex items-center gap-3 py-1.5">
                  <code className="truncate text-xs text-zinc-200">{p.page}</code>
                  <span className={`ml-auto tabular-nums ${p.frustrated ? "text-rose-200" : "text-zinc-500"}`}>{p.frustrated} frustrated</span>
                  <span className="w-16 text-right tabular-nums text-zinc-500">{p.total} total</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="fb-themes-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="fb-themes-heading" className="text-base font-medium text-zinc-50">Words that keep coming back</h2>
          <p className="mt-1 text-xs text-zinc-500">In frustrated messages, counted once per message; shown when two or more mention them.</p>
          {f.themes.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No word repeats across frustrated messages yet.</p> : (
            <ul className="mt-3 flex flex-wrap gap-1.5 text-sm">
              {f.themes.map((t) => <li key={t.word} className="rounded-full border border-white/10 px-2.5 py-0.5 text-zinc-200">{t.word} <span className="tabular-nums text-zinc-500">{t.count}</span></li>)}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="fb-items-heading" className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <h2 id="fb-items-heading" className="text-base font-medium text-zinc-50">Messages</h2>
          <nav aria-label="Filter" className="ml-auto flex flex-wrap gap-1.5 text-xs">{(Object.keys(SENTIMENT_TEXT) as SentimentFilter[]).map((s) => (
            <Link key={s} href={href(s)} aria-current={s === f.filter ? "true" : undefined} className={`rounded-full border px-2.5 py-1 ${s === f.filter ? "border-white/30 bg-white/10 text-zinc-50" : "border-white/10 text-zinc-400 hover:text-white"}`}>{SENTIMENT_TEXT[s]} <span className="tabular-nums text-zinc-500">{s === "all" ? f.total : f.counts[s]}</span></Link>
          ))}</nav>
        </div>
        {f.items.length === 0 ? <p className="text-sm text-zinc-400">No message matches this filter.</p> : (
          <ul className="space-y-2">
            {f.items.map((i) => {
              const s = normalizeSentiment(i.sentiment);
              return (
                <li key={i.id} className="rounded-xl border border-white/8 bg-[#0f0f0f] p-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className={`rounded px-1.5 py-0.5 ${TONE[s]}`}>{SENTIMENT_TEXT[s]}</span>
                    {i.org ? <Link href={`/founder/workspaces/${encodeURIComponent(i.org)}`} className="text-zinc-200 hover:underline">{workspaceLabel(i.org)}</Link> : <span className="text-zinc-500">No workspace</span>}
                    {i.email && <a href={`mailto:${i.email}`} className="text-zinc-400 hover:text-white">{i.email}</a>}
                    {i.page && <code className="text-zinc-500">{i.page}</code>}
                    <time dateTime={i.at} className="ml-auto text-zinc-500">{DATE.format(new Date(i.at))} UTC</time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-zinc-200">{i.message}</p>
                </li>
              );
            })}
          </ul>
        )}
        {f.shown < (f.filter === "all" ? f.total : f.counts[f.filter]) && <p className="text-xs text-zinc-500">Showing the latest {f.shown}.</p>}
      </section>
    </>
  );
}

function Stat({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return <div><dt className="text-xs text-zinc-500">{label}</dt><dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${warn ? "text-rose-200" : ""}`}>{value}</dd>{note && <dd className="text-[11px] text-zinc-500">{note}</dd>}</div>;
}
