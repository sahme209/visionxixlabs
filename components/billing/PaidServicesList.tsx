import Link from "next/link";
import type { PaidServiceRow } from "@/lib/billing/paidServicesSummary";

const BAR: Record<PaidServiceRow["tone"], string> = { active: "bg-zinc-300", ending: "bg-white", ended: "bg-zinc-700" };

/** One line that answers "is anything about to end?" before the rows are read. */
function headline(rows: readonly PaidServiceRow[]): string {
  const ending = rows.filter((r) => r.tone === "ending");
  const running = rows.filter((r) => r.tone !== "ended").length;
  if (ending.length === 0) return running ? `${running} running. Nothing ends in the next 14 days.` : "Nothing running now.";
  const soonest = ending[0];
  const when = soonest.daysLeft === null ? "" : soonest.daysLeft === 0 ? " today" : ` in ${soonest.daysLeft} ${soonest.daysLeft === 1 ? "day" : "days"}`;
  return ending.length === 1 ? `${soonest.name} needs you${when}.` : `${ending.length} need you, the first${when}.`;
}

/**
 * Every paid add-on as a countdown: days left in large type, a bar for the share of the paid
 * period still left, what happens on the date, and the next action with its price on it. Ending
 * soon comes first. Rendered only when the workspace has bought something, so free workspaces see nothing.
 */
export function PaidServicesList({ rows }: { rows: readonly PaidServiceRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section id="paid-services" aria-labelledby="paid-services-heading" className="mt-4 rounded-xl border border-white/8 bg-[#171717] p-4">
      <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-end">
        <h2 id="paid-services-heading" className="text-base font-medium">Paid services</h2>
        <p className="text-xs text-zinc-300">{headline(rows)}</p>
      </div>
      <p className="mt-1 text-xs text-zinc-500">Each one was paid once by card. Nothing renews on its own; V19 emails before each end date.</p>
      <ul className="mt-4 grid gap-3">
        {rows.map((row) => (
          <li key={row.key} className={`grid grid-cols-[4.5rem_1fr] gap-4 rounded-lg border p-3 sm:grid-cols-[4.5rem_1fr_auto] sm:items-center ${row.tone === "ending" ? "border-white/25 bg-white/[0.04]" : "border-white/6"} ${row.tone === "ended" ? "opacity-70" : ""}`}>
            <div className="text-center">
              {row.daysLeft === null ? (
                <p className="text-xs text-zinc-500">Ended</p>
              ) : (
                <>
                  <p className="text-3xl font-medium tabular-nums leading-none text-zinc-100">{row.daysLeft}</p>
                  <p className="mt-1 text-[11px] leading-4 text-zinc-500">{row.countdownLabel}</p>
                </>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm text-zinc-100">{row.name}</p>
              <p className="mt-0.5 text-[12px] text-zinc-500">{row.what} · {row.status}</p>
              {row.remaining !== null && (
                <div className="mt-2 h-1 w-full max-w-sm overflow-hidden rounded-full bg-white/8" role="img" aria-label={`${Math.round(row.remaining * 100)}% of the paid time left`}>
                  <div className={`h-full rounded-full ${BAR[row.tone]}`} style={{ width: `${Math.max(2, Math.round(row.remaining * 100))}%` }} />
                </div>
              )}
              <p className="mt-2 text-[12px] leading-5 text-zinc-400">{row.next}</p>
            </div>
            <Link
              href={row.manageHref}
              className={`col-span-2 justify-self-start sm:col-span-1 sm:justify-self-end ${row.tone === "ending" ? "inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm font-medium text-black hover:bg-white" : "inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5"}`}
            >
              {row.manageLabel}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
