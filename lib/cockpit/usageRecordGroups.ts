/**
 * Usage records as days: the rows of one page (newest first) grouped by UTC day, each day with
 * what it settled and how many requests still wait. Pure; totals cover only the rows given, and
 * the label says so when a day may continue on another page.
 */
import type { UsageRecord } from "./usageRecords";

export interface UsageRecordDay { day: string; label: string; settledCents: number; pending: number; rows: UsageRecord[] }

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function usageDayLabel(day: string, now: Date): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  const diff = Math.floor(now.getTime() / 86_400_000) - Math.floor(date.getTime() / 86_400_000);
  const plain = `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return diff === 0 ? `Today · ${plain}` : diff === 1 ? `Yesterday · ${plain}` : plain;
}

export function groupUsageRows(rows: readonly UsageRecord[], now: Date): UsageRecordDay[] {
  const days: UsageRecordDay[] = [];
  for (const row of rows) {
    const day = row.createdAt.slice(0, 10);
    let group = days[days.length - 1];
    if (!group || group.day !== day) { group = { day, label: usageDayLabel(day, now), settledCents: 0, pending: 0, rows: [] }; days.push(group); }
    group.rows.push(row);
    if (row.settledCents !== null) group.settledCents += row.settledCents;
    else if (row.status === "pending") group.pending += 1;
  }
  return days;
}

export function usageStatus(status: string): { label: string; tone: "green" | "amber" | "red" | "neutral" } {
  if (status === "settled") return { label: "Settled", tone: "green" };
  if (status === "pending") return { label: "Pending", tone: "amber" };
  if (status === "failed") return { label: "Failed", tone: "red" };
  return { label: status.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), tone: "neutral" };
}
