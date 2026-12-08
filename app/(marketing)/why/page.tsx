import type { Metadata } from "next";
import Link from "next/link";
import { PageSectionNav } from "@/components/marketing/PageSectionNav";
import { GroundTruthSample } from "@/components/marketing/GroundTruthSample";
import {
  WHY_CLAIM,
  WHY_GROUPS,
  WHY_LEAD,
  WHY_STANDING_LABEL,
  whyGaps,
  whyLadder,
  whyStandingCounts,
  type WhyStanding,
} from "@/lib/marketing/whyV19";

/** Filled, half or empty circle: how fully V19 answers a question today. Neutral greys only. */
function StandingMark({ standing }: { standing: WhyStanding }) {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 shrink-0">
      <circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      {standing === "holds" && <circle cx="6" cy="6" r="5" fill="currentColor" />}
      {standing === "partly" && <path d="M6 1a5 5 0 0 1 0 10z" fill="currentColor" />}
    </svg>
  );
}

export const metadata: Metadata = {
  title: "Why V19 — change safety for regulated teams",
  description:
    "Your tools can show the changes they approved. V19 shows the changes nobody approved. The questions buyers ask, answered honestly, including what V19 does not do yet.",
  alternates: { canonical: "/why" },
};

export default function WhyPage() {
  const ladder = whyLadder();
  const gaps = whyGaps();
  const counts = whyStandingCounts();
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Why V19</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2rem,4.5vw,3.5rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">{WHY_CLAIM}</h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">{WHY_LEAD}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/download" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Download V19</Link>
          <Link href="/check" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Check your own cloud, free</Link>
        </div>
        <p className="mt-8 max-w-2xl text-sm leading-6 text-zinc-400">
          Below are the {ladder.length} questions buyers ask next, in the order they ask them. Each answer says whether V19 does it today, partly, or not yet.
        </p>

        <div className="mt-8 grid gap-6 rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 md:grid-cols-[auto_minmax(0,1fr)] md:gap-10">
          <ul aria-label="How fully V19 answers today" className="flex flex-wrap gap-x-6 gap-y-2 md:flex-col md:gap-3">
            {(["holds", "partly", "not_yet"] as const).map((s) => (
              <li key={s} className="flex items-center gap-2 text-sm text-zinc-300">
                <span className="text-zinc-200"><StandingMark standing={s} /></span>
                <span className="tabular-nums font-medium text-zinc-100">{counts[s]}</span>
                <span className="text-zinc-400">{WHY_STANDING_LABEL[s].toLowerCase()}</span>
              </li>
            ))}
          </ul>
          <div>
            <h2 className="text-sm font-medium text-zinc-100">Where V19 is thin today</h2>
            <ul className="mt-3 space-y-2">
              {gaps.map((g) => (
                <li key={g.id}>
                  <a href={`#${g.id}`} className="group flex items-start gap-2 text-sm leading-6 text-zinc-300 hover:text-white">
                    <span className="mt-1.5 text-zinc-300"><StandingMark standing={g.standing} /></span>
                    <span><span className="underline decoration-white/20 underline-offset-4 group-hover:decoration-white">{g.q}</span> <span className="text-zinc-500">· {WHY_STANDING_LABEL[g.standing]}</span></span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <PageSectionNav items={[{ href: "#why-ground-truth", label: "The picture" }, ...WHY_GROUPS.map((g) => ({ href: `#why-${g.id}` as const, label: g.title }))]} />

      <section aria-labelledby="why-ground-truth" className="mx-auto max-w-[1080px] px-5 pb-14 pt-10 sm:px-8">
        <h2 id="why-ground-truth" className="text-xl font-medium tracking-tight text-zinc-100">What happened, against what was approved</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          The lines on top are what the cloud&apos;s own audit logs saw. The track below is what went through V19. A change tied through the gate was approved; a change on a loose stub is one nobody approved. Select a point to see who changed what.
        </p>
        <div className="mt-6"><GroundTruthSample /></div>
        <p className="mt-3 text-xs leading-5 text-zinc-400">Sample data. In your workspace this picture is drawn from your own audit sources.</p>
      </section>

      {WHY_GROUPS.map((g) => (
        <section key={g.id} aria-labelledby={`why-${g.id}`} className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
          <h2 id={`why-${g.id}`} className="text-xl font-medium tracking-tight text-zinc-100">{g.title}</h2>
          <ol className="mt-6">
            {ladder.filter((s) => s.groupId === g.id).map((item) => (
              <li key={item.id} id={item.id} className="relative grid scroll-mt-24 grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-10 last:pb-0">
                {item.next && ladder[item.step]?.groupId === g.id && (
                  <span aria-hidden className="absolute bottom-0 left-4 top-9 w-px bg-white/10" />
                )}
                <span className="relative flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-zinc-950 text-xs tabular-nums text-zinc-300">{item.step}</span>
                <article className="grid gap-3 pt-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] md:gap-10">
                  <div>
                    <h3 className="text-base font-medium leading-6 text-zinc-100">{item.q}</h3>
                    <p className="mt-2 flex items-center gap-2 text-xs text-zinc-400"><StandingMark standing={item.standing} />{WHY_STANDING_LABEL[item.standing]}</p>
                  </div>
                  <div>
                    <p className="text-sm leading-6 text-zinc-400">{item.a}</p>
                    <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                      {item.proof && (
                        <Link href={item.proof.href} className="text-zinc-200 underline underline-offset-4 hover:text-white">{item.proof.label}</Link>
                      )}
                      {item.next && (
                        <a href={`#${item.next.id}`} className="text-zinc-400 hover:text-zinc-100">Next: {item.next.q} <span aria-hidden>↓</span></a>
                      )}
                    </div>
                  </div>
                </article>
              </li>
            ))}
          </ol>
        </section>
      ))}

      <section className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <p className="max-w-2xl text-xs leading-5 text-zinc-500">
          Statements about other products come from their public documentation. Something here wrong or out of date? Tell us through <Link href="/contact" className="underline">the contact form</Link> and we will correct it.
        </p>
      </section>
    </main>
  );
}
