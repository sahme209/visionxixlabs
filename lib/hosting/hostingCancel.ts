/**
 * V19 Hosting: cancel a deploy that is still in progress. Pure rules (no I/O).
 *
 * A rollout can be cancelled while it is queued, building, downloading its image or starting. V19 marks it
 * cancelled at once, so it is never sent to a server again and a late "healthy" report can no longer move it
 * (cancelled is terminal). The server stops it at its next step: agent 0.21.0 asks after the build, after the
 * image download and after the health check, before any traffic moves. A build already running finishes first
 * (it is not interrupted), and nothing it built is started. Older agents finish the rollout; V19 then keeps
 * the previous version as current and the agent puts it back.
 */
import type { RolloutStatus } from "./hostingKernel";

export type CancelRefusal = "not_in_progress";

const CANCELLABLE: readonly RolloutStatus[] = ["pending", "building", "pulling", "starting"];

/** Null when the rollout may be cancelled now. Only rollouts in flight; a live gradual rollout is rolled back instead. */
export function cancelRefusal(row: { status: string }): CancelRefusal | null {
  return CANCELLABLE.includes(row.status as RolloutStatus) ? null : "not_in_progress";
}

/** The reason stored on the rollout and shown on its card. `who` is a display name, never an email address. */
export function cancelReason(who: string | null, note?: string | null): string {
  const name = who && who.trim() && !who.includes("@") ? who.trim().slice(0, 80) : null;
  const by = name ? `Cancelled by ${name}` : "Cancelled by a member";
  const why = typeof note === "string" ? note.trim().replace(/\s+/g, " ").slice(0, 200) : "";
  return why ? `${by}: ${why}` : `${by}.`;
}

/** One sentence on what happens next, from the step the rollout was at when it was cancelled. */
export function cancelEffect(status: string): string {
  if (status === "pending") return "It had not started on the server, so nothing ran. The previous version keeps serving.";
  if (status === "building") return "The server stops it once the build that is running finishes; nothing it built starts. The previous version keeps serving.";
  return "The server stops it before it takes any traffic. The previous version keeps serving.";
}

/** Of the rollouts an agent asked about, the ones V19 has cancelled (so the agent stops them). */
export function cancelledAmong(asked: readonly string[], rows: readonly { id: string; status: string }[]): string[] {
  const set = new Set(asked);
  return rows.filter((r) => set.has(r.id) && r.status === "cancelled").map((r) => r.id);
}

/** Reads the agent's `check` list: rollout ids only, at most 20. */
export function parseCheckList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x)))].slice(0, 20);
}
