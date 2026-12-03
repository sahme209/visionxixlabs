import type { TrendSeries } from "@/lib/founder/trends";

/** Weekly bars with the forecast drawn as a dashed line after them. Labelled for assistive tech. */
function Spark({ s }: { s: TrendSeries }) {
  const all = [...s.weeks.map((w) => w.value), ...s.forecast.map((w) => w.value)];
  const max = Math.max(1, ...all);
  const n = all.length, w = 240, h = 56, gap = 2, bw = (w - gap * (n - 1)) / n;
  const y = (v: number) => h - (v / max) * (h - 4);
  const fx = (i: number) => (s.weeks.length + i) * (bw + gap) + bw / 2;
  const startX = (s.weeks.length - 1) * (bw + gap) + bw / 2;
  const lastActual = s.weeks[s.weeks.length - 1]?.value ?? 0;
  const path = s.forecast.length ? `M${startX},${y(lastActual)} ${s.forecast.map((p, i) => `L${fx(i)},${y(p.value)}`).join(" ")}` : "";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 h-14 w-full" role="img" aria-label={`${s.label}: ${s.weeks.map((x) => x.value).join(", ")} per week over the last ${s.weeks.length} weeks${s.forecast.length ? `; trend line continues for ${s.forecast.length} weeks` : ""}`}>
      {s.weeks.map((p, i) => <rect key={p.week} x={i * (bw + gap)} y={y(p.value)} width={bw} height={Math.max(0, h - y(p.value))} rx={1.5} className="fill-zinc-300/70"><title>{`Week of ${p.week}: ${p.value}`}</title></rect>)}
      {path && <path d={path} fill="none" strokeWidth={1.5} strokeDasharray="3 3" className="stroke-emerald-300" />}
    </svg>
  );
}

export function TrendCards({ series }: { series: readonly TrendSeries[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {series.map((s) => (
        <div key={s.key} className="rounded-xl border border-white/8 bg-white/[0.02] p-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-xs text-zinc-400">{s.label}, per week</p>
            <p className={`text-xs tabular-nums ${s.changePct === null ? "text-zinc-500" : s.changePct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{s.changePct === null ? "New" : `${s.changePct >= 0 ? "+" : ""}${s.changePct}%`}</p>
          </div>
          <p className="mt-1 text-2xl font-medium tabular-nums tracking-tight">{s.last4}<span className="ml-1 text-xs font-normal text-zinc-500">last 4 weeks · {s.prev4} before</span></p>
          <Spark s={s} />
          <p className="mt-2 text-xs text-zinc-400">{s.forecastTotal === null ? "Too little history for a trend line yet." : `At the current trend, about ${s.forecastTotal} in the next ${s.forecast.length} weeks.`}</p>
        </div>
      ))}
    </div>
  );
}
