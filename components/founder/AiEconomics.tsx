import { workspaceLabel } from "@/lib/founder/business";
import type { AiEconomics, AiPeriod, AiWorkspaceRow } from "@/lib/founder/aiEconomics";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents !== 0 && Math.abs(cents) < 10_000 ? 2 : 0, maximumFractionDigits: cents !== 0 && Math.abs(cents) < 10_000 ? 2 : 0 }).format(cents / 100);
const margin = (m: number | null) => (m === null ? "Not charged" : `${m}%`);
const marginTone = (m: number | null) => (m === null ? "text-zinc-500" : m < 0 ? "text-rose-200" : m < 20 ? "text-amber-100" : "text-zinc-200");

function change(now: number, before: number): string {
  if (before === 0) return now === 0 ? "No change" : "New in the last 30 days";
  const p = Math.round(((now - before) / before) * 100);
  return `${p > 0 ? "+" : ""}${p}% against the 30 days before`;
}

/** What AI costs V19, what customers pay for it, and the margin, by model and by workspace. Read-only. */
export function AiEconomicsView({ data }: { data: { ai: AiEconomics; capped: boolean } | null }) {
  return (
    <div className="space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">AI margins</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">What AI calls cost V19 at the model provider, what customers were charged for them, and the margin, the last 30 days against the 30 before. Read-only; prices change only in billing settings.</p>
      </div>
      {data === null ? (
        <p role="status" className="rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 text-sm text-amber-100">AI usage records could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : <Body ai={data.ai} capped={data.capped} />}
    </div>
  );
}

function Body({ ai, capped }: { ai: AiEconomics; capped: boolean }) {
  const l = ai.last30, max = Math.max(1, ...ai.daily.map((d) => Math.max(d.costCents, d.billedCents)));
  return (
    <>
      {capped && <p role="note" className="rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-2 text-sm text-amber-100">Only the latest 100,000 records were read, so older totals may be low.</p>}
      <section aria-labelledby="ai-totals-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="ai-totals-heading" className="text-base font-medium text-zinc-50">Last 30 days</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Charged to customers" value={usd(l.billedCents)} note={change(l.billedCents, ai.prev30.billedCents)} />
          <Stat label="Cost at providers" value={usd(l.costCents)} note={change(l.costCents, ai.prev30.costCents)} />
          <Stat label="Margin" value={margin(l.marginPct)} note={ai.prev30.marginPct === null ? "Nothing charged the 30 days before" : `${ai.prev30.marginPct}% the 30 days before`} warn={l.marginPct !== null && l.marginPct < 0} />
          <Stat label="AI calls" value={l.calls.toLocaleString("en-US")} note={`${l.workspaces} workspace${l.workspaces === 1 ? "" : "s"}`} />
        </dl>
        <div aria-hidden="true" className="mt-5 flex h-24 items-end gap-1">
          {ai.daily.map((d) => (
            <div key={d.day} className="flex h-full flex-1 items-end gap-px" title={`${d.day}: charged ${usd(d.billedCents)}, cost ${usd(d.costCents)}`}>
              <div className="w-1/2 rounded-t bg-emerald-300/70" style={{ height: `${Math.max(d.billedCents > 0 ? 3 : 0, Math.round((d.billedCents / max) * 100))}%` }} />
              <div className="w-1/2 rounded-t bg-rose-300/60" style={{ height: `${Math.max(d.costCents > 0 ? 3 : 0, Math.round((d.costCents / max) * 100))}%` }} />
            </div>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">Each day of the last 30 (UTC). Green is charged, red is cost.</p>
        {ai.unsettled.calls > 0 && <p className="mt-3 text-xs text-zinc-400">{ai.unsettled.calls} call{ai.unsettled.calls === 1 ? "" : "s"} ({usd(ai.unsettled.costCents)} cost) still wait for the provider&apos;s final cost{ai.unsettled.failed > 0 ? `, ${ai.unsettled.failed} of them failed to settle` : ""}; the totals above use the recorded estimate.</p>}
      </section>

      <section aria-labelledby="ai-models-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="ai-models-heading" className="text-base font-medium text-zinc-50">By model</h2>
        {ai.byModel.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No AI call in the last 30 days.</p> : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm tabular-nums">
              <thead className="text-xs text-zinc-500"><tr>
                <th scope="col" className="py-1 text-left font-normal">Model</th><th scope="col" className="py-1 text-right font-normal">Calls</th><th scope="col" className="py-1 text-right font-normal">Cost</th>
                <th scope="col" className="py-1 text-right font-normal">Share of cost</th><th scope="col" className="py-1 text-right font-normal">Charged</th><th scope="col" className="py-1 text-right font-normal">Margin</th><th scope="col" className="py-1 text-right font-normal">Cost per 1k tokens</th>
              </tr></thead>
              <tbody className="divide-y divide-white/[0.06]">{ai.byModel.map((m) => (
                <tr key={m.model}>
                  <th scope="row" className="py-1.5 text-left font-normal text-zinc-100">{m.model}</th>
                  <td className="py-1.5 text-right text-zinc-300">{m.calls.toLocaleString("en-US")}</td>
                  <td className="py-1.5 text-right text-zinc-300">{usd(m.costCents)}</td>
                  <td className="py-1.5 text-right text-zinc-400">{Math.round(m.costShare * 100)}%</td>
                  <td className="py-1.5 text-right text-zinc-200">{usd(m.billedCents)}</td>
                  <td className={`py-1.5 text-right ${marginTone(m.marginPct)}`}>{margin(m.marginPct)}</td>
                  <td className="py-1.5 text-right text-zinc-400">{m.centsPer1kTokens === null ? "–" : `${m.centsPer1kTokens}¢`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <Workspaces id="ai-losing" title="Workspaces that cost more than they paid" empty="No workspace cost more in AI than it was charged in the last 30 days." rows={ai.losing} lead="Usually a free allowance, a bring-your-own-key mix-up or a price below the model's cost. Open the workspace to see who uses it." />
      <Workspaces id="ai-top" title="Workspaces charged most for AI" empty="No workspace was charged for AI in the last 30 days." rows={ai.topSpenders} />
      <Periods last={l} prev={ai.prev30} />
    </>
  );
}

function Workspaces({ id, title, rows, empty, lead }: { id: string; title: string; rows: AiWorkspaceRow[]; empty: string; lead?: string }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id={`${id}-heading`} className="text-base font-medium text-zinc-50">{title}</h2>
      {rows.length === 0 ? <p className="mt-2 text-sm text-zinc-400">{empty}</p> : (
        <>
          {lead && <p className="mt-1 text-sm text-zinc-400">{lead}</p>}
          <ul className="mt-3 divide-y divide-white/[0.06] text-sm">
            {rows.map((w) => (
              <li key={w.org} className="flex flex-wrap items-center gap-x-3 py-1.5">
                <a href={`/founder/workspaces/${encodeURIComponent(w.org)}`} className="text-zinc-100 hover:underline">{workspaceLabel(w.org)}</a>
                <span className="text-xs text-zinc-500">{w.calls.toLocaleString("en-US")} call{w.calls === 1 ? "" : "s"}</span>
                <span className="ml-auto tabular-nums text-zinc-300">charged {usd(w.billedCents)} · cost {usd(w.costCents)}</span>
                <span className={`w-24 text-right tabular-nums ${marginTone(w.marginPct)}`}>{w.lossCents > 0 ? `−${usd(w.lossCents)}` : margin(w.marginPct)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Periods({ last, prev }: { last: AiPeriod; prev: AiPeriod }) {
  const rows: Array<[string, (p: AiPeriod) => string]> = [["AI calls", (p) => p.calls.toLocaleString("en-US")], ["Charged", (p) => usd(p.billedCents)], ["Cost", (p) => usd(p.costCents)], ["Margin", (p) => margin(p.marginPct)], ["Workspaces using AI", (p) => String(p.workspaces)]];
  return (
    <section aria-labelledby="ai-periods-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="ai-periods-heading" className="text-base font-medium text-zinc-50">Last 30 days against the 30 before</h2>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead className="text-xs text-zinc-500"><tr><th scope="col" className="py-1 text-left font-normal">Measure</th><th scope="col" className="py-1 text-right font-normal">Last 30 days</th><th scope="col" className="py-1 text-right font-normal">30 days before</th></tr></thead>
        <tbody className="divide-y divide-white/[0.06]">{rows.map(([label, f]) => (
          <tr key={label}><th scope="row" className="py-1.5 text-left font-normal text-zinc-200">{label}</th><td className="py-1.5 text-right text-zinc-50">{f(last)}</td><td className="py-1.5 text-right text-zinc-400">{f(prev)}</td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}

function Stat({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return <div><dt className="text-xs text-zinc-500">{label}</dt><dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${warn ? "text-rose-200" : ""}`}>{value}</dd><dd className="text-[11px] text-zinc-500">{note}</dd></div>;
}
