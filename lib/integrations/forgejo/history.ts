import type { CodeBranch, CodeStatus } from "./forgejoCodeClient";

/** Pure helpers for V19 Code history pages: check roll-ups, day groups and branch ordering. */

export type RollupState = "success" | "failure" | "pending" | "none";

/** One state for a commit's checks: any failure or error wins, then anything still running, then success. */
export function rollupState(statuses: CodeStatus[]): RollupState {
  if (statuses.length === 0) return "none";
  const states = statuses.map((status) => status.state.toLowerCase());
  if (states.some((state) => state === "failure" || state === "error")) return "failure";
  if (states.some((state) => state === "pending" || state === "running" || state === "queued")) return "pending";
  if (states.every((state) => state === "success" || state === "skipped" || state === "warning")) return "success";
  return "pending";
}

/** Groups items by UTC calendar day of `date(item)`, newest day first, keeping order inside a day. Undated items go last. */
export function groupByDay<T>(items: T[], date: (item: T) => string | null): Array<{ day: string | null; items: T[] }> {
  const groups: Array<{ day: string | null; items: T[] }> = [];
  for (const item of items) {
    const raw = date(item);
    const parsed = raw ? new Date(raw) : null;
    const day = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

/** "Commits on Dec 4, 2026" style heading for a YYYY-MM-DD day. */
export function dayHeading(day: string | null): string {
  if (!day) return "Undated";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export interface BranchRow extends CodeBranch {
  isDefault: boolean;
  ahead: number | null;
  behind: number | null;
  pull: { number: number; title: string; state: "open" } | null;
}

/** Default branch first, then the most recently updated; branches with no date last. */
export function sortBranches(rows: BranchRow[]): BranchRow[] {
  const time = (row: BranchRow) => (row.updatedAt ? Date.parse(row.updatedAt) || 0 : 0);
  return [...rows].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || time(b) - time(a) || a.name.localeCompare(b.name));
}

/** Why a branch can't be deleted from V19, or null when it can. */
export function branchDeleteBlock(row: Pick<BranchRow, "isDefault" | "protected" | "pull">): "default_branch" | "branch_protected" | "branch_has_open_pull" | null {
  if (row.isDefault) return "default_branch";
  if (row.protected) return "branch_protected";
  if (row.pull) return "branch_has_open_pull";
  return null;
}
