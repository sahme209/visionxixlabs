"use client";
import { useMemo, useState } from "react";
import { ARR_GOAL_CENTS, REVENUE_MULTIPLE } from "@/lib/founder/growth";
import { HORIZON_MONTHS, SCENARIOS, requiredAcquisitionGrowth, runModel, type Drivers, type ModelMonth, type ScenarioId } from "@/lib/founder/growthModel";

const usd = (cents: number) => {
  const d = cents / 100;
  if (d >= 1e9) return `$${(d / 1e9).toFixed(d >= 1e10 ? 0 : 1)}B`;
  if (d >= 1e6) return `$${(d / 1e6).toFixed(d >= 1e7 ? 0 : 1)}M`;
  if (d >= 1e4) return `$${Math.round(d / 1e3)}k`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(d);
};
const monthText = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const fromNow = (i: number) => (i === 0 ? "now" : i < 12 ? `${i} mo` : `${(i / 12).toFixed(i % 12 === 0 ? 0 : 1)} yr`);
const pct = (f: number) => `${Math.round(f * 1000) / 10}%`;

type Field = { key: keyof Drivers; label: string; kind: "money" | "count" | "pct"; step: number; help: string };
const FIELDS: Field[] = [
  { key: "startMrrCents", label: "Recurring revenue now, a month", kind: "money", step: 100, help: "Active plans at list price plus the last 30 days collected" },
  { key: "startCustomers", label: "Paying customers now", kind: "count", step: 1, help: "Workspaces on an active paid plan" },
  { key: "newPerMonth", label: "New paying customers next month", kind: "count", step: 1, help: "Average first-time payers over the last 3 months" },
  { key: "acquisitionGrowth", label: "Growth in new customers, a month", kind: "pct", step: 0.5, help: "How much faster you win customers each month" },
  { key: "arpaCents", label: "Revenue per new customer, a month", kind: "money", step: 1, help: "What an average new customer pays each month" },
  { key: "churn", label: "Customers lost, a month", kind: "pct", step: 0.5, help: "Share of customers and their revenue that leave" },
  { key: "expansion", label: "Growth from customers who stay, a month", kind: "pct", step: 0.25, help: "More seats and more usage from existing customers" },
];

const toInput = (f: Field, v: number) => (f.kind === "money" ? Math.round(v) / 100 : f.kind === "pct" ? Math.round(v * 1000) / 10 : Math.round(v * 10) / 10);
const fromInput = (f: Field, v: number) => (f.kind === "money" ? Math.round(v * 100) : f.kind === "pct" ? v / 100 : v);

/** Drag the drivers and see when each milestone on the way to a $2B company lands. */
export function GrowthModel({ recorded, assumed, now }: { recorded: Drivers; assumed: Array<keyof Drivers>; now: string }) {
  const start = useMemo(() => new Date(now), [now]);
  const [drivers, setDrivers] = useState<Drivers>(recorded);
  const [scenario, setScenario] = useState<ScenarioId>("records");
  const [targetYear, setTargetYear] = useState(start.getUTCFullYear() + 7);
  const result = useMemo(() => runModel(drivers, start), [drivers, start]);
  const targetMonths = Math.max(1, (targetYear - start.getUTCFullYear()) * 12 + (11 - start.getUTCMonth()));
  const needed = useMemo(() => requiredAcquisitionGrowth(drivers, start, targetMonths), [drivers, start, targetMonths]);
  const goal = result.milestones.at(-1)!;
  const at = (i: number) => result.months[Math.min(i, result.months.length - 1)];

  const pick = (id: ScenarioId) => {
    setScenario(id);
    setDrivers(id === "records" ? recorded : { ...drivers, ...(({ acquisitionGrowth, churn, expansion }) => ({ acquisitionGrowth, churn, expansion }))(SCENARIOS[id]) });
  };

  return (
    <div className="space-y-5">
      <div role="radiogroup" aria-label="Scenario" className="flex flex-wrap gap-1.5">
        {(["records", "steady", "strong", "top"] as const).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={scenario === id} onClick={() => pick(id)}
            className={`rounded-full border px-3 py-1 text-xs transition ${scenario === id ? "border-sky-300/50 bg-sky-300/10 text-sky-100" : "border-white/10 text-zinc-400 hover:text-white"}`}>
            {id === "records" ? "From your records" : SCENARIOS[id].label}
          </button>
        ))}
        <span className="self-center pl-1 text-[11px] text-zinc-500">{scenario === "records" ? "Starts from today's recorded revenue and customers" : SCENARIOS[scenario].note}</span>
      </div>

      <dl className="grid gap-px overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.06] sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Annual run-rate in 12 months" value={usd(at(12).arrCents)} sub={`${at(12).customers.toLocaleString("en-US")} paying customers`} />
        <Stat label="Annual run-rate in 3 years" value={usd(at(36).arrCents)} sub={`${at(36).customers.toLocaleString("en-US")} paying customers`} />
        <Stat label="$100M a year (the $2B goal)" value={goal.month ? monthText(goal.month) : "Not within 10 years"} sub={goal.index !== null ? `${fromNow(goal.index)} from now · ${usd(result.goalValuationCents)} at ${REVENUE_MULTIPLE}×` : "Change a driver to bring it inside the window"} tone={goal.month ? "good" : "warn"} />
        <Stat label="Revenue kept after a year" value={pct(result.netRevenueRetention)} sub={result.netRevenueRetention >= 1 ? "Existing customers grow on their own" : "Existing customers shrink without new sales"} tone={result.netRevenueRetention >= 1 ? "good" : "warn"} />
      </dl>

      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <section aria-labelledby="curve-heading" className="rounded-2xl border border-white/[0.08] bg-[#0d0d10] p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="curve-heading" className="text-sm font-medium text-zinc-100">Annual run-rate, next 10 years</h2>
            <p className="text-[11px] text-zinc-500">Log scale: each line is 10× the one below</p>
          </div>
          <Curve months={result.months} />
          <ol className="mt-4 grid gap-2 sm:grid-cols-4">{result.milestones.map((m) => (
            <li key={m.arrCents} className={`rounded-xl border px-3 py-2.5 ${m.month ? "border-white/10 bg-white/[0.02]" : "border-dashed border-white/10"}`}>
              <p className="text-[11px] text-zinc-500">{usd(m.arrCents)} a year</p>
              <p className="mt-0.5 text-sm tabular-nums text-zinc-100">{m.month ? (m.index === 0 ? "Reached" : monthText(m.month)) : "Beyond 10 years"}</p>
              {m.index !== null && m.index > 0 && <p className="text-[11px] text-zinc-500">{fromNow(m.index)} · {at(m.index).customers.toLocaleString("en-US")} customers</p>}
            </li>
          ))}</ol>
        </section>

        <section aria-labelledby="drivers-heading" className="rounded-2xl border border-white/[0.08] bg-[#0d0d10] p-5">
          <div className="flex items-baseline justify-between">
            <h2 id="drivers-heading" className="text-sm font-medium text-zinc-100">Drivers</h2>
            <button type="button" onClick={() => pick("records")} className="text-[11px] text-zinc-400 underline underline-offset-4 hover:text-white">Reset</button>
          </div>
          <div className="mt-3 space-y-3">{FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="flex items-baseline justify-between gap-2 text-xs text-zinc-300">{f.label}{assumed.includes(f.key) && scenario === "records" && <span className="rounded bg-amber-300/10 px-1.5 text-[10px] text-amber-200">assumed</span>}</span>
              <span className="mt-1 flex items-center rounded-lg border border-white/10 bg-black/30 focus-within:border-sky-300/50">
                {f.kind === "money" && <span className="pl-2.5 text-xs text-zinc-500">$</span>}
                <input type="number" inputMode="decimal" step={f.step} min={f.kind === "pct" && f.key === "acquisitionGrowth" ? -50 : 0}
                  value={toInput(f, drivers[f.key])}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { setScenario("records"); setDrivers({ ...drivers, [f.key]: fromInput(f, v) }); } }}
                  className="w-full bg-transparent px-2.5 py-1.5 text-sm tabular-nums text-zinc-100 outline-none" />
                {f.kind === "pct" && <span className="pr-2.5 text-xs text-zinc-500">%</span>}
              </span>
              <span className="mt-0.5 block text-[10px] text-zinc-500">{f.help}</span>
            </label>
          ))}</div>
        </section>
      </div>

      <section aria-labelledby="need-heading" className="rounded-2xl border border-sky-300/15 bg-gradient-to-br from-sky-400/[0.06] to-transparent p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="need-heading" className="text-sm font-medium text-zinc-100">What reaching $100M a year takes</h2>
          <label className="flex items-center gap-2 text-xs text-zinc-400">By the end of
            <select value={targetYear} onChange={(e) => setTargetYear(Number(e.target.value))} className="rounded-md border border-white/10 bg-black/40 px-2 py-0.5 text-sm text-zinc-100">
              {Array.from({ length: 10 }, (_, i) => start.getUTCFullYear() + 1 + i).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        </div>
        <p className="mt-2 text-sm text-zinc-300">
          {needed === null
            ? <>Even doubling new customers every month would not get there with this price and churn. Raise revenue per customer or cut churn first.</>
            : needed === 0
              ? <>The current drivers already get there with flat customer acquisition.</>
              : <>New paying customers have to grow <span className="font-semibold text-white">{pct(needed)} a month</span>, against {pct(drivers.acquisitionGrowth)} in this model{needed > drivers.acquisitionGrowth ? `, a gap of ${pct(needed - drivers.acquisitionGrowth)}` : ", so the model is already ahead of it"}.</>}
        </p>
        <p className="mt-1 text-xs text-zinc-400">At the end of the model each customer pays about {usd(result.months.at(-1)!.customers > 0 ? result.months.at(-1)!.mrrCents / result.months.at(-1)!.customers : drivers.arpaCents)} a month, so the goal means about {result.customersAtGoal?.toLocaleString("en-US") ?? "—"} paying customers. Raising price moves every date on this page.</p>
      </section>

      <p className="text-[11px] text-zinc-500">A steering model, not a forecast: it assumes each driver holds for ten years. The value at the goal uses the {REVENUE_MULTIPLE}× revenue rule of thumb behind the $2B target ({usd(ARR_GOAL_CENTS)} a year × {REVENUE_MULTIPLE}).</p>
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "good" | "warn" }) {
  return (
    <div className="bg-[#0d0d10] px-4 py-3.5">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className={`mt-1 text-xl font-semibold tabular-nums tracking-tight ${tone === "warn" ? "text-amber-100" : tone === "good" ? "text-zinc-50" : "text-zinc-50"}`}>{value}</dd>
      <dd className="mt-0.5 text-[11px] text-zinc-500">{sub}</dd>
    </div>
  );
}

/** Log-scale run-rate curve with the milestone lines; labelled for assistive tech. */
function Curve({ months }: { months: ModelMonth[] }) {
  const w = 640, h = 220, padL = 44, padB = 18;
  const lo = 1e5, hi = 1e12; // $1k to $10B a year, in cents
  const y = (c: number) => { const v = Math.log10(Math.min(hi, Math.max(lo, c))); return (h - padB) - ((v - 5) / 7) * (h - padB - 6); };
  const x = (i: number) => padL + (i / HORIZON_MONTHS) * (w - padL - 6);
  const pts = months.map((m) => `${x(m.index).toFixed(1)},${y(m.arrCents).toFixed(1)}`).join(" ");
  const lines = [1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12];
  const goal = ARR_GOAL_CENTS;
  const yearly = months.filter((m) => m.index % 12 === 0);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 w-full" role="img" aria-label={`Annual run-rate by year: ${yearly.map((m) => `${m.month.slice(0, 4)} ${usd(m.arrCents)}`).join(", ")}`}>
      <defs><linearGradient id="gm-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="rgb(125 211 252)" stopOpacity="0.25" /><stop offset="100%" stopColor="rgb(125 211 252)" stopOpacity="0" /></linearGradient></defs>
      {lines.map((c) => <g key={c}><line x1={padL} x2={w - 6} y1={y(c)} y2={y(c)} className="stroke-white/[0.06]" /><text x={padL - 6} y={y(c) + 3} textAnchor="end" className="fill-zinc-600 text-[9px]">{usd(c)}</text></g>)}
      <line x1={padL} x2={w - 6} y1={y(goal)} y2={y(goal)} strokeDasharray="4 4" className="stroke-emerald-300/60" />
      <text x={w - 8} y={y(goal) - 4} textAnchor="end" className="fill-emerald-300 text-[9px]">$100M a year · $2B</text>
      {Array.from({ length: 11 }, (_, i) => i * 12).map((i) => <text key={i} x={x(i)} y={h - 4} textAnchor="middle" className="fill-zinc-600 text-[9px]">{i === 0 ? "Now" : `+${i / 12}y`}</text>)}
      {months.length > 1 && <polygon points={`${x(0)},${h - padB} ${pts} ${x(months.at(-1)!.index)},${h - padB}`} fill="url(#gm-fill)" />}
      <polyline points={pts} fill="none" strokeWidth={2} className="stroke-sky-300" />
      <circle cx={x(0)} cy={y(months[0].arrCents)} r={3.5} className="fill-white" />
    </svg>
  );
}
