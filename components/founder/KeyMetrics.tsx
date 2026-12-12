import type { SaasMetric, SaasMetrics } from "@/lib/founder/saasMetrics";

const LABEL = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const monthName = (m: string) => LABEL.format(new Date(`${m}-01T00:00:00Z`));
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents >= 100_000 ? 0 : 2 }).format(cents / 100);

export function formatMetric(m: Pick<SaasMetric, "unit">, v: number): string {
  if (m.unit === "money") return usd(v);
  if (m.unit === "percent") return `${Math.round(v * 1000) / 10}%`;
  if (m.unit === "ratio") return `${v}`;
  return String(v);
}

function Change({ m }: { m: SaasMetric }) {
  if (m.value === null || m.previous === null) return null;
  if (m.value === m.previous) return <p className="mt-1 text-xs text-zinc-500">Same as the month before</p>;
  const better = (m.value > m.previous) === (m.direction === "up_good");
  return <p className={`mt-1 text-xs ${better ? "text-emerald-300" : "text-rose-300"}`}>{m.value > m.previous ? "Up" : "Down"} from {formatMetric(m, m.previous)}</p>;
}

/** Key SaaS numbers, each with what it means. Read-only. */
export function KeyMetrics({ data }: { data: SaasMetrics }) {
  const lead = data.metrics.slice(0, 4), rates = data.metrics.slice(4);
  return (
    <section aria-labelledby="key-metrics-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="key-metrics-heading" className="text-base font-medium text-zinc-50">Key numbers</h2>
      <p className="mt-1 max-w-3xl text-sm text-zinc-400">For {monthName(data.month)}, the last full month. Rates are averaged over {monthName(data.rateMonths[0])} to {monthName(data.rateMonths.at(-1)!)}. Built from money workspaces paid, not contracted subscriptions.</p>
      <dl className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {lead.map((m) => <Card key={m.key} m={m} big />)}
      </dl>
      <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-white/[0.06] pt-4 lg:grid-cols-3">
        {rates.map((m) => <Card key={m.key} m={m} />)}
      </dl>
    </section>
  );
}

function Card({ m, big }: { m: SaasMetric; big?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{m.label}</dt>
      <dd className={`mt-0.5 font-semibold tabular-nums text-zinc-50 ${big ? "text-2xl" : "text-xl"}`}>{m.value === null ? <span className="text-base font-normal text-zinc-400">Not known yet</span> : formatMetric(m, m.value)}</dd>
      {m.value !== null && m.previous !== null && <dd><Change m={m} /></dd>}
      <dd className="mt-1 text-xs leading-relaxed text-zinc-500">{m.missing ?? m.definition}</dd>
    </div>
  );
}
