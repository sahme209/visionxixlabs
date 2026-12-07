/**
 * V19 Hosting build cache (pure). A build on a server reuses what earlier builds of the same environment made:
 *   - Docker layers: steps whose inputs did not change (the base image, dependencies when the lockfile is the same)
 *     are reused instead of run again. Zero-config builds copy the manifest and lockfile before the rest of the
 *     source so a code-only change never reinstalls dependencies.
 *   - The framework's own cache: zero-config Next.js builds start from the previous build's `.next/cache` of the
 *     same environment (never another environment, never a pull request's), so unchanged pages and modules compile
 *     from cache.
 * "Clear build cache" bumps the app's generation; the server's next build of each environment then runs every step
 * and starts the framework cache from nothing. The agent reports what each build took; this file turns that into
 * plain words. No I/O here.
 */

export type FrameworkCache = "used" | "started" | null;

export interface BuildStats {
  /** Wall-clock seconds the build itself took (downloading the source excluded). */
  seconds: number;
  /** Dockerfile steps, and how many of them were reused from an earlier build. */
  steps: number;
  cachedSteps: number;
  /** "used": started from the previous build's framework cache. "started": this build made the first one. */
  frameworkCache: FrameworkCache;
  /** Built after "Clear build cache": nothing was reused on purpose. */
  fresh: boolean;
}

/** The agent's report, checked and bounded; anything malformed is dropped rather than stored. */
export function parseBuildStats(raw: unknown): BuildStats | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
  const seconds = int(r.seconds, 86_400);
  const steps = int(r.steps, 1000);
  const cachedSteps = int(r.cachedSteps, 1000);
  if (seconds === null || steps === null || cachedSteps === null || cachedSteps > steps) return null;
  const frameworkCache = r.frameworkCache === "used" || r.frameworkCache === "started" ? r.frameworkCache : null;
  return { seconds, steps, cachedSteps, frameworkCache, fresh: r.fresh === true };
}

/** "8 s", "1 min 12 s", "4 min". */
export function buildDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60), s = seconds % 60;
  return s && m < 10 ? `${m} min ${s} s` : `${m} min`;
}

export interface BuildSummary {
  /** "Built in 38 s". */
  headline: string;
  /** Plain facts, each one short: "9 of 12 steps reused", "Next.js cache reused", "1 min 4 s faster than the build before". */
  facts: string[];
  /** Share of steps reused, 0–1 (for the bar). */
  reusedShare: number;
  /** The comparison with the build before, when there is one: negative = faster. */
  deltaSeconds: number | null;
}

/** What a build took, in a few plain facts, compared with the environment's build before it (if any). */
export function buildSummary(stats: BuildStats, previous: BuildStats | null): BuildSummary {
  const facts: string[] = [];
  if (stats.fresh) facts.push("Clean build: the cache was cleared, nothing reused");
  else if (stats.steps > 0) facts.push(stats.cachedSteps === 0 ? `All ${stats.steps} steps ran` : stats.cachedSteps === stats.steps ? `All ${stats.steps} steps reused` : `${stats.cachedSteps} of ${stats.steps} steps reused`);
  if (stats.frameworkCache === "used") facts.push("Next.js cache reused");
  else if (stats.frameworkCache === "started") facts.push("Next.js cache saved for the next build");
  let deltaSeconds: number | null = null;
  if (previous) {
    deltaSeconds = stats.seconds - previous.seconds;
    if (Math.abs(deltaSeconds) >= 2) facts.push(`${buildDuration(Math.abs(deltaSeconds))} ${deltaSeconds < 0 ? "faster" : "slower"} than the build before`);
    else facts.push("About as long as the build before");
  }
  return { headline: `Built in ${buildDuration(stats.seconds)}`, facts, reusedShare: stats.steps ? stats.cachedSteps / stats.steps : 0, deltaSeconds };
}

/** The build before this one in the same place (same slot), newest first input; null when there is none with stats. */
export function previousBuild<T extends { id: string; slot: string; buildStats: BuildStats | null }>(newestFirst: readonly T[], id: string): BuildStats | null {
  const i = newestFirst.findIndex((r) => r.id === id);
  if (i < 0) return null;
  const slot = newestFirst[i].slot;
  return newestFirst.slice(i + 1).find((r) => r.slot === slot && r.buildStats)?.buildStats ?? null;
}

/** The newest builds of one slot with stats, oldest first, for the small history bars (at most `limit`). */
export function buildHistory<T extends { id: string; slot: string; buildStats: BuildStats | null }>(newestFirst: readonly T[], slot: string, limit = 8): Array<{ id: string; stats: BuildStats }> {
  return newestFirst.filter((r) => r.slot === slot && r.buildStats).slice(0, limit).map((r) => ({ id: r.id, stats: r.buildStats! })).reverse();
}
