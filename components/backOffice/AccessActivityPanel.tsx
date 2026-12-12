import type { AccessActivity, ActivityEvent } from "@/lib/backOffice/accessActivity";

/** "Who tried to get in": the owner's picture of back office access. Server-rendered, no state. */

function ago(at: Date, nowMs: number): string {
  const m = Math.max(0, Math.round((nowMs - at.getTime()) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const TONE_DOT: Record<AccessActivity["tone"], string> = {
  quiet: "bg-emerald-400",
  watch: "bg-amber-400",
  alarm: "bg-red-500",
};

function EventRow({ e, nowMs }: { e: ActivityEvent; nowMs: number }) {
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 py-2 text-sm">
      <span className="text-zinc-100">{e.text}</span>
      <span className="text-xs text-zinc-500 tabular-nums">{ago(e.at, nowMs)}</span>
      <span className="col-span-2 text-xs text-zinc-500">From {e.network}</span>
    </li>
  );
}

export function AccessActivityPanel({ activity, nowMs }: { activity: AccessActivity | null; nowMs: number }) {
  if (!activity) {
    return (
      <section aria-labelledby="bo-activity" className="rounded-xl border border-white/10 p-5">
        <h2 id="bo-activity" className="text-base font-semibold text-white">Who tried to get in</h2>
        <p className="mt-2 text-sm text-zinc-400">The audit log can&apos;t be read right now, so this picture is unavailable. The lock itself still works.</p>
      </section>
    );
  }
  const peak = Math.max(1, ...activity.hours.map((h) => h.ok + h.refused));
  return (
    <section aria-labelledby="bo-activity" className="grid gap-5 rounded-xl border border-white/10 p-5">
      <header className="grid gap-1">
        <h2 id="bo-activity" className="text-base font-semibold text-white">Who tried to get in</h2>
        <p className="flex items-center gap-2 text-sm text-zinc-200" role="status">
          <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${TONE_DOT[activity.tone]}`} />
          {activity.headline}
        </p>
        <p className="text-xs text-zinc-500">
          {activity.lastUnlock
            ? `Last unlock ${ago(activity.lastUnlock.at, nowMs)} with ${activity.lastUnlock.method === "passkey" ? "a passkey" : "an emailed code"}, from ${activity.lastUnlock.network}.`
            : "No unlock in the last 7 days."}
          {" "}Read from the audit log, last 7 days.{activity.truncated ? " Only the newest 2,000 refusals and changes fit here; older ones are in the audit log." : ""}{activity.visitsTruncated ? " Your own visits are counted from the newest 2,000." : ""}
        </p>
      </header>

      <figure className="grid gap-1.5">
        <div className="flex h-14 items-end gap-[3px]" role="img" aria-label={`Back office attempts per hour, last 24 hours: ${activity.hours.reduce((n, h) => n + h.ok, 0)} allowed, ${activity.hours.reduce((n, h) => n + h.refused, 0)} refused.`}>
          {activity.hours.map((h) => (
            <div key={h.at.toISOString()} className="flex h-full flex-1 flex-col justify-end" title={`${h.ok} allowed, ${h.refused} refused`}>
              {h.refused > 0 && <span className="block rounded-t-[2px] bg-red-500" style={{ height: `${(h.refused / peak) * 100}%` }} />}
              {h.ok > 0 && <span className={`block bg-zinc-500 ${h.refused > 0 ? "" : "rounded-t-[2px]"}`} style={{ height: `${(h.ok / peak) * 100}%` }} />}
              {h.ok + h.refused === 0 && <span className="block h-px bg-white/10" />}
            </div>
          ))}
        </div>
        <figcaption className="flex justify-between text-xs text-zinc-500">
          <span>24 h ago</span>
          <span className="flex gap-3"><span><i aria-hidden className="mr-1 inline-block size-2 rounded-sm bg-zinc-500" />allowed</span><span><i aria-hidden className="mr-1 inline-block size-2 rounded-sm bg-red-500" />refused</span></span>
          <span>now</span>
        </figcaption>
      </figure>

      {activity.needsALook.length > 0 && (
        <div className="grid gap-1">
          <h3 className="text-sm font-medium text-white">Needs a look</h3>
          <ul className="divide-y divide-white/5">{activity.needsALook.map((e, i) => <EventRow key={`${e.at.toISOString()}-${i}`} e={e} nowMs={nowMs} />)}</ul>
          <p className="text-xs text-zinc-500">If one of these wasn&apos;t you, remove any passkey you don&apos;t recognise and change your password.</p>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <h3 className="text-sm font-medium text-white">Networks</h3>
          {activity.networks.length === 0 ? (
            <p className="text-sm text-zinc-400">No attempts recorded.</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {activity.networks.map((n) => (
                <li key={n.network} className="grid gap-0.5 py-2 text-sm">
                  <span className="flex justify-between gap-2"><span className="truncate text-zinc-100">{n.network}</span><span className="text-xs text-zinc-500 tabular-nums">{ago(n.lastAt, nowMs)}</span></span>
                  <span className="text-xs text-zinc-500">{n.attempts} {n.attempts === 1 ? "attempt" : "attempts"}{n.refused > 0 ? `, ${n.refused} refused (${n.reasons.join(", ")})` : ", none refused"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="grid content-start gap-1">
          <h3 className="text-sm font-medium text-white">Changes to the lock</h3>
          {activity.lockChanges.length === 0 ? (
            <p className="text-sm text-zinc-400">No passkeys added or removed, and no codes used.</p>
          ) : (
            <ul className="divide-y divide-white/5">{activity.lockChanges.map((e, i) => <EventRow key={`${e.at.toISOString()}-${i}`} e={e} nowMs={nowMs} />)}</ul>
          )}
        </div>
      </div>
    </section>
  );
}
