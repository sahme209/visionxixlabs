import Link from "next/link";
import { CHANGELOG } from "@/lib/marketing/changelog";
import { changelogDates, type DesktopReleaseItem, type PrChangelogItem } from "@/lib/marketing/changelogFeed";

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function ChangelogView({ prItems, releases }: { prItems: readonly PrChangelogItem[]; releases: readonly DesktopReleaseItem[] }) {
  const dates = changelogDates(CHANGELOG, prItems, releases);
  // Only the newest release explains itself in full; older ones are one line each, so the page is not a stack of identical cards.
  const latestDate = dates.find((d) => releases.some((r) => r.date === d));
  const latest = releases.find((r) => r.date === latestDate)?.version;
  return (
    <div className="text-white">
      <main className="mx-auto max-w-[880px] px-5 pb-24 pt-32 sm:px-8">
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">Changelog</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">What&apos;s new in V19</h1>
        <p className="mt-4 max-w-xl text-[15px] leading-7 text-zinc-400">
          Desktop releases and improvements to the website and cockpit, dated when they became available. Updated automatically as changes ship.
        </p>
        <p className="mt-3 text-sm text-zinc-400">
          Follow along with the <a href="/changelog/feed.xml" className="underline underline-offset-4 hover:text-white">Atom feed</a>, or check <Link href="/status" className="underline underline-offset-4 hover:text-white">service status</Link>.
        </p>
        <ol className="mt-14 space-y-14">
          {dates.map((d) => {
            const curated = CHANGELOG.filter((e) => e.date === d);
            const small = prItems.filter((i) => i.date === d);
            const rel = releases.filter((r) => r.date === d);
            return (
              <li key={d} id={d} className="grid gap-6 sm:grid-cols-[160px_1fr]">
                <time dateTime={d} className="text-sm text-zinc-400 sm:sticky sm:top-28 sm:self-start">{fmt(d)}</time>
                <div className="space-y-6">
                  {rel.map((r) => r.version === latest ? (
                    <article key={r.version} id={`desktop-${r.version}`} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-6">
                      <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-400">Latest desktop release</p>
                      <h2 className="mt-2 text-xl font-medium tracking-tight">V19 desktop {r.version}</h2>
                      <p className="mt-2 text-sm leading-6 text-zinc-300">Published for macOS, Windows and Linux. Installed apps show when this release is available.</p>
                      <div className="mt-4 flex flex-wrap gap-4 text-sm">
                        <Link href="/download" className="text-zinc-200 underline underline-offset-4">Download</Link>
                        <a href={r.href} className="text-zinc-400 underline underline-offset-4 hover:text-white">Release files and signatures</a>
                      </div>
                    </article>
                  ) : (
                    <article key={r.version} id={`desktop-${r.version}`} className="changelog-release-row flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-2xl border border-white/8 px-6 py-4">
                      <h2 className="text-base font-medium tracking-tight">V19 desktop {r.version}</h2>
                      <a href={r.href} aria-label={`Release files and signatures for V19 desktop ${r.version}`} className="text-sm text-zinc-400 underline underline-offset-4 hover:text-white">Release files and signatures</a>
                    </article>
                  ))}
                  {curated.map((e) => (
                    <article key={e.title} className="overflow-hidden rounded-2xl border border-white/8 bg-[#0f0f0f]">
                      {e.image ? <div className="aspect-[16/7] overflow-hidden border-b border-white/8 bg-black"><img src={e.image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-top" /></div> : null}
                      <div className="p-6">
                        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-400">{e.area}</p>
                        <h2 className="mt-2 text-xl font-medium tracking-tight">{e.title}</h2>
                        <p className="mt-2 text-sm leading-6 text-zinc-300">{e.summary}</p>
                        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-zinc-400">{e.items.map((i) => <li key={i}>{i}</li>)}</ul>
                        <Link href={e.href} className="mt-4 inline-block text-sm text-zinc-200 underline underline-offset-4">Learn more</Link>
                      </div>
                    </article>
                  ))}
                  {small.length > 0 && (
                    <section aria-label={`More changes on ${fmt(d)}`} className="rounded-2xl border border-white/8 p-6">
                      <h2 className="text-sm font-medium text-zinc-400">{curated.length || rel.length ? "Also shipped" : "Shipped"}</h2>
                      <ul className="mt-3 space-y-2 text-sm leading-6 text-zinc-300">
                        {small.map((i) => (
                          <li key={`${i.pr}-${i.text}`} className="flex gap-3">
                            {i.area ? <span className="mt-0.5 w-[92px] shrink-0 self-start rounded-md border border-white/12 px-1.5 text-center text-xs leading-5 text-zinc-400">{i.area}</span> : null}
                            <span>{i.text}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </main>
    </div>
  );
}
