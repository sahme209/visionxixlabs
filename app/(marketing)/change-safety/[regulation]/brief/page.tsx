import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import { PrintSummaryButton } from "@/app/(marketing)/trust/summary/PrintSummaryButton";
import { REGULATION_PAGES, REGULATION_PAGES_LAST_REVIEWED, regulationControlRows, regulationPage } from "@/lib/marketing/regulationPages";

interface Params { params: Promise<{ regulation: string }> }

export const dynamicParams = false;

export function generateStaticParams() {
  return REGULATION_PAGES.map((p) => ({ regulation: p.slug }));
}

const SITE = "https://visionxixlabs.com";

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const p = regulationPage((await params).regulation);
  if (!p) return { title: "Regulation not found" };
  return {
    title: `${p.short} change-management brief — V19`,
    description: `A printable brief for an auditor or compliance lead: what ${p.short} asks of change management, how V19 maps its seven change controls, and where V19 stops. V19's own reading, not legal advice.`,
    alternates: { canonical: `/change-safety/${p.slug}/brief` },
  };
}

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 14mm; }
  body, .axiom-canvas { background: #fff !important; }
  header, nav, footer, .trust-summary-noprint { display: none !important; }
  .reg-brief, .reg-brief * { color: #111 !important; background: transparent !important; border-color: #bbb !important; box-shadow: none !important; }
  .reg-brief a { text-decoration: none !important; }
  .reg-brief section, .reg-brief tr { break-inside: avoid; }
}`;

/**
 * One regulation on paper: the page a compliance lead forwards to an auditor before a call.
 * Same source as /change-safety/<slug>; sources are printed as full URLs because links do not survive print.
 */
export default async function RegulationBriefPage({ params }: Params) {
  const p = regulationPage((await params).regulation);
  if (!p) notFound();
  const rows = regulationControlRows(p);
  const pageUrl = `${SITE}/change-safety/${p.slug}`;
  return (
    <div className="reg-brief relative z-10 mx-auto max-w-4xl px-6 pb-16 pt-14 text-[13px] text-zinc-300 md:px-10">
      <style>{PRINT_CSS}</style>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · {p.short} brief</p>
        <span className="ml-auto flex gap-2">
          <PrintSummaryButton />
          <Link href={`/change-safety/${p.slug}`} className="trust-summary-noprint inline-flex min-h-10 items-center rounded-full border border-white/10 px-4 text-[12.5px] text-zinc-300 hover:bg-white/5">Full {p.short} page</Link>
        </span>
      </div>
      <h1 className="mt-3 text-3xl font-bold tracking-[-0.02em] text-white">{p.short} and change management: how V19 produces the evidence</h1>
      <p className="mt-2 text-zinc-400">For an auditor, examiner or compliance lead. This is V19&apos;s own mapping, reviewed {REGULATION_PAGES_LAST_REVIEWED}. It is not legal advice and V19 does not make you compliant; confirm the mapping with your auditor or counsel.</p>

      <section aria-labelledby="brief-applies" className="mt-8">
        <h2 id="brief-applies" className="text-[15px] font-semibold text-white">Who it applies to</h2>
        <p className="mt-2">{p.appliesTo}</p>
      </section>

      <section aria-labelledby="brief-asks" className="mt-8">
        <h2 id="brief-asks" className="text-[15px] font-semibold text-white">What it asks of change management</h2>
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[11rem_1fr]">
          {p.asks.map((a) => (
            <div key={a.cite} className="contents"><dt className="font-medium text-zinc-200">{a.cite}</dt><dd>{a.text}</dd></div>
          ))}
        </dl>
        <p className="mt-2 text-[11.5px] text-zinc-500">Paraphrased; the official text is listed under Sources.</p>
      </section>

      <section aria-labelledby="brief-controls" className="mt-8">
        <h2 id="brief-controls" className="text-[15px] font-semibold text-white">The seven change controls</h2>
        <PhoneCollapse total={rows.length} noun="controls" limit={3}>
        <table className="phone-stack mt-2 w-full border-collapse text-left text-[12.5px] leading-5">
          <caption className="sr-only">V19 change controls mapped to {p.short}</caption>
          <thead>
            <tr className="border-b border-white/15 text-[11px] text-zinc-500">
              <th scope="col" className="w-[18%] py-1.5 pr-3 font-normal">Control</th>
              <th scope="col" className="w-[13%] py-1.5 pr-3 font-normal">{p.short} reference</th>
              <th scope="col" className="py-1.5 pr-3 font-normal">What V19 does</th>
              <th scope="col" className="w-[26%] py-1.5 font-normal">Evidence in the pack</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-white/8 align-top">
                <th scope="row" className="py-2 pr-3 font-medium text-zinc-200">{r.name}</th>
                <td data-label={`${p.short} reference`} className="py-2 pr-3 font-mono text-[11.5px]">{r.reference}</td>
                <td data-label="What V19 does" className="py-2 pr-3">{r.v19}</td>
                <td data-label="Evidence in the pack" className="py-2 text-zinc-400">{r.evidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </PhoneCollapse>
        <p className="mt-2 text-[11.5px] text-zinc-500">{p.referenceNote}</p>
      </section>

      <section aria-labelledby="brief-pack" className="mt-8">
        <h2 id="brief-pack" className="text-[15px] font-semibold text-white">The evidence pack</h2>
        <p className="mt-2">Built in the V19 web cockpit (Audit & security → Evidence for auditors, choose {p.short}) for a date range of up to 366 days, as JSON or CSV, or pulled by a GRC tool with an audit:read API key. Each control shows its coverage and names every change that is an exception, and the file carries a SHA-256 digest so it can be checked for edits. A sample pack built from fictional data is at {pageUrl}#sample-pack.</p>
        <p className="mt-2">To see where your team stands first, the self-check at {pageUrl}#readiness asks one question for each of the seven controls. Answers stay in the browser and can be saved as a CSV made on that device. It is a self-check, not an assessment.</p>
      </section>

      <section aria-labelledby="brief-limits" className="mt-8">
        <h2 id="brief-limits" className="text-[15px] font-semibold text-white">Where V19 stops</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {p.limits.map((l) => <li key={l}>{l}</li>)}
        </ul>
      </section>

      <section aria-labelledby="brief-sources" className="mt-8">
        <h2 id="brief-sources" className="text-[15px] font-semibold text-white">Sources</h2>
        <ul className="mt-2 space-y-1">
          {p.sources.map((s) => (
            <li key={s.href}>{s.label}: <a href={s.href} className="break-all text-zinc-400 underline underline-offset-4 hover:text-white">{s.href}</a></li>
          ))}
        </ul>
      </section>

      <p className="mt-10 border-t border-white/10 pt-3 text-[11.5px] text-zinc-500">Vision XIX Labs LLC · {pageUrl} · V19 security: {SITE}/trust</p>
    </div>
  );
}
