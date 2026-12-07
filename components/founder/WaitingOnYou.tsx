import Link from "next/link";
import type { WaitTile, WaitTone } from "@/lib/founder/waitingOnYou";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

const DOT: Record<WaitTone, string> = { urgent: "bg-rose-400", today: "bg-zinc-200", clear: "bg-emerald-300", unknown: "bg-zinc-500" };
const WORD: Record<WaitTone, string> = { urgent: "Urgent", today: "Today", clear: "Clear", unknown: "Not read" };

/**
 * The first thing on the founder console: what only you can do right now, urgent first, each with one
 * button. The first tile that needs you gets the solid button; a clear tile gets none.
 */
export function WaitingOnYou({ tiles }: { tiles: readonly WaitTile[] }) {
  const firstOpen = tiles.findIndex((t) => t.tone === "urgent" || t.tone === "today");
  const open = tiles.filter((t) => (t.count ?? 0) > 0).length;
  return (
    <section aria-labelledby="waiting-heading" className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
      <h2 id="waiting-heading" className="text-sm font-semibold text-zinc-50">{open === 0 ? "Nothing is waiting on you" : "Waiting on you"}</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {tiles.map((t, i) => (
          <li key={t.id} className="flex flex-col justify-between rounded-xl border border-white/8 bg-black/30 p-4">
            <div>
              <p className="flex items-center gap-2 text-[11px] text-zinc-400"><span aria-hidden className={`inline-block h-1.5 w-1.5 rounded-full ${DOT[t.tone]}`} />{WORD[t.tone]}</p>
              <p className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-semibold tabular-nums tracking-tight text-zinc-50">{t.count ?? "–"}</span>
                <span className="text-sm text-zinc-200">{t.label}</span>
              </p>
              <p className="mt-1 text-xs text-zinc-400">{t.detail}</p>
            </div>
            {t.tone !== "clear" && (
              <Link href={t.href} className={`mt-3 self-start ${i === firstOpen ? BTN_PRIMARY : BTN_SECONDARY}`}>{t.action}<span aria-hidden>→</span></Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
