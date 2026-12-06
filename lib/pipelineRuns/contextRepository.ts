/**
 * Which repository the Runs views open on when the person has not picked one (pure kernel).
 * Nobody should have to pick the repository every time: a repository with a run in flight wins,
 * then the one the person last chose, then the one with the newest run, then the newest connected.
 */
import type { RunListItem } from "./runGraph";

export type RepositoryChoiceReason = "requested" | "only" | "running" | "preferred" | "recent" | "newest";
export interface RepositoryCandidate { fullName: string; runs: readonly Pick<RunListItem, "status" | "createdAt">[] | null }

const LIVE = new Set(["pending", "queued", "running", "waiting"]);
/** How many repositories are sampled for activity, newest connected first. */
export const CONTEXT_SAMPLE_LIMIT = 8;

const newest = (runs: RepositoryCandidate["runs"], live: boolean): number => {
  let best = -Infinity;
  for (const r of runs ?? []) {
    if (live && !LIVE.has(r.status)) continue;
    const at = r.createdAt ? Date.parse(r.createdAt) : NaN;
    best = Math.max(best, Number.isFinite(at) ? at : live ? 0 : -Infinity);
  }
  return best;
};

export function chooseContextRepository(candidates: readonly RepositoryCandidate[], preferred: string | null): { fullName: string; reason: RepositoryChoiceReason } | null {
  if (!candidates.length) return null;
  if (candidates.length === 1) return { fullName: candidates[0].fullName, reason: "only" };
  const pick = (live: boolean) => {
    let best: { fullName: string; at: number } | null = null;
    for (const c of candidates) {
      const at = newest(c.runs, live);
      if (at > -Infinity && (!best || at > best.at)) best = { fullName: c.fullName, at };
    }
    return best?.fullName ?? null;
  };
  const running = pick(true);
  if (running) return { fullName: running, reason: "running" };
  const remembered = preferred ? candidates.find((c) => c.fullName.toLowerCase() === preferred.toLowerCase()) : undefined;
  if (remembered) return { fullName: remembered.fullName, reason: "preferred" };
  const recent = pick(false);
  if (recent) return { fullName: recent, reason: "recent" };
  return { fullName: candidates[0].fullName, reason: "newest" };
}
