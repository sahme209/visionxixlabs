import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RIVAL_COMPARISONS, rivalComparison } from "@/lib/marketing/rivalComparisons";

interface Params { params: Promise<{ rival: string }> }

export const dynamicParams = false;

export function generateStaticParams() {
  return RIVAL_COMPARISONS.map((c) => ({ rival: c.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const c = rivalComparison((await params).rival);
  if (!c) return { title: "Comparison not found" };
  return { title: `${c.title} — V19`, description: c.description, alternates: { canonical: `/compare/${c.slug}` } };
}

export default async function RivalComparisonPage({ params }: Params) {
  const c = rivalComparison((await params).rival);
  if (!c) notFound();
  const others = RIVAL_COMPARISONS.filter((o) => o.slug !== c.slug);
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Compare · V19 and {c.rival}</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2rem,4.5vw,3.5rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">{c.title}</h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">{c.lead}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={c.next.href} className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">{c.next.label}</Link>
          <Link href="/change-safety" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Why change safety matters</Link>
        </div>
      </section>

      <section aria-labelledby="fit" className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="fit" className="text-xl font-medium tracking-tight text-zinc-100">Which one fits</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-white/8 bg-[#111111] p-6">
            <h3 className="text-base text-zinc-100">Pick V19 if</h3>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-400">{c.pickV19.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
          <div className="rounded-2xl border border-white/8 p-6">
            <h3 className="text-base text-zinc-100">Stay with {c.rival} if</h3>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-400">{c.pickRival.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="side-by-side" className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="side-by-side" className="text-xl font-medium tracking-tight text-zinc-100">Side by side</h2>
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm leading-6">
            <caption className="sr-only">How V19 and {c.rival} handle each topic</caption>
            <thead><tr className="border-b border-white/10 text-xs text-zinc-500"><th scope="col" className="w-1/5 py-2 pr-4 font-normal">Topic</th><th scope="col" className="py-2 pr-4 font-normal">V19</th><th scope="col" className="py-2 font-normal">{c.rival}</th></tr></thead>
            <tbody>
              {c.rows.map((r) => (
                <tr key={r.topic} className="border-b border-white/5 align-top">
                  <th scope="row" className="py-3 pr-4 font-medium text-zinc-200">{r.topic}</th>
                  <td className="py-3 pr-4 text-zinc-300">{r.v19}</td>
                  <td className="py-3 text-zinc-400">{r.rival || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 max-w-3xl text-xs leading-5 text-zinc-500">{c.audit.summary} Statements about {c.rival} come from its public documentation; check its current pages for pricing and features. Something wrong here? Tell us through <Link href="/contact" className="underline">the contact form</Link> and we will correct it.</p>
      </section>

      <section aria-labelledby="other-comparisons" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="other-comparisons" className="text-xl font-medium tracking-tight text-zinc-100">Other comparisons</h2>
        <ul className="mt-4 flex flex-wrap gap-3 text-sm">
          {others.map((o) => <li key={o.slug}><Link href={`/compare/${o.slug}`} className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 text-zinc-200 hover:bg-white/5">V19 and {o.rival}</Link></li>)}
          <li><Link href="/compare" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 text-zinc-200 hover:bg-white/5">Evaluation checklist</Link></li>
        </ul>
      </section>
    </main>
  );
}
