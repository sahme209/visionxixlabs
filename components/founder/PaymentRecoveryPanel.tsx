import { RECOVERY_TEXT, RECOVERY_WINDOW_DAYS, type PaymentRecovery, type RecoveryState } from "@/lib/founder/paymentRecovery";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const DOT: Record<RecoveryState, string> = { recovered: "bg-emerald-300", failing: "bg-rose-300", lost: "bg-zinc-500" };
const SHOWN = 10;

/** Failed payments of the last 90 days and what became of them. Read-only. */
export function PaymentRecoveryPanel({ data }: { data: PaymentRecovery | null }) {
  return (
    <section aria-labelledby="recovery-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="recovery-heading" className="text-base font-medium text-zinc-50">Failed payments</h2>
      {data === null ? (
        <p role="status" className="mt-2 text-sm text-zinc-300">Failed payments could not be read right now, so nothing is shown rather than a guess.</p>
      ) : data.failures.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-400">No plan payment failed in the last {RECOVERY_WINDOW_DAYS} days.</p>
      ) : (
        <>
          <p className="mt-1 max-w-3xl text-sm text-zinc-400">{summary(data)}</p>
          <dl className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div><dt className="text-xs text-zinc-500">Recovery rate</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums text-zinc-50">{data.recoveryRate === null ? <span className="text-base font-normal text-zinc-400">Not known yet</span> : `${Math.round(data.recoveryRate * 100)}%`}</dd><dd className="mt-1 text-xs text-zinc-500">Paying again, out of the failures that ended either way.</dd></div>
            {(["recovered", "failing", "lost"] as const).map((s) => (
              <div key={s}><dt className="flex items-center gap-1.5 text-xs text-zinc-500"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${DOT[s]}`} />{RECOVERY_TEXT[s]}</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums text-zinc-50">{data.counts[s]}</dd><dd className="mt-1 text-xs text-zinc-500">{usd(data.money[s])} a month in plan money</dd></div>
            ))}
          </dl>
          <ul className="mt-4 divide-y divide-white/[0.06] text-sm">
            {data.failures.slice(0, SHOWN).map((f) => (
              <li key={`${f.organizationId}-${f.failedAt}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="flex w-28 items-center gap-1.5 text-zinc-200"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${DOT[f.state]}`} />{RECOVERY_TEXT[f.state]}</span>
                <a href={`/founder/workspaces/${encodeURIComponent(f.organizationId)}`} className="font-mono text-xs text-zinc-300 underline-offset-2 hover:underline">{f.organizationId}</a>
                <span className="text-zinc-500">Failed {DATE.format(new Date(f.failedAt))}{f.recoveredAt ? `, paid ${DATE.format(new Date(f.recoveredAt))}` : ""} · {f.reminders} reminder{f.reminders === 1 ? "" : "s"} sent</span>
                <span className="ml-auto tabular-nums text-zinc-300">{f.monthlyCents ? `${usd(f.monthlyCents)}/mo` : "Price not known"}</span>
              </li>
            ))}
          </ul>
          {data.failures.length > SHOWN && <p className="mt-2 text-xs text-zinc-500">Showing the newest {SHOWN} of {data.failures.length}.</p>}
          <p className="mt-3 text-xs text-zinc-500">From the payment reminders V19 sends on its own and each plan&apos;s status now. Plan money is the list price of the plan{data.unpriced ? `; ${data.unpriced} plan${data.unpriced === 1 ? " has" : "s have"} no known price and ${data.unpriced === 1 ? "is" : "are"} left out of the money` : ""}.</p>
        </>
      )}
    </section>
  );
}

function summary(d: PaymentRecovery): string {
  const parts = [`${d.failures.length} plan payment${d.failures.length === 1 ? "" : "s"} failed in the last ${RECOVERY_WINDOW_DAYS} days.`];
  if (d.counts.failing) parts.push(`${d.counts.failing} ${d.counts.failing === 1 ? "is" : "are"} still failing, ${usd(d.money.failing)} a month at stake; V19 sends up to 3 reminders for each.`);
  if (d.medianDaysToRecover !== null) parts.push(`Customers usually fixed it in ${d.medianDaysToRecover} day${d.medianDaysToRecover === 1 ? "" : "s"}.`);
  return parts.join(" ");
}
