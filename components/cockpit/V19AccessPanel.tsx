import type { V19AccessRow } from "@/lib/security/v19Access";
import { V19_ACCESS_WINDOW_DAYS } from "@/lib/security/v19Access";

/**
 * "V19 access to your data": every time someone at V19 opened or changed this
 * workspace from V19's back office. `rows === null` means the log could not be
 * read, which is never shown as "nobody".
 */
export function V19AccessPanel({ rows }: { rows: V19AccessRow[] | null }) {
  return (
    <section aria-labelledby="v19-access-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
      <h2 id="v19-access-heading" className="text-sm font-medium">V19 access to your data</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">
        Each time someone at V19 opens this workspace&apos;s account summary or changes it from our back office, it is written to your audit log here, with their name and what they did. Page views are counted once per person per day. Last {V19_ACCESS_WINDOW_DAYS} days.
      </p>
      {rows === null ? (
        <p role="status" className="mt-3 text-sm text-zinc-300">This list could not be read right now. Nothing is shown rather than a guess.</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-200">No one at V19 has opened or changed this workspace&apos;s data in the last {V19_ACCESS_WINDOW_DAYS} days.</p>
      ) : (
        <ul className="mt-3 divide-y divide-white/8 text-sm">
          {rows.map((r, i) => (
            <li key={`${r.at.toISOString()}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="text-zinc-100">{r.what}{r.ref ? <span className="ml-2 font-mono text-xs text-zinc-500">{r.ref}</span> : null}</span>
              <span className="text-xs text-zinc-400">{r.who} · <time dateTime={r.at.toISOString()}>{r.at.toISOString().replace("T", " ").slice(0, 16)} UTC</time></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
