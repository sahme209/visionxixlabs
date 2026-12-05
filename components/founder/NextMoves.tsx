import Link from "next/link";
import { AREA_LABEL, type Move, type Moves } from "@/lib/founder/nextMoves";
import type { TrendSeries } from "@/lib/founder/trends";
import { TrendCards } from "./TrendCards";

const PRIORITY: Record<Move["priority"], { label: string; cls: string }> = {
  1: { label: "Do first", cls: "border border-rose-300/30 text-rose-100" },
  2: { label: "This week", cls: "border border-white/15 text-zinc-100" },
  3: { label: "When there is time", cls: "border border-white/10 text-zinc-400" },
};

/** The move's action. The first thing to do is a solid button so it reads as the next step; the rest are quieter outlined buttons. */
function MoveLink({ m, primary = false }: { m: Move; primary?: boolean }) {
  if (!m.href) return null;
  const cls = primary
    ? "bg-white text-black hover:bg-zinc-200"
    : "border border-white/15 bg-white/[0.04] text-zinc-100 hover:border-white/30 hover:bg-white/[0.08]";
  return (
    <Link href={m.href} className={`mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${cls}`}>
      {m.hrefLabel ?? "Open"}<span aria-hidden>→</span>
    </Link>
  );
}

/**
 * The top of the founder console: what to do next, what V19 is already doing on its own, and where
 * the weekly numbers are heading. Each list is computed from live records; nothing here is a sample.
 */
export function NextMovesPanel({ moves, trends }: { moves: Moves | null; trends: readonly TrendSeries[] | null }) {
  return (
    <section aria-labelledby="next-moves-heading" className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-white/[0.01] p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="next-moves-heading" className="text-lg font-semibold tracking-tight text-zinc-50">What to do next</h2>
        <Link href="/founder/funnel" className="text-xs text-zinc-300 underline underline-offset-4 hover:text-white">Funnel and accounts</Link>
      </div>
      <p className="mt-0.5 text-sm text-zinc-400">Ranked from today&apos;s records. V19 takes the automatic steps on its own; anything that spends money or needs a personal touch waits for you.</p>
      {moves === null ? (
        <p role="status" className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-4 text-sm text-zinc-100">The records behind these moves could not be read right now. Nothing is suggested rather than a guess; reload to try again.</p>
      ) : (
        <div className="mt-4 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-400">Needs you</h3>
            {moves.you.length === 0 ? <p className="mt-2 text-sm text-zinc-400">Nothing needs you right now.</p> : (
              <ol className="mt-2 space-y-2">{moves.you.map((m, i) => (
                <li key={m.id} className="rounded-xl border border-white/8 bg-black/30 p-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="tabular-nums text-zinc-500">{i + 1}</span>
                    <span className={`rounded px-1.5 py-0.5 ${PRIORITY[m.priority].cls}`}>{PRIORITY[m.priority].label}</span>
                    <span className="text-zinc-500">{AREA_LABEL[m.area]}</span>
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-zinc-50">{m.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{m.detail}</p>
                  <MoveLink m={m} primary={i === 0} />
                </li>
              ))}</ol>
            )}
          </div>
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-400">V19 is on it</h3>
            {moves.v19.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No automatic follow-ups are running right now.</p> : (
              <ul className="mt-2 space-y-2">{moves.v19.map((m) => (
                <li key={m.id} className="rounded-xl border border-white/8 bg-black/30 p-3.5">
                  <p className="flex items-center gap-2 text-sm font-medium text-zinc-50"><span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-300" />{m.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{m.detail}</p>
                  <MoveLink m={m} />
                </li>
              ))}</ul>
            )}
            <p className="mt-3 text-xs text-zinc-500">Every automatic step is recorded. <Link href="/founder/automation" className="underline underline-offset-4 hover:text-white">See what V19 did</Link>.</p>
          </div>
        </div>
      )}
      {trends && trends.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-400">Where the numbers are heading</h3>
          <div className="mt-2"><TrendCards series={trends} /></div>
          <p className="mt-2 text-xs text-zinc-500">The dashed line extends the last 12 weeks in a straight line. It is a direction to steer by, not a promise.</p>
        </div>
      )}
    </section>
  );
}
