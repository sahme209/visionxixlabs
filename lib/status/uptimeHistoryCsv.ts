/**
 * The 90-day uptime history on /status as a CSV, for a vendor review or an availability report.
 * Pure: it writes out exactly the daily bars the page draws (overall first, then each counted
 * component), so the file can never show better uptime than the page. An hour with no check is
 * "not checked", never "up", and today's row says how many of its hours have happened so far.
 */
import { DAY_STATE_LABEL, dayElapsedHours, type DayBar } from "./statusHistory";

export const UPTIME_HISTORY_CSV_PATH = "/status/history.csv";

export interface UptimeHistoryScope {
  /** "Overall" or the component's label as shown on /status. */
  readonly label: string;
  readonly bars: readonly DayBar[];
}

function cell(value: string | number): string {
  const text = String(value);
  // A leading =, +, - or @ would run as a formula in a spreadsheet, so it is quoted away.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Newest day first within each scope, so the most recent figures are at the top of each block. */
export function uptimeHistoryCsv(scopes: readonly UptimeHistoryScope[], now: Date): string {
  const header = ["Date (UTC)", "Scope", "Day status", "Hours elapsed", "Hours checked", "Hours checked and operational", "Hours not checked", "Incidents started"];
  const rows: (string | number)[][] = [];
  for (const scope of scopes) {
    for (const b of [...scope.bars].reverse()) {
      const elapsed = dayElapsedHours(b.date, now);
      rows.push([b.date, scope.label, DAY_STATE_LABEL[b.state], elapsed, b.checkedHours, b.operationalHours, Math.max(0, elapsed - b.checkedHours), b.incidentCount]);
    }
  }
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}
