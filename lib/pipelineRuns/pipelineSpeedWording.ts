/** Pipeline speed wording shared by the cockpit card (the desktop app keeps its own copy). Pure. */

/** Minutes as people read them: "45s", "4.2 min", "38 min", "1h 12m"; "–" when unknown. */
export function formatSpeedMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (value < 1) return `${Math.round(value * 60)}s`;
  if (value < 90) return `${value.toFixed(value < 10 ? 1 : 0)} min`;
  return `${Math.floor(value / 60)}h ${Math.round(value % 60)}m`;
}

/** Runner time, which adds up across parallel jobs: "1,154 runner-min". */
export function formatRunnerMinutes(value: number): string {
  return `${Math.round(value).toLocaleString("en-US")} runner-min`;
}

/** How long the measured runs cover: "40 min", "2.5 hours", "18 hours". */
export function formatSpanHours(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} hours`;
}

interface GiveBack { recoverableRunnerMinutes?: number; recoverableRunnerMinutesPerDay: number; measuredSpanHours?: number | null }

/**
 * "X a day" only when the measured runs cover a day or more. A busy repository's newest runs can
 * cover a few hours: then the total for those hours, never scaled up to a day or spread over 7 days.
 */
export function formatGiveBack(s: GiveBack): string {
  const hours = s.measuredSpanHours;
  if (hours == null || hours >= 24 || s.recoverableRunnerMinutes == null) return `${formatRunnerMinutes(s.recoverableRunnerMinutesPerDay)} a day`;
  return `${formatRunnerMinutes(s.recoverableRunnerMinutes)} in the last ${formatSpanHours(hours)}`;
}

/** ", covering the last 2.5 hours" when the measured runs cover less than a day; empty otherwise. */
export const formatSpanNote = (s: { measuredSpanHours?: number | null }): string =>
  s.measuredSpanHours != null && s.measuredSpanHours < 24 ? `, covering the last ${formatSpanHours(s.measuredSpanHours)}` : "";

/** The GitHub Actions setting that stops replaced pull request runs; the default branch keeps every run. */
export const CONCURRENCY_SNIPPET = `concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}`;
