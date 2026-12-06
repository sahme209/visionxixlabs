import type { Metadata } from "next";
import Link from "next/link";
import "@/components/marketing/phone-collapse.css";
import {
  SHARED_RESPONSIBILITY,
  SHARED_RESPONSIBILITY_CSV_PATH,
  SHARED_RESPONSIBILITY_LAST_REVIEWED,
  rowControls,
} from "@/lib/trust/sharedResponsibility";

export const metadata: Metadata = {
  title: "Shared responsibility — V19 Trust Center",
  description: "Who does what for security in V19: what the hosted service does, what your team does, and what changes if you run your own V19 server. Each row shows the real status of the controls behind it.",
  alternates: { canonical: "/trust/responsibility" },
};

export default function SharedResponsibilityPage() {
  return (
    <div className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 pt-14 pb-20 text-[14px] leading-relaxed text-zinc-300">
      <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · Trust Center</p>
      <h1 className="mt-3 text-3xl md:text-4xl font-bold tracking-[-0.02em] text-white">Shared responsibility</h1>
      <p className="mt-3 max-w-2xl text-zinc-400">
        Security is split between us and you. For each area: what V19 does, what your team does, and what changes if you run your own V19 server (preview).
        Every row lists the controls it rests on with their real status, including the ones not in place yet. Last reviewed {SHARED_RESPONSIBILITY_LAST_REVIEWED}.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <a href={SHARED_RESPONSIBILITY_CSV_PATH} download className="public-feature-action !mt-0">Download as CSV</a>
        <Link href="/trust#controls" className="min-h-10 inline-flex items-center rounded-full border border-white/10 px-4 text-[13px] text-zinc-300 hover:bg-white/5">All security controls</Link>
      </div>

      <p className="mt-10 text-[13px] text-zinc-500 md:hidden">Swipe for all {SHARED_RESPONSIBILITY.length} areas.</p>
      <div className="mt-3 md:mt-10 md:overflow-x-auto md:rounded-2xl md:border md:border-white/8">
        <table className="phone-stack w-full text-left text-[13px]">
          <caption className="sr-only">Shared responsibility by security area</caption>
          <thead className="text-zinc-400">
            <tr>
              <th scope="col" className="w-[16%] px-4 py-3 font-medium">Area</th>
              <th scope="col" className="px-4 py-3 font-medium">V19 does</th>
              <th scope="col" className="px-4 py-3 font-medium">You do</th>
              <th scope="col" className="w-[20%] px-4 py-3 font-medium">If you self-host</th>
            </tr>
          </thead>
          <tbody tabIndex={0} aria-label="Security areas, one card each" className="phone-swipe">
            {SHARED_RESPONSIBILITY.map((r) => (
              <tr key={r.id} id={r.id} className="scroll-mt-24 border-t border-white/6 align-top max-md:rounded-2xl max-md:border max-md:border-white/10 max-md:bg-[#111111]">
                <th scope="row" className="px-4 py-3 font-medium text-zinc-100">
                  {r.area}
                  <span className="mt-2 flex flex-wrap gap-1.5 font-normal">
                    {rowControls(r).map((c) => (
                      <Link key={c.id} href="/trust#controls" title={`${c.title}: ${c.statusLabel}`} className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${c.status === "in_place" ? "border-white/10 text-zinc-400" : "border-white/25 text-zinc-200"}`}>
                        {c.id}{c.status === "in_place" ? "" : ` · ${c.statusLabel}`}
                      </Link>
                    ))}
                  </span>
                </th>
                <td data-label="V19 does" className="px-4 py-3 text-zinc-300">{r.v19}</td>
                <td data-label="You do" className="px-4 py-3 text-zinc-300">{r.you}</td>
                <td data-label="If you self-host" className="px-4 py-3 text-zinc-400">{r.selfHosted}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-8 max-w-2xl text-[13px] text-zinc-500">
        This is our own description of how the product and our policies work today. It is not audited and is not a contract; the{" "}
        <Link href="/terms" className="underline underline-offset-2 hover:text-zinc-300">Terms</Link> and the{" "}
        <Link href="/trust/dpa" className="underline underline-offset-2 hover:text-zinc-300">DPA</Link> govern. Questions go to{" "}
        <Link href="/contact?topic=security" className="underline underline-offset-2 hover:text-zinc-300">our security contact</Link>.
      </p>
    </div>
  );
}
