/**
 * Find any deployment fast: narrow an app's deployment list by environment, outcome and branch, and search by
 * commit, branch, person or failure. Pure; safe in the browser (no I/O).
 *
 * Rules:
 * - The outcome of a deployment is what it is now (trackOutcome): live, rolling out, in progress, failed (a failed
 *   build or a gradual rollout rolled back) or replaced by a newer one. Nothing is guessed.
 * - Every search word must match something on the deployment: the start of its commit, the commit's title or
 *   author, its branch, who started it, its environment, or why it failed. Case does not matter.
 * - Counts on each outcome reflect the other filters, so a chip never promises rows that aren't there.
 * - The filters live in the address (env, outcome, branch, find) so a filtered list can be shared.
 */
import { trackOutcome } from "./hostingDisplay";

export type FinderOutcome = "all" | "live" | "in_progress" | "failed" | "replaced";
export const FINDER_OUTCOMES: Array<[FinderOutcome, string]> = [["all", "All"], ["live", "Live"], ["in_progress", "In progress"], ["failed", "Failed"], ["replaced", "Replaced"]];
const OUTCOME_WORD: Record<Exclude<FinderOutcome, "all">, string> = { live: "live", in_progress: "in-progress", failed: "failed", replaced: "replaced" };

export interface FinderState { env: string; outcome: FinderOutcome; branch: string; find: string }
export const EMPTY_FINDER: FinderState = { env: "all", outcome: "all", branch: "all", find: "" };

export interface FinderRelease {
  id: string; environmentId: string | null; status: string; commitSha: string; branch: string | null; createdAt: string | Date;
  triggeredBy?: string | null; reason?: string | null; failure?: { title?: string | null } | null; canary?: { state?: string | null } | null;
  commit?: { title: string; author: string | null } | null;
}
export interface FinderContext { currentIds: ReadonlySet<string>; envNames: ReadonlyMap<string, string> }

/** Which outcome chip a deployment belongs under. */
export function finderOutcome(r: FinderRelease, ctx: FinderContext): Exclude<FinderOutcome, "all"> {
  const o = trackOutcome({ id: r.id, createdAt: r.createdAt, status: r.status, current: ctx.currentIds.has(r.id), canaryState: r.canary?.state ?? null });
  if (o === "working") return "in_progress";
  if (o === "failed" || o === "rolled_back") return "failed";
  if (o === "live" || o === "rolling") return "live";
  return "replaced";
}

function words(find: string): string[] {
  return find.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
}

function matchesWords(r: FinderRelease, ws: string[], ctx: FinderContext): boolean {
  if (!ws.length) return true;
  const sha = r.commitSha.toLowerCase();
  const hay = [r.branch, r.triggeredBy, r.commit?.title, r.commit?.author, r.environmentId ? ctx.envNames.get(r.environmentId) : null, r.failure?.title, r.reason].filter(Boolean).join("\n").toLowerCase();
  return ws.every((w) => sha.startsWith(w) || hay.includes(w));
}

function matches(r: FinderRelease, s: FinderState, ctx: FinderContext, skip: "outcome" | "env" | "branch" | null = null): boolean {
  if (skip !== "env" && s.env !== "all" && r.environmentId !== s.env) return false;
  if (skip !== "branch" && s.branch !== "all" && (r.branch ?? "") !== s.branch) return false;
  if (skip !== "outcome" && s.outcome !== "all" && finderOutcome(r, ctx) !== s.outcome) return false;
  return matchesWords(r, words(s.find), ctx);
}

/** The deployments that match, in the order given (newest first). */
export function filterReleases<T extends FinderRelease>(releases: T[], s: FinderState, ctx: FinderContext): T[] {
  return releases.filter((r) => matches(r, s, ctx));
}

export function isFiltered(s: FinderState): boolean {
  return s.env !== "all" || s.outcome !== "all" || s.branch !== "all" || s.find.trim() !== "";
}

export interface FinderFacets {
  outcomes: Record<FinderOutcome, number>;
  /** Environments that have deployments, in the order given, with how many match the other filters. */
  environments: Array<{ id: string; name: string; count: number }>;
  /** Branches most recently deployed first (at most 12), with how many match the other filters. */
  branches: Array<{ name: string; count: number }>;
}

export function finderFacets(releases: FinderRelease[], s: FinderState, ctx: FinderContext, envOrder: string[]): FinderFacets {
  const outcomes: Record<FinderOutcome, number> = { all: 0, live: 0, in_progress: 0, failed: 0, replaced: 0 };
  for (const r of releases) if (matches(r, s, ctx, "outcome")) { outcomes.all++; outcomes[finderOutcome(r, ctx)]++; }
  const envCount = new Map<string, number>();
  const seenEnv = new Set<string>();
  const branchCount = new Map<string, number>();
  for (const r of releases) {
    if (r.environmentId) { seenEnv.add(r.environmentId); if (matches(r, s, ctx, "env")) envCount.set(r.environmentId, (envCount.get(r.environmentId) ?? 0) + 1); }
    if (r.branch) { if (!branchCount.has(r.branch)) branchCount.set(r.branch, 0); if (matches(r, s, ctx, "branch")) branchCount.set(r.branch, branchCount.get(r.branch)! + 1); }
  }
  const environments = envOrder.filter((id) => seenEnv.has(id)).map((id) => ({ id, name: ctx.envNames.get(id) ?? "Environment", count: envCount.get(id) ?? 0 }));
  const branches = [...branchCount.entries()].slice(0, 12).map(([name, count]) => ({ name, count }));
  // A chosen branch stays offered even when it is older than the newest 12.
  if (s.branch !== "all" && !branches.some((b) => b.name === s.branch)) branches.push({ name: s.branch, count: branchCount.get(s.branch) ?? 0 });
  return { outcomes, environments, branches };
}

/** One sentence for what the list shows, or null when nothing is filtered. */
export function finderSummary(shown: number, total: number, s: FinderState, ctx: FinderContext): string | null {
  if (!isFiltered(s)) return null;
  const kind = s.outcome === "all" ? "" : `${OUTCOME_WORD[s.outcome]} `;
  const where = [
    s.env !== "all" ? `in ${ctx.envNames.get(s.env) ?? "that environment"}` : "",
    s.branch !== "all" ? `from ${s.branch}` : "",
    s.find.trim() ? `matching “${s.find.trim()}”` : "",
  ].filter(Boolean).join(" ");
  if (shown === 0) return `No ${kind}deployments${where ? ` ${where}` : ""} among the newest ${total}.`;
  return `Showing ${shown} of ${total}: ${kind}deployment${shown === 1 ? "" : "s"}${where ? ` ${where}` : ""}.`;
}

/** Reads the filters from an address's query, ignoring anything unknown. */
export function parseFinder(q: URLSearchParams): FinderState {
  const outcome = q.get("outcome");
  return {
    env: q.get("env") || "all",
    outcome: FINDER_OUTCOMES.some(([id]) => id === outcome) ? (outcome as FinderOutcome) : "all",
    branch: q.get("branch") || "all",
    find: (q.get("find") ?? "").slice(0, 200),
  };
}

/** Writes the filters into an address's query, leaving defaults out. */
export function writeFinder(q: URLSearchParams, s: FinderState): void {
  const set = (k: string, v: string, empty: string) => { if (v && v !== empty) q.set(k, v); else q.delete(k); };
  set("env", s.env, "all"); set("outcome", s.outcome, "all"); set("branch", s.branch, "all"); set("find", s.find.trim(), "");
}
