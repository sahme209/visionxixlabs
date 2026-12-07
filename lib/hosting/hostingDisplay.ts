/** Display helpers for V19 Hosting. Pure; safe in the browser (no Node imports). */
/** An SVG path for a small line chart: values (oldest first) scaled into width x height, highest at the top. */
export function sparklinePath(values: number[], width: number, height: number, max?: number): string {
  const v = values.filter((n) => Number.isFinite(n));
  if (v.length === 0) return "";
  const top = Math.max(max ?? Math.max(...v), 1e-9);
  const step = v.length > 1 ? width / (v.length - 1) : 0;
  return v.map((n, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(height - (Math.min(n, top) / top) * height).toFixed(1)}`).join(" ");
}

/** Human duration between two times, e.g. "1m 12s". */
export function durationLabel(from: Date | string | null, to: Date | string | null): string | null {
  if (!from || !to) return null;
  const ms = new Date(to).getTime() - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export type TrackOutcome = "live" | "replaced" | "failed" | "rolled_back" | "rolling" | "working";
export interface TrackInput { id: string; createdAt: string | Date; status: string; current: boolean; canaryState?: string | null }
export interface TrackMark { id: string; outcome: TrackOutcome; at: number; x: number }

const WORKING = new Set(["pending", "building", "pulling", "starting"]);

/** What one release on an environment's track is now: the live one, a running gradual rollout, replaced, failed or rolled back. */
export function trackOutcome(r: TrackInput): TrackOutcome {
  if (WORKING.has(r.status)) return "working";
  if (r.status === "failed") return "failed";
  if (r.canaryState === "rolled_back") return "rolled_back";
  if (r.canaryState === "running" && r.status === "healthy") return "rolling";
  if (r.current) return "live";
  return "replaced";
}

/**
 * Places an environment's recent releases on a line from the oldest shown to now (x from 0 to 100). Marks closer
 * than `minGap` are pushed apart so each stays clickable; the order in time is always kept.
 */
export function releaseTrack(releases: TrackInput[], now: number, limit = 16, minGap = 4): { marks: TrackMark[]; from: number | null } {
  const recent = releases.map((r) => ({ ...r, t: new Date(r.createdAt).getTime() })).filter((r) => Number.isFinite(r.t))
    .sort((a, b) => b.t - a.t).slice(0, limit).reverse();
  if (!recent.length) return { marks: [], from: null };
  const from = recent[0].t;
  const span = Math.max(now - from, 1);
  const marks = recent.map((r) => ({ id: r.id, outcome: trackOutcome(r), at: r.t, x: Math.min(100, Math.max(0, ((r.t - from) / span) * 100)) }));
  // Keep marks apart, then pull them back from the right edge if spacing pushed them past it.
  for (let i = 1; i < marks.length; i++) if (marks[i].x - marks[i - 1].x < minGap) marks[i].x = marks[i - 1].x + minGap;
  const over = marks[marks.length - 1].x - 100;
  if (over > 0) {
    marks[marks.length - 1].x = 100;
    for (let i = marks.length - 2; i >= 0; i--) if (marks[i + 1].x - marks[i].x < minGap) marks[i].x = Math.max(0, marks[i + 1].x - minGap);
  }
  return { marks: marks.map((m) => ({ ...m, x: Math.round(m.x * 10) / 10 })), from };
}

/**
 * Instant rollback: which earlier releases of an environment can run again. A release qualifies when its run finished
 * successfully, it served (healthy or later replaced), it isn't what serves now or the gradual rollout under way, a
 * gradual rollout didn't take it back, and it is a different commit from what serves now.
 */
export interface RollbackCandidate { id: string; environmentId: string | null; status: string; commitSha: string; executionId: string | null; executionConclusion: string | null; createdAt: string | Date; canary?: { state: string } | null }
export function canRollBackTo(r: RollbackCandidate, env: { currentId: string | null; currentSha: string | null; canaryId: string | null }): boolean {
  return Boolean(r.executionId) && r.id !== env.currentId && r.id !== env.canaryId && r.canary?.state !== "rolled_back"
    && r.commitSha !== env.currentSha && (r.status === "superseded" || r.status === "healthy") && r.executionConclusion === "success";
}
/** The newest release of the environment that can run again: what "Undo" on the environment card goes back to. */
export function previousGoodRelease<T extends RollbackCandidate>(releases: T[], env: { environmentId: string; currentId: string | null; currentSha: string | null; canaryId: string | null }): T | null {
  return releases
    .filter((r) => r.environmentId === env.environmentId && canRollBackTo(r, env))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? null;
}
