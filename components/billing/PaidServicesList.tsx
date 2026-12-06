import Link from "next/link";
import type { PaidServiceRow } from "@/lib/billing/paidServicesSummary";

const TONE_LABEL: Record<PaidServiceRow["tone"], string> = { active: "Active", ending: "Ending soon", ended: "Ended" };

/**
 * Every paid add-on in one list: what it is, the date it is paid until and what happens on that
 * date. Rendered only when the workspace has at least one, so free workspaces see nothing.
 */
export function PaidServicesList({ rows }: { rows: readonly PaidServiceRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section id="paid-services" aria-labelledby="paid-services-heading" className="mt-4 rounded-xl border border-white/8 bg-[#171717] p-4">
      <h2 id="paid-services-heading" className="text-base font-medium">Paid services</h2>
      <p className="mt-1 text-xs text-zinc-500">Each one was paid once by card. Nothing here renews on its own; V19 emails before each end date.</p>
      <ul className="mt-3 divide-y divide-white/6">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-start">
            <div className="min-w-0">
              <p className="text-sm text-zinc-200">{row.name} <span className="ml-2 text-[11px] text-zinc-500">{TONE_LABEL[row.tone]}</span></p>
              <p className="mt-1 text-[12px] text-zinc-500">{row.what} · {row.status}</p>
              <p className="mt-1 text-[12px] leading-5 text-zinc-400">{row.next}</p>
            </div>
            <Link href={row.manageHref} className="shrink-0 text-xs text-zinc-200 underline underline-offset-4 hover:text-white">{row.manageLabel}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
