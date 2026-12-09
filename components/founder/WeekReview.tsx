import Link from "next/link";
import type { WeekFeatures } from "@/lib/founder/featureAdoption";
import type { Tone, WeekReview, WeekRow } from "@/lib/founder/weekReview";

const TONE: Record<Tone, string> = { good: "text-emerald-300", bad: "text-rose-300", neutral: "text-zinc-400" };
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const value = (r: WeekRow, n: number) => (r.money ? usd(n) : n.toLocaleString("en-US"));
const change = (r: WeekRow) => (r.thisWeek === r.lastWeek ? "No change" : r.changePct === null ? "New this week" : `${r.changePct > 0 ? "+" : ""}${r.changePct}%`);
const LINKS: Partial<Record<WeekRow["key"], string>> = {
  newWorkspaces: "/founder/workspaces?sort=newest", firstTimePayers: "/founder/workspaces?filter=paying&sort=paid", netCents: "/founder/money", refundedCents: "/founder/money",
  supportConversations: "/founder/support", passedToYou: "/founder/support", automaticActions: "/founder/automation", incidentsOpened: "/founder/operations",
};

const featureTone = (a: number, b: number): Tone => (a === b ? "neutral" : a > b ? "good" : "bad");
const featureChange = (a: number, b: number) => (a === b ? "No change" : b === 0 ? "New this week" : `${a > b ? "+" : ""}${a - b}`);

/** Customer workspaces per feature, last 7 days against the 7 before. Unread features say so. */
function FeaturesThisWeek({ features: f }: { features: WeekFeatures | null | undefined }) {
  if (f === undefined) return null;
  return (
    <section aria-labelledby="week-features-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="week-features-heading" className="text-base font-medium text-zinc-50">Features used</h2>
        <Link href="/founder/usage" className="text-xs text-zinc-400 underline decoration-white/20 underline-offset-4 hover:text-zinc-200 hover:decoration-white/60">30-day adoption</Link>
      </div>
      {f === null ? (
        <p role="status" className="mt-2 text-sm text-zinc-300">Feature use could not be read right now, so none is shown rather than zero.</p>
      ) : f.rows.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-300">No customer workspace used a listed feature in either week.</p>
      ) : (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs text-zinc-500"><tr><th className="py-1 font-normal">Feature</th><th className="py-1 text-right font-normal">Workspaces, last 7 days</th><th className="py-1 text-right font-normal">7 days before</th><th className="py-1 text-right font-normal">Change</th></tr></thead>
          <tbody className="divide-y divide-white/[0.06] tabular-nums">{f.rows.map((r) => (
            <tr key={r.id}>
              <td className="py-1.5 text-zinc-200">{r.label}</td>
              {r.read ? (
                <>
                  <td className="py-1.5 text-right font-medium text-zinc-50">{r.thisWeek}</td>
                  <td className="py-1.5 text-right text-zinc-400">{r.lastWeek}</td>
                  <td className={`py-1.5 text-right ${TONE[featureTone(r.thisWeek, r.lastWeek)]}`}>{featureChange(r.thisWeek, r.lastWeek)}</td>
                </>
              ) : (
                <td colSpan={3} className="py-1.5 text-right text-zinc-500">Not read</td>
              )}
            </tr>
          ))}</tbody>
        </table>
      )}
      {f && f.quiet.length > 0 && <p className="mt-3 text-xs text-zinc-500">No customer used these in either week: {f.quiet.join(", ")}.</p>}
    </section>
  );
}

/** The founder's week in review: last 7 days against the 7 before. Read-only. */
export function WeekReviewView({ review: w, features }: { review: WeekReview | null; features?: WeekFeatures | null }) {
  const highlights = w ? [...w.highlights, ...(features?.highlights ?? [])] : [];
  return (
    <div className="max-w-4xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">This week</h1>
        <p className="mt-1 text-sm text-zinc-400">{w ? `${day(w.from)} to ${day(w.to)}, compared with the 7 days before.` : "The last 7 days compared with the 7 days before."} Green is better, red is worse; grey only shows volume.</p>
      </div>
      {w === null ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">The week could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : (
        <>
          <section aria-labelledby="week-highlights-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
            <h2 id="week-highlights-heading" className="text-base font-medium text-zinc-50">In short</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-200">{highlights.map((h) => <li key={h}>{h}</li>)}</ul>
          </section>
          {[...new Set(w.rows.map((r) => r.group))].map((g) => (
            <section key={g} aria-label={g} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
              <h2 className="text-base font-medium text-zinc-50">{g}</h2>
              <table className="mt-3 w-full text-left text-sm">
                <thead className="text-xs text-zinc-500"><tr><th className="py-1 font-normal">What</th><th className="py-1 text-right font-normal">Last 7 days</th><th className="py-1 text-right font-normal">7 days before</th><th className="py-1 text-right font-normal">Change</th></tr></thead>
                <tbody className="divide-y divide-white/[0.06] tabular-nums">{w.rows.filter((r) => r.group === g).map((r) => (
                  <tr key={r.key}>
                    <td className="py-1.5 text-zinc-200">{LINKS[r.key] ? <Link href={LINKS[r.key]!} className="underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{r.label}</Link> : r.label}</td>
                    <td className="py-1.5 text-right font-medium text-zinc-50">{value(r, r.thisWeek)}</td>
                    <td className="py-1.5 text-right text-zinc-400">{value(r, r.lastWeek)}</td>
                    <td className={`py-1.5 text-right ${TONE[r.tone]}`}>{change(r)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          ))}
          <FeaturesThisWeek features={features} />
          <p className="text-xs text-zinc-500">Net money in is AI credits and add-ons, usage billing sent to Stripe and founding supporters, minus refunds made during the week. A workspace counts as active if it ran a deployment or used AI. Features used counts customer workspaces from the records each feature writes when used.</p>
        </>
      )}
    </div>
  );
}
