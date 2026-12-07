import type { Metadata } from "next";
import Link from "next/link";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import { CROSSWALK_FRAMEWORKS, CROSSWALK_LAST_REVIEWED, crosswalkRows } from "@/lib/marketing/regulationCrosswalk";

export const metadata: Metadata = {
  title: "Change-management framework crosswalk — V19",
  alternates: { canonical: "/change-safety/crosswalk" },
  description:
    "One table mapping the seven change controls V19 enforces and records to DORA Article 17, SOX ITGC, SOC 2 CC8.1, PCI DSS 6.5, ISO 27001 A.8.32, the HIPAA Security Rule, HITRUST and NIST 800-53 CM-3. Our mapping, for your auditor to confirm.",
};

export default function CrosswalkPage() {
  const rows = crosswalkRows();
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">
          <Link href="/change-safety" className="hover:text-zinc-200">Change safety</Link> · Framework crosswalk
        </p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2rem,4.5vw,3.5rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">One set of change controls, eight frameworks.</h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">
          Most regulated companies answer to more than one framework. V19 measures the same seven change controls once
          and maps them to each framework&apos;s own reference, so one evidence pack serves your SOX auditor, your SOC 2
          auditor and your DORA supervisor.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a href="/change-safety/crosswalk.csv" download className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Download the crosswalk (CSV)</a>
          <Link href="/trust#controls" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">V19&apos;s own security controls</Link>
        </div>
      </section>

      <section aria-labelledby="cw-matrix" className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="cw-matrix" className="text-xl font-medium tracking-tight text-zinc-100">Control matrix</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">Each cell is the reference V19 reports that control under in the regulator pack for that framework.</p>
        <div tabIndex={0} role="region" aria-label="Framework crosswalk (scrollable)" className="mt-6 overflow-x-auto rounded-2xl border border-white/8">
          <table className="w-full min-w-[880px] text-left text-[13px]">
            <caption className="sr-only">Change controls mapped to framework references</caption>
            <thead className="text-zinc-400">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Control</th>
                {CROSSWALK_FRAMEWORKS.map((f) => (
                  <th key={f.id} scope="col" className="px-3 py-3 font-medium whitespace-nowrap">
                    {f.href ? <Link href={f.href} className="underline-offset-4 hover:text-zinc-100 hover:underline" title={f.name}>{f.short}</Link> : <span title={f.name}>{f.short}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-white/6 align-top">
                  <th scope="row" className="px-4 py-3 font-normal text-zinc-100">{r.control}</th>
                  {CROSSWALK_FRAMEWORKS.map((f) => <td key={f.id} className="px-3 py-3 font-mono text-[12px] text-zinc-300 whitespace-nowrap">{r.refs[f.id] || "—"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-4 grid gap-1 text-xs leading-5 text-zinc-500 sm:grid-cols-2">
          {CROSSWALK_FRAMEWORKS.map((f) => <li key={f.id}><span className="text-zinc-300">{f.short}:</span> {f.name}</li>)}
        </ul>
      </section>

      <section aria-labelledby="cw-detail" className="border-y border-white/8 bg-[var(--public-surface)]">
        <div className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
          <h2 id="cw-detail" className="text-xl font-medium tracking-tight text-zinc-100">What each control means in V19</h2>
          <PhoneCollapse total={rows.length} noun="controls" limit={3}>
          <ol className="phone-collapse-items mt-6 grid gap-4 md:grid-cols-2">
            {rows.map((r) => (
              <li key={r.key} id={`control-${r.key}`} className="rounded-2xl border border-white/8 bg-[#111111] p-6">
                <h3 className="text-base text-zinc-100">{r.control}</h3>
                <p className="mt-1 text-xs text-zinc-500">{r.requirement}</p>
                <p className="mt-3 text-sm leading-6 text-zinc-400">{r.howV19}</p>
                <p className="mt-3 text-xs leading-5 text-zinc-400"><span className="text-zinc-300">Evidence in the pack:</span> {r.evidence}</p>
              </li>
            ))}
          </ol>
          </PhoneCollapse>
        </div>
      </section>

      <section aria-labelledby="cw-limits" className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
        <h2 id="cw-limits" className="text-xl font-medium tracking-tight text-zinc-100">How to read this</h2>
        <ul className="mt-4 max-w-3xl list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-400">
          <li>The mapping is V19&apos;s reading of each framework. Your auditor or assessor decides whether a control is designed and operating effectively.</li>
          <li>Coverage is measured from the changes V19 governs and the audit events it receives. A change made elsewhere is only seen if those logs reach V19.</li>
          <li>V19 does not make you compliant with any framework, and Vision XIX Labs holds none of these certifications itself. Our own self-assessed controls are on the <Link href="/trust#controls" className="underline underline-offset-4 hover:text-zinc-200">Trust Center</Link>.</li>
          <li>SOX does not number change controls; PC-1 to PC-7 are V19&apos;s labels. Map them to your own control matrix.</li>
        </ul>
        <p className="mt-6 max-w-3xl text-sm leading-6 text-zinc-400">
          One-page brief for your auditor, per framework:{" "}
          {CROSSWALK_FRAMEWORKS.filter((f) => f.href).map((f, i, all) => (
            <span key={f.id}><Link href={`${f.href}/brief`} className="underline underline-offset-4 hover:text-zinc-200">{f.short}</Link>{i < all.length - 1 ? ", " : "."}</span>
          ))}
        </p>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-zinc-400">
          Readiness self-check, one question per control (answers stay in your browser):{" "}
          {CROSSWALK_FRAMEWORKS.filter((f) => f.href).map((f, i, all) => (
            <span key={f.id}><Link href={`${f.href}#readiness`} className="underline underline-offset-4 hover:text-zinc-200">{f.short}</Link>{i < all.length - 1 ? ", " : "."}</span>
          ))}
        </p>
        <p className="mt-6 text-xs text-zinc-500">Last reviewed {CROSSWALK_LAST_REVIEWED}.</p>
      </section>
    </main>
  );
}
