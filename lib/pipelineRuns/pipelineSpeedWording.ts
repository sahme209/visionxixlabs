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

/** The GitHub Actions setting that stops replaced pull request runs; the default branch keeps every run. */
export const CONCURRENCY_SNIPPET = `concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}`;
