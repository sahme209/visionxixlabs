import type { Metadata } from "next";
import Link from "next/link";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import { EXPORT_EXCLUDED, EXPORT_TABLES } from "@/lib/compliance/workspaceExportTables";
import { LEAVING_LAST_REVIEWED, LEAVING_STEPS, SOURCE_ESCROW } from "@/lib/trust/leaving";

export const metadata: Metadata = {
  title: "If you leave V19 — V19 Trust Center",
  description: "What you can take with you if you stop using V19: a complete workspace export with no row limit, how long we keep your data, refunds, how to cut every connection, and source-code escrow for annual commitments.",
};

export default function LeavingPage() {
  return (
    <div className="relative z-10 mx-auto max-w-4xl px-6 md:px-10 pt-14 pb-20 text-[14px] leading-relaxed text-zinc-300">
      <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · Trust Center</p>
      <h1 className="mt-3 text-3xl md:text-4xl font-bold tracking-[-0.02em] text-white">If you leave V19</h1>
      <p className="mt-3 max-w-2xl text-zinc-400">
        Choosing a vendor is easier when leaving is easy. This page says exactly what you can take, how long we keep it and how to cut every connection. It follows our{" "}
        <Link href="/terms#customer-data" className="underline underline-offset-2 hover:text-white">Terms, section 6</Link>. Last reviewed {LEAVING_LAST_REVIEWED}.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link href="/docs/audit-logs#workspace-export" className="public-feature-action !mt-0">How to export everything</Link>
        <Link href="/contact?topic=security" className="min-h-10 inline-flex items-center rounded-full border border-white/10 px-4 text-[13px] text-zinc-300 hover:bg-white/5">Ask about escrow</Link>
      </div>

      <section aria-labelledby="leaving-steps" className="mt-12">
        <h2 id="leaving-steps" className="text-xl font-semibold text-white">Leaving, step by step</h2>
        <ol className="mt-4 space-y-4">
          {LEAVING_STEPS.map((s, i) => (
            <li key={s.id} id={s.id} className="scroll-mt-24 rounded-2xl border border-white/10 bg-white/[0.02] p-5">
              <p className="text-[11px] font-mono text-zinc-500">Step {i + 1}</p>
              <h3 className="mt-1 text-[15px] font-semibold text-white">{s.title}</h3>
              <p className="mt-1.5 text-zinc-400">{s.body}</p>
              {s.href ? <Link href={s.href} className="mt-2 inline-block text-[13px] text-zinc-200 underline underline-offset-2 hover:text-white">{s.linkText}</Link> : null}
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="leaving-export" className="mt-12">
        <h2 id="leaving-export" className="text-xl font-semibold text-white">What the full export contains</h2>
        <p className="mt-2 text-zinc-400">
          One ZIP with a file per table in newline-delimited JSON, a README, a manifest with row counts and a SHA-256 checksum for every file. There is no row limit: rows are read in pages and streamed, so large workspaces export in full. Only a workspace owner can download it, and each download is written to the audit log.
        </p>
        <PhoneCollapse total={EXPORT_TABLES.length} noun="files" limit={6}>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-white/10">
          <table className="phone-stack w-full text-left text-[13px]">
            <caption className="sr-only">Files in the full workspace export</caption>
            <thead><tr className="text-zinc-500"><th scope="col" className="px-4 py-2 font-normal">File</th><th scope="col" className="px-4 py-2 font-normal">What it holds</th></tr></thead>
            <tbody>
              {EXPORT_TABLES.map((t) => (
                <tr key={t.name} className="border-t border-white/8"><th scope="row" className="px-4 py-1.5 font-mono text-[12px] font-normal text-zinc-200">tables/{t.name}.ndjson</th><td className="px-4 py-1.5 text-zinc-400">{t.what}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        </PhoneCollapse>
        <h3 className="mt-6 text-[15px] font-semibold text-white">Never exported</h3>
        <p className="mt-1 text-zinc-400">Secrets stay behind on purpose, so a leaked export can&apos;t be used to act as you. Rotate or recreate them in your new tools: {EXPORT_EXCLUDED.join(", ")}.</p>
      </section>

      <section aria-labelledby="leaving-escrow" className="mt-12">
        <h2 id="leaving-escrow" className="text-xl font-semibold text-white">Source-code escrow</h2>
        <p className="mt-2 text-zinc-400">{SOURCE_ESCROW.summary}</p>
        <ul className="mt-3 list-disc space-y-1.5 pl-5">
          {SOURCE_ESCROW.points.map((p) => <li key={p}>{p}</li>)}
        </ul>
        <p className="mt-3 text-[13px] text-zinc-500">Status: {SOURCE_ESCROW.statusText}</p>
      </section>

      <section aria-labelledby="leaving-not" className="mt-12">
        <h2 id="leaving-not" className="text-xl font-semibold text-white">What we don&apos;t promise</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-zinc-400">
          <li>No uptime or support SLA. Live status and 90-day history are public at <Link href="/status" className="underline underline-offset-2 hover:text-white">/status</Link>.</li>
          <li>The export is our own format, documented in its README. There is no one-click import into another vendor&apos;s product.</li>
          <li>Records we must keep by law, or for billing and security, are kept after deletion, as the Terms say.</li>
          <li>None of this is audited. It is our own description of how the product works today.</li>
        </ul>
      </section>
    </div>
  );
}
