import type { Metadata } from "next";
import Link from "next/link";
import { PageSectionNav } from "@/components/marketing/PageSectionNav";
import { GroundTruthSample } from "@/components/marketing/GroundTruthSample";
import { WHY_CLAIM, WHY_GROUPS, WHY_LEAD, WHY_STANDING_LABEL } from "@/lib/marketing/whyV19";

export const metadata: Metadata = {
  title: "Why V19 — change safety for regulated teams",
  description:
    "Your tools can show the changes they approved. V19 shows the changes nobody approved. The questions buyers ask, answered honestly, including what V19 does not do yet.",
  alternates: { canonical: "/why" },
};

export default function WhyPage() {
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Why V19</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2rem,4.5vw,3.5rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">{WHY_CLAIM}</h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">{WHY_LEAD}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/download" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Download V19</Link>
          <Link href="/change-safety" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">See change safety</Link>
        </div>
        <p className="mt-8 max-w-2xl text-sm leading-6 text-zinc-400">
          Below are the questions buyers ask next, in the order they ask them. Each answer says whether V19 does it today, partly, or not yet.
        </p>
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
          <div className="mt-4 divide-y divide-white/8 border-y border-white/8">
            {g.questions.map((item) => (
              <article key={item.id} id={item.id} className="grid scroll-mt-24 gap-3 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] md:gap-10">
                <div>
                  <h3 className="text-base font-medium leading-6 text-zinc-100">{item.q}</h3>
                  <p className="mt-2 text-xs text-zinc-500">{WHY_STANDING_LABEL[item.standing]}</p>
                </div>
                <div>
                  <p className="text-sm leading-6 text-zinc-400">{item.a}</p>
                  {item.proof && (
                    <p className="mt-3 text-sm">
                      <Link href={item.proof.href} className="text-zinc-200 underline underline-offset-4 hover:text-white">{item.proof.label}</Link>
                    </p>
                  )}
                </div>
              </article>
            ))}
          </div>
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
