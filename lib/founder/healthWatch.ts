/**
 * Daily customer health watch (pure). Once a day the ops watchdog keeps a snapshot of every paying
 * workspace's health band and tells the founder, in one email, when a paying customer slips to
 * "At risk" (with the reasons), or comes back. The first snapshot is a baseline and alerts nothing.
 */
import { HEALTH_LABEL, type HealthBand, type WorkspaceHealth } from "./operations";
import { workspaceLabel } from "./business";

export const HEALTH_SNAPSHOT_ACTION = "customer_health_snapshot";
export const HEALTH_WATCH_INTERVAL_MS = 20 * 3_600_000;
/** Most workspaces a snapshot keeps; a paying base past this is truncated (lowest score first kept). */
export const HEALTH_SNAPSHOT_MAX = 2_000;

export type HealthSnapshot = Record<string, HealthBand>;
const BANDS = new Set<string>(Object.keys(HEALTH_LABEL));

export function readHealthSnapshot(raw: unknown): HealthSnapshot | null {
  const bands = raw && typeof raw === "object" ? (raw as { bands?: unknown }).bands : null;
  if (!bands || typeof bands !== "object" || Array.isArray(bands)) return null;
  return Object.fromEntries(Object.entries(bands as Record<string, unknown>).filter(([, v]) => typeof v === "string" && BANDS.has(v))) as HealthSnapshot;
}

/** Paying workspaces only, lowest score first when the cap applies. */
export function snapshotOf(rows: readonly WorkspaceHealth[]): HealthSnapshot {
  const paying = rows.filter((r) => r.paying).sort((a, b) => a.score - b.score || a.organizationId.localeCompare(b.organizationId)).slice(0, HEALTH_SNAPSHOT_MAX);
  return Object.fromEntries(paying.map((r) => [r.organizationId, r.band]));
}

export function healthWatchDue(lastAt: Date | null, now: Date): boolean {
  return !lastAt || now.getTime() - lastAt.getTime() >= HEALTH_WATCH_INTERVAL_MS;
}

export interface HealthChanges {
  newlyAtRisk: WorkspaceHealth[];
  /** Paying workspaces that were at risk in the last snapshot and no longer are (or stopped paying). */
  recovered: Array<{ organizationId: string; band: HealthBand | "not_paying" }>;
  payingAtRisk: number;
  baseline: boolean;
}

export function healthChanges(previous: HealthSnapshot | null, rows: readonly WorkspaceHealth[]): HealthChanges {
  const now = snapshotOf(rows);
  const payingAtRisk = Object.values(now).filter((b) => b === "at_risk").length;
  if (!previous) return { newlyAtRisk: [], recovered: [], payingAtRisk, baseline: true };
  const byId = new Map(rows.map((r) => [r.organizationId, r]));
  const newlyAtRisk = Object.entries(now)
    .filter(([id, band]) => band === "at_risk" && previous[id] !== "at_risk")
    .map(([id]) => byId.get(id)!)
    .sort((a, b) => a.score - b.score || a.organizationId.localeCompare(b.organizationId));
  const recovered = Object.entries(previous)
    .filter(([id, band]) => band === "at_risk" && now[id] !== "at_risk")
    .map(([id]) => ({ organizationId: id, band: (now[id] ?? "not_paying") as HealthBand | "not_paying" }))
    .sort((a, b) => a.organizationId.localeCompare(b.organizationId));
  return { newlyAtRisk, recovered, payingAtRisk, baseline: false };
}

/** The founder email; null when nothing slipped (recoveries alone wait for the weekly report). */
export function healthAlert(c: HealthChanges): { subject: string; text: string } | null {
  if (!c.newlyAtRisk.length) return null;
  const n = c.newlyAtRisk.length;
  const lines = [
    `${n} paying customer${n === 1 ? "" : "s"} slipped to "At risk" since yesterday. Nothing was changed or sent to them.`,
    "",
    ...c.newlyAtRisk.slice(0, 20).map((w) => `- ${workspaceLabel(w.organizationId)} (${w.tier ?? "paid"} plan, score ${w.score}): ${w.reasons.join("; ") || "several small signs"}. https://visionxixlabs.com/founder/workspaces/${encodeURIComponent(w.organizationId)}`),
  ];
  if (n > 20) lines.push(`- and ${n - 20} more on the Workspaces page.`);
  if (c.recovered.length) lines.push("", `Back from "At risk": ${c.recovered.map((r) => workspaceLabel(r.organizationId)).join(", ")}.`);
  lines.push("", `Paying customers at risk now: ${c.payingAtRisk}. All of them: https://visionxixlabs.com/founder/workspaces?filter=at_risk`);
  return { subject: `[V19 customers] ${n} paying customer${n === 1 ? "" : "s"} now at risk`, text: lines.join("\n") };
}
