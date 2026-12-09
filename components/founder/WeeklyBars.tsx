/**
 * Eight tiny bars, one per week, oldest first, scaled to the series' own busiest week. `unit` names
 * what each bar counts ("workspace" or "use") for the accessible label and each bar's title.
 */
export function WeeklyBars({ weekly, unit, className = "hidden sm:flex" }: { weekly: number[]; unit: "workspace" | "use"; className?: string }) {
  if (weekly.length === 0) return null;
  const max = Math.max(1, ...weekly);
  return (
    <span role="img" aria-label={`${unit === "workspace" ? "Workspaces" : "Uses"} per week, last ${weekly.length} weeks, oldest first: ${weekly.join(", ")}`} className={`h-4 w-16 shrink-0 items-end gap-[2px] ${className}`}>
      {weekly.map((n, i) => (
        <span key={i} title={`${n} ${unit}${n === 1 ? "" : "s"}`} className={`flex-1 rounded-sm ${n === 0 ? "bg-white/[0.08]" : "bg-sky-300/70"}`} style={{ height: `${n === 0 ? 2 : Math.max(3, Math.round((n / max) * 16))}px` }} />
      ))}
    </span>
  );
}
