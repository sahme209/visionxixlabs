import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReadinessCheck } from "./ReadinessCheck";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import { SAMPLE_ORGANIZATION, describeException, samplePack } from "@/lib/marketing/samplePack";
import {
  READINESS_QUESTIONS,
  REGULATION_PAGES,
  REGULATION_PAGES_LAST_REVIEWED,
  regulationControlRows,
  regulationPage,
} from "@/lib/marketing/regulationPages";

interface Params { params: Promise<{ regulation: string }> }

export const dynamicParams = false;

export function generateStaticParams() {
  return REGULATION_PAGES.map((p) => ({ regulation: p.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const p = regulationPage((await params).regulation);
  if (!p) return { title: "Regulation not found" };
  return { title: `${p.title} — V19`, description: p.description, alternates: { canonical: `/change-safety/${p.slug}` } };
}

const signInTo = (path: string) => `/auth/signin?callbackUrl=${encodeURIComponent(path)}`;

export default async function RegulationPage({ params }: Params) {
  const p = regulationPage((await params).regulation);
  if (!p) notFound();
  const rows = regulationControlRows(p);
  const others = REGULATION_PAGES.filter((o) => o.slug !== p.slug);
  const sample = samplePack(p.framework);
  const readiness = rows.map((r) => ({ key: r.key, name: r.name, reference: r.reference, question: READINESS_QUESTIONS[r.key], v19: r.v19 }));
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">
          <Link href="/change-safety" className="hover:text-zinc-200">Change safety</Link> · {p.eyebrow}
        </p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2rem,4.5vw,3.5rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">{p.title}</h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">{p.lead}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={signInTo("/control")} className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Start free</Link>
          <a href="#controls" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">See the control mapping</a>
          <a href="#readiness" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Check your readiness</a>
          <Link href={`/change-safety/${p.slug}/brief`} className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">One-page brief for your auditor</Link>
        </div>
      </section>

      <section aria-labelledby="reg-asks" className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="reg-asks" className="text-xl font-medium tracking-tight text-zinc-100">What {p.short} asks of change management</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400"><strong className="font-medium text-zinc-200">Applies to:</strong> {p.appliesTo}</p>
        <PhoneCollapse total={p.asks.length} noun="requirements" limit={3}>
        <ul className="phone-collapse-items mt-6 divide-y divide-white/8 border-y border-white/8">
          {p.asks.map((a) => (
            <li key={a.cite} className="grid gap-2 py-4 sm:grid-cols-[180px_1fr] sm:gap-6">
              <span className="text-sm font-medium text-zinc-200">{a.cite}</span>
              <span className="text-sm leading-6 text-zinc-400">{a.text}</span>
            </li>
          ))}
        </ul>
        </PhoneCollapse>
        <p className="mt-3 text-xs leading-5 text-zinc-500">Paraphrased. Read the official text linked under Sources.</p>
      </section>

      <section id="controls" aria-labelledby="reg-controls" className="scroll-mt-24 border-y border-white/8 bg-[var(--public-surface)]">
        <div className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
          <h2 id="reg-controls" className="text-xl font-medium tracking-tight text-zinc-100">How V19 produces the evidence</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
            These are the seven controls in V19&apos;s regulator evidence pack, with the {p.short} reference each is mapped to.
          </p>
          <p className="mt-4 text-[13px] text-zinc-500 md:hidden">Swipe through all {rows.length} controls.</p>
          <div className="mt-6 overflow-x-auto">
            <table className="phone-stack w-full min-w-[720px] border-collapse text-left text-sm leading-6">
              <caption className="sr-only">V19 change controls mapped to {p.short}</caption>
              <thead>
                <tr className="border-b border-white/10 text-xs text-zinc-500">
                  <th scope="col" className="w-1/5 py-2 pr-4 font-normal">Control</th>
                  <th scope="col" className="w-[14%] py-2 pr-4 font-normal">{p.short} reference</th>
                  <th scope="col" className="py-2 pr-4 font-normal">What V19 does</th>
                  <th scope="col" className="w-1/4 py-2 font-normal">Evidence in the pack</th>
                </tr>
              </thead>
              <tbody tabIndex={0} aria-label={`${p.short} controls, one card each`} className="phone-swipe">
                {rows.map((r) => (
                  <tr key={r.key} className="border-b border-white/5 align-top max-md:rounded-2xl max-md:border max-md:border-white/10 max-md:bg-[#111111] max-md:!px-4 max-md:!py-4">
                    <th scope="row" className="py-3 pr-4 font-medium text-zinc-200">{r.name}</th>
                    <td data-label={`${p.short} reference`} className="whitespace-nowrap py-3 pr-4 font-mono text-xs text-zinc-300">{r.reference}</td>
                    <td data-label="What V19 does" className="py-3 pr-4 text-zinc-300">{r.v19}</td>
                    <td data-label="Evidence in the pack" className="py-3 text-zinc-400">{r.evidence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 max-w-3xl text-xs leading-5 text-zinc-500">{p.referenceNote}</p>
        </div>
      </section>

      <section id="readiness" aria-labelledby="reg-readiness" className="mx-auto max-w-[1080px] scroll-mt-24 px-5 py-16 sm:px-8">
        <h2 id="reg-readiness" className="text-xl font-medium tracking-tight text-zinc-100">Two-minute readiness check</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">Seven questions an auditor will ask about your change process under {p.short}. Answer for how your team works today.</p>
        <div className="mt-6 max-w-3xl"><ReadinessCheck short={p.short} controls={readiness} /></div>
      </section>

      <section id="sample-pack" aria-labelledby="reg-sample" className="scroll-mt-24 border-y border-white/8 bg-[var(--public-surface)]">
        <div className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
          <p className="text-xs font-mono uppercase tracking-wider text-zinc-400">Sample data</p>
          <h2 id="reg-sample" className="mt-2 text-xl font-medium tracking-tight text-zinc-100">What the {p.short} pack looks like</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
            Built by V19&apos;s own pack builder from one fictional month at {SAMPLE_ORGANIZATION}: {sample.population.productionDeployments} production deployments, {sample.population.productionGovernedChanges} governed changes, an AI agent action and {sample.population.unexplainedChanges} changes seen only in cloud audit logs. Exceptions are named, never hidden.
          </p>
          <PhoneCollapse total={sample.controls.length} noun="controls" limit={3}>
          <ul className="phone-collapse-items mt-6 space-y-4" aria-label={`Sample ${p.short} control coverage`}>
            {sample.controls.map((c) => {
              const name = rows.find((r) => r.key === c.key)?.name ?? c.key;
              return (
                <li key={c.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:gap-6">
                  <div>
                    <span className="flex items-baseline gap-2 text-sm"><span className="min-w-0 text-zinc-200">{name}{c.reference && <span className="ml-2 whitespace-nowrap font-mono text-xs text-zinc-500">{c.reference}</span>}</span><span className="ml-auto shrink-0 whitespace-nowrap tabular-nums text-zinc-300">{c.population ? `${c.covered} of ${c.population}` : "No changes in scope"}</span></span>
                    <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-white/8"><span className="block h-full rounded-full bg-zinc-300" style={{ width: `${c.percent ?? 0}%` }} /></span>
                  </div>
                  <p className="text-sm leading-6 text-zinc-400">{c.exceptions.length === 0 ? "No exceptions." : `Exceptions: ${c.exceptions.map(describeException).join("; ")}.`}</p>
                </li>
              );
            })}
          </ul>
          </PhoneCollapse>
          <p className="mt-6 break-all font-mono text-xs text-zinc-500">SHA-256 {sample.digest}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href={`/change-safety/${p.slug}/sample-pack.csv`} className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Download the sample CSV</a>
          </div>
          <p className="mt-4 max-w-3xl text-xs leading-5 text-zinc-500">Sample data only; no real organization or audit. Your own pack is built the same way from the changes V19 records for your workspace.</p>
        </div>
      </section>

      <section aria-labelledby="reg-pack" className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
        <h2 id="reg-pack" className="text-xl font-medium tracking-tight text-zinc-100">Getting the pack for your auditor</h2>
        <p className="mt-2 text-[13px] text-zinc-500 md:hidden">Swipe for all three steps.</p>
        <ol tabIndex={0} aria-label="Three steps to get the pack" className="phone-swipe mt-4 grid gap-4 text-sm leading-6 text-zinc-400 md:mt-6 md:grid-cols-3">
          <li className="rounded-2xl border border-white/8 p-5"><span className="block text-zinc-200">1. Govern your changes</span>Deploy through V19 and send non-code changes to its API. Optionally send your cloud audit logs so changes made around V19 are caught.</li>
          <li className="rounded-2xl border border-white/8 p-5"><span className="block text-zinc-200">2. Download the pack</span>In the web cockpit open Audit &amp; security → Evidence for auditors, choose {p.short}, a date range of up to 366 days, and JSON or CSV. GRC tools can pull it with an <code className="text-zinc-300">audit:read</code> API key.</li>
          <li className="rounded-2xl border border-white/8 p-5"><span className="block text-zinc-200">3. Hand it over</span>Each control shows its coverage and the exact changes that are exceptions. The file carries a SHA-256 digest so the auditor can confirm it was not edited.</li>
        </ol>
        {p.alsoHelps.length > 0 && (
          <>
            <h3 className="mt-10 text-base text-zinc-100">Other reports that help</h3>
            <ul className="mt-3 grid gap-3 text-sm leading-6 text-zinc-400 md:grid-cols-3">
              {p.alsoHelps.map((h) => (
                <li key={h.label}><Link href={h.href} className="text-zinc-200 underline underline-offset-4 hover:text-white">{h.label}</Link>. {h.text}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="reg-limits" className="mx-auto max-w-[1080px] px-5 pb-16 sm:px-8">
        <h2 id="reg-limits" className="text-xl font-medium tracking-tight text-zinc-100">Where V19 stops</h2>
        <ul className="mt-4 max-w-3xl list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-400">
          {p.limits.map((l) => <li key={l}>{l}</li>)}
          <li>V19 does not make you compliant, and this page is not legal advice. The mapping is V19&apos;s reading of {p.short}; confirm it with your auditor or counsel.</li>
        </ul>
      </section>

      <section aria-labelledby="reg-sources" className="mx-auto max-w-[1080px] px-5 pb-10 sm:px-8">
        <h2 id="reg-sources" className="text-sm font-medium text-zinc-300">Sources</h2>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-500">
          {p.sources.map((s) => <li key={s.href}><a href={s.href} className="underline underline-offset-4 hover:text-zinc-300">{s.label}</a></li>)}
        </ul>
        <p className="mt-3 text-xs text-zinc-500">Last reviewed {REGULATION_PAGES_LAST_REVIEWED}.</p>
      </section>

      <section aria-labelledby="reg-others" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="reg-others" className="text-xl font-medium tracking-tight text-zinc-100">Other regulations</h2>
        <ul className="mt-4 flex flex-wrap gap-3 text-sm">
          {others.map((o) => <li key={o.slug}><Link href={`/change-safety/${o.slug}`} className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 text-zinc-200 hover:bg-white/5">{o.short}</Link></li>)}
          <li><Link href="/trust" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 text-zinc-200 hover:bg-white/5">V19&apos;s own security</Link></li>
        </ul>
      </section>
    </main>
  );
}
