/**
 * V19 Hosting background workers: an app that runs without a web address, like Render's background workers and
 * Railway's services without a domain (queue consumers, bots, schedulers that keep a connection open). Pure
 * rules, safe in the browser; saved by hostingRoutingStore.ts, sent to the server by hostingStore.ts, run by the
 * agent (deploy/hosting/agent.mjs, 0.27.0).
 *
 * - A worker gets no address: no server address, no custom domains, no routing, nothing reaches it from outside.
 * - A release is healthy once its copies keep running for 15 seconds without exiting or restarting (there is no
 *   page to ask). Afterwards the server checks that every copy is still running, and restarts as usual.
 * - Several copies are fine (they share the work); variables, secrets, databases, the disk and jobs work as for
 *   any app.
 * - Previews need an address, so a worker has none: pull request and branch previews are skipped.
 * - Gradual rollouts split traffic, so a worker deploys all at once.
 * The setting lives in the app's routing JSON (`routing.worker = { since, by }`).
 */

export interface Worker { since: string }

export type WorkerError = "worker_invalid" | "worker_has_domains" | "worker_previews_on" | "worker_branch_previews_on" | "worker_no_gradual_rollouts" | "worker_canary_running";

/** What was saved, or null when the app serves web traffic. */
export function workerOf(routing: unknown): Worker | null {
  const r = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>).worker : null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const since = new Date(String((r as Record<string, unknown>).since ?? ""));
  return Number.isNaN(since.getTime()) ? null : { since: since.toISOString() };
}

export interface WorkerBlockers { domains: number; previewsEnabled: boolean; branchPreviews: boolean; gradualRollouts: boolean; canaryRunning: boolean }

/** A form's input `{ on }`. Turning it on is refused while anything still needs an address or splits traffic. */
export function validateWorker(raw: unknown, blockers: WorkerBlockers): { ok: true; on: boolean } | { ok: false; error: WorkerError } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o || typeof o.on !== "boolean") return { ok: false, error: "worker_invalid" };
  if (!o.on) return { ok: true, on: false };
  if (blockers.domains > 0) return { ok: false, error: "worker_has_domains" };
  if (blockers.previewsEnabled) return { ok: false, error: "worker_previews_on" };
  if (blockers.branchPreviews) return { ok: false, error: "worker_branch_previews_on" };
  if (blockers.gradualRollouts) return { ok: false, error: "worker_no_gradual_rollouts" };
  if (blockers.canaryRunning) return { ok: false, error: "worker_canary_running" };
  return { ok: true, on: true };
}

/** The routing JSON's worker entry. */
export function workerJson(w: (Worker & { by?: string }) | null): Record<string, unknown> {
  return w ? { worker: { since: w.since, ...(w.by ? { by: w.by } : {}) } } : {};
}

export function describeWorker(w: Worker | null): string {
  return w ? "background worker (no web address; healthy once it keeps running)" : "web service (answers on its addresses)";
}

/** Only releases run as workers; anything else of a worker app (there should be none) keeps the web checks. */
export function isWorkerRelease(w: Worker | null, kind: string): boolean {
  return Boolean(w) && kind === "release";
}
