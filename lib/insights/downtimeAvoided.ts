/**
 * Downtime avoided (pure). A buyer's own expected-loss model, from their own numbers: their cost of an
 * hour of downtime, their measured time to recover and their measured change failure rate. Two things
 * count, and the arithmetic is shown for both:
 *
 * - Stopped changes: a governed change that a gate blocked and whose exact content was never applied
 *   later in the period. Valued at the change failure rate, because most blocked changes would not have
 *   failed; contract violations are valued the same way, conservatively.
 * - Contained regressions: a change halted at a stage that reached p% of the fleet. The other (100-p)%
 *   was never exposed, valued as that share of one outage.
 *
 * Refused deployments are only counted, never valued: they are usually deployed later once the gate
 * clears, so they were delayed, not avoided.
 */

export interface DowntimeInputs {
  costPerHour: number;
  /** Hours to recover from a change-caused outage (measured median, or the buyer's figure). */
  outageHours: number;
  outageHoursSource: "measured" | "supplied";
  /** Share of changes that cause a failure, 0..1 (measured, or the buyer's figure). */
  changeFailureRate: number;
  changeFailureRateSource: "measured" | "supplied";
  /** Blocked governed changes whose content never shipped later, by blocking reason. */
  stopped: ReadonlyArray<{ id: string; reason: string; target: string }>;
  /** Halted governed changes and the share of the fleet their stage reached. */
  contained: ReadonlyArray<{ id: string; target: string; blastRadiusPercent: number }>;
  /** Refused deployments by gate reason (counted, not valued). */
  refusedDeployments: Readonly<Record<string, number>>;
}

export interface DowntimeAvoided {
  kind: "v19.downtime_avoided";
  costPerHour: number;
  outageHours: number; outageHoursSource: "measured" | "supplied";
  changeFailureRate: number; changeFailureRateSource: "measured" | "supplied";
  stopped: { count: number; byReason: Record<string, number>; expectedOutagesAvoided: number; value: number; formula: string };
  contained: { count: number; fleetShareSpared: number; value: number; formula: string; items: Array<{ id: string; target: string; blastRadiusPercent: number; value: number }> };
  refusedDeployments: { count: number; byReason: Record<string, number>; note: string };
  total: number;
  disclaimer: string;
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function computeDowntimeAvoided(i: DowntimeInputs): DowntimeAvoided {
  const outageCost = i.costPerHour * i.outageHours;
  const byReason: Record<string, number> = {};
  for (const s of i.stopped) byReason[s.reason] = (byReason[s.reason] ?? 0) + 1;
  const expected = i.stopped.length * i.changeFailureRate;
  const stoppedValue = expected * outageCost;
  const items = i.contained.map((c) => {
    const spared = (100 - Math.max(0, Math.min(100, c.blastRadiusPercent))) / 100;
    return { id: c.id, target: c.target, blastRadiusPercent: c.blastRadiusPercent, spared, value: round(spared * outageCost) };
  });
  const spared = items.reduce((sum, c) => sum + c.spared, 0);
  const containedValue = items.reduce((sum, c) => sum + c.value, 0);
  const refusedCount = Object.values(i.refusedDeployments).reduce((a, b) => a + b, 0);
  return {
    kind: "v19.downtime_avoided",
    costPerHour: i.costPerHour,
    outageHours: round(i.outageHours), outageHoursSource: i.outageHoursSource,
    changeFailureRate: round(i.changeFailureRate, 4), changeFailureRateSource: i.changeFailureRateSource,
    stopped: { count: i.stopped.length, byReason, expectedOutagesAvoided: round(expected), value: round(stoppedValue), formula: `${i.stopped.length} stopped × ${round(i.changeFailureRate * 100, 1)}% change failure rate × ${round(i.outageHours)} h × ${money(i.costPerHour)}/h = ${money(stoppedValue)}` },
    contained: { count: items.length, fleetShareSpared: round(spared), value: round(containedValue), formula: `${round(spared)} outages' worth of fleet never exposed × ${round(i.outageHours)} h × ${money(i.costPerHour)}/h = ${money(containedValue)}`, items: items.map(({ spared: _s, ...rest }) => rest) },
    refusedDeployments: { count: refusedCount, byReason: { ...i.refusedDeployments }, note: "Refused deployments are usually deployed once the gate clears, so they are counted, not valued." },
    total: round(stoppedValue + containedValue),
    disclaimer: "An estimate from your own inputs and measured history, not a guarantee. A stopped change is valued at your change failure rate; a contained regression at the share of the fleet it never reached.",
  };
}

/** Median of positive durations, in hours, or null when there are none. */
export function medianHours(durationsMs: readonly number[]): number | null {
  const xs = durationsMs.filter((d) => d > 0).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  const ms = xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
  return ms / 3_600_000;
}
