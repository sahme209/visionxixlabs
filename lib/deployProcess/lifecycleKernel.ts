/**
 * Lifecycles: the order a release moves through environments, and the proof each phase needs before the next
 * opens. Pure: no runtime imports.
 *
 * "Deployed there before" is not proof on its own. A phase is done only when the release succeeded there, has
 * soaked for the phase's time, and (when asked) V19 Watch says it is healthy there. Anything V19 can't read is
 * "not known", which never opens the next phase.
 */

export const LIFECYCLE_LIMITS = { phases: 10, nameChars: 60, environmentsPerPhase: 20, soakMinutes: 10_080 } as const;

export interface LifecyclePhase {
  name: string;
  environmentIds: string[];
  /** How many of the phase's environments must be done before the next phase opens. */
  minimum: "all" | "one";
  /** Minutes the release must have been live there, after a successful deploy. */
  soakMinutes: number;
  /** V19 Watch must say healthy there (no watch service is "not watched", which doesn't count). */
  watchHealthy: boolean;
  /** An optional phase never holds the next one. */
  optional: boolean;
}

export interface LifecycleDefinition { phases: LifecyclePhase[] }

export type WatchState = "healthy" | "degraded" | "failing" | "not_watched" | "unknown";

/** What V19 knows about one release in one environment. */
export interface EnvironmentProof {
  environmentId: string;
  /** The release's last successful deploy there; null = never succeeded there. */
  succeededAt: Date | null;
  /** A deploy of the release running there now. */
  running: boolean;
  /** The release's last deploy there failed (after its last success, if any). */
  failedAfter: boolean;
  watch: WatchState;
}

export type EnvironmentState = "proven" | "soaking" | "watch_pending" | "failed" | "running" | "open" | "locked";
export type PhaseState = "done" | "proving" | "open" | "locked" | "skipped";

export interface EnvironmentProgress { environmentId: string; state: EnvironmentState; sentence: string; soakEndsAt: Date | null }
export interface PhaseProgress { index: number; name: string; state: PhaseState; optional: boolean; sentence: string; environments: EnvironmentProgress[] }

export interface LifecycleIssue { phase: number | null; code: string; message: string }

export function validateLifecycle(def: LifecycleDefinition, knownEnvironmentIds: ReadonlySet<string>): LifecycleIssue[] {
  const out: LifecycleIssue[] = [];
  if (!Array.isArray(def.phases) || def.phases.length === 0) return [{ phase: null, code: "no_phases", message: "A lifecycle needs at least one phase." }];
  if (def.phases.length > LIFECYCLE_LIMITS.phases) out.push({ phase: null, code: "too_many_phases", message: `At most ${LIFECYCLE_LIMITS.phases} phases.` });
  const seen = new Map<string, number>();
  def.phases.forEach((p, i) => {
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (!name || name.length > LIFECYCLE_LIMITS.nameChars) out.push({ phase: i, code: "name_invalid", message: `Phase ${i + 1} needs a name of at most ${LIFECYCLE_LIMITS.nameChars} characters.` });
    if (!Array.isArray(p.environmentIds) || p.environmentIds.length === 0) out.push({ phase: i, code: "no_environments", message: `${name || `Phase ${i + 1}`} has no environments.` });
    else if (p.environmentIds.length > LIFECYCLE_LIMITS.environmentsPerPhase) out.push({ phase: i, code: "too_many_environments", message: `${name} has more than ${LIFECYCLE_LIMITS.environmentsPerPhase} environments.` });
    for (const id of p.environmentIds ?? []) {
      if (!knownEnvironmentIds.has(id)) out.push({ phase: i, code: "environment_unknown", message: `${name} names an environment that isn't in this workspace.` });
      const before = seen.get(id);
      if (before !== undefined) out.push({ phase: i, code: "environment_twice", message: `An environment is in both ${def.phases[before]!.name} and ${name}; each environment belongs to one phase.` });
      else seen.set(id, i);
    }
    if (p.minimum !== "all" && p.minimum !== "one") out.push({ phase: i, code: "minimum_invalid", message: `${name}: choose all environments or any one.` });
    if (!Number.isInteger(p.soakMinutes) || p.soakMinutes < 0 || p.soakMinutes > LIFECYCLE_LIMITS.soakMinutes) out.push({ phase: i, code: "soak_invalid", message: `${name}: soak time is 0 to ${LIFECYCLE_LIMITS.soakMinutes} minutes (7 days).` });
    if (typeof p.watchHealthy !== "boolean" || typeof p.optional !== "boolean") out.push({ phase: i, code: "flags_invalid", message: `${name}: settings are missing.` });
  });
  if (def.phases.length && def.phases[def.phases.length - 1]!.optional) out.push({ phase: def.phases.length - 1, code: "last_optional", message: "The last phase can't be optional: it is where the release is going." });
  return out;
}

export function readLifecycle(raw: unknown): LifecycleDefinition {
  const phases = raw && typeof raw === "object" && Array.isArray((raw as { phases?: unknown }).phases) ? (raw as { phases: unknown[] }).phases : [];
  return {
    phases: phases.map((p) => {
      const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      return {
        name: typeof o.name === "string" ? o.name.trim() : "",
        environmentIds: Array.isArray(o.environmentIds) ? o.environmentIds.filter((x): x is string => typeof x === "string") : [],
        minimum: o.minimum === "one" ? "one" : "all",
        soakMinutes: typeof o.soakMinutes === "number" ? Math.floor(o.soakMinutes) : 0,
        watchHealthy: o.watchHealthy === true,
        optional: o.optional === true,
      };
    }),
  };
}

export function phaseOf(def: LifecycleDefinition, environmentId: string): number | null {
  const i = def.phases.findIndex((p) => p.environmentIds.includes(environmentId));
  return i < 0 ? null : i;
}

const minutesText = (m: number) => m >= 120 && m % 60 === 0 ? `${m / 60} hours` : m === 60 ? "1 hour" : `${m} minute${m === 1 ? "" : "s"}`;
const watchText: Record<WatchState, string> = { healthy: "healthy", degraded: "degraded", failing: "failing", not_watched: "not watched", unknown: "not known right now" };

function environmentProgress(phase: LifecyclePhase, proof: EnvironmentProof | undefined, envId: string, now: Date, reachable: boolean, name: (id: string) => string): EnvironmentProgress {
  const n = name(envId);
  if (proof?.running) return { environmentId: envId, state: "running", sentence: `Deploying to ${n} now.`, soakEndsAt: null };
  if (proof?.failedAfter) return { environmentId: envId, state: "failed", sentence: `The last deploy to ${n} failed.`, soakEndsAt: null };
  if (proof?.succeededAt) {
    const soakEndsAt = new Date(proof.succeededAt.getTime() + phase.soakMinutes * 60_000);
    if (soakEndsAt > now) return { environmentId: envId, state: "soaking", sentence: `Live in ${n}; soaking until ${soakEndsAt.toISOString().slice(11, 16)} UTC (${minutesText(phase.soakMinutes)}).`, soakEndsAt };
    if (phase.watchHealthy && proof.watch !== "healthy") return { environmentId: envId, state: "watch_pending", sentence: `Live in ${n}, but V19 Watch says ${watchText[proof.watch]} there; the phase needs healthy.`, soakEndsAt };
    return { environmentId: envId, state: "proven", sentence: `Proven in ${n}${phase.soakMinutes ? ` after ${minutesText(phase.soakMinutes)}` : ""}${phase.watchHealthy ? ", Watch healthy" : ""}.`, soakEndsAt };
  }
  return reachable
    ? { environmentId: envId, state: "open", sentence: `Ready to deploy to ${n}.`, soakEndsAt: null }
    : { environmentId: envId, state: "locked", sentence: `${n} opens once the phase before is proven.`, soakEndsAt: null };
}

/**
 * Where a release stands in its lifecycle. A phase opens when every earlier non-optional phase is done; an
 * optional phase that is still open never holds the ones after it.
 */
export function lifecycleProgress(def: LifecycleDefinition, proofs: readonly EnvironmentProof[], now: Date, name: (id: string) => string = (id) => id): PhaseProgress[] {
  const byEnv = new Map(proofs.map((p) => [p.environmentId, p]));
  const out: PhaseProgress[] = [];
  let reachable = true;
  def.phases.forEach((phase, index) => {
    const envs = phase.environmentIds.map((id) => environmentProgress(phase, byEnv.get(id), id, now, reachable, name));
    const proven = envs.filter((e) => e.state === "proven").length;
    const needed = phase.minimum === "all" ? envs.length : Math.min(1, envs.length);
    const started = envs.some((e) => e.state !== "open" && e.state !== "locked");
    let state: PhaseState;
    if (proven >= needed) state = "done";
    else if (!reachable) state = "locked";
    else if (started) state = "proving";
    else state = phase.optional ? "skipped" : "open";
    const sentence = state === "done" ? `${phase.name} is proven.`
      : state === "locked" ? `${phase.name} opens once ${out.filter((p) => !p.optional && p.state !== "done").map((p) => p.name)[0] ?? "the phase before"} is proven.`
      : state === "skipped" ? `${phase.name} is optional; the release can go on without it.`
      : `${phase.name} needs ${phase.minimum === "all" && envs.length > 1 ? `all ${envs.length} environments` : "one environment"} proven (${proven} so far).`;
    out.push({ index, name: phase.name, state, optional: phase.optional, sentence, environments: envs });
    if (!phase.optional && state !== "done") reachable = false;
  });
  return out;
}

export type PromotionRefusal = "not_in_lifecycle" | "earlier_phase_not_proven";

/** May this release deploy to the environment now? Redeploying where it already reached is always allowed. */
export function mayDeploy(progress: readonly PhaseProgress[], environmentId: string): { ok: true } | { ok: false; code: PromotionRefusal; message: string } {
  const phase = progress.find((p) => p.environments.some((e) => e.environmentId === environmentId));
  if (!phase) return { ok: false, code: "not_in_lifecycle", message: "This environment isn't in the release's lifecycle." };
  const env = phase.environments.find((e) => e.environmentId === environmentId)!;
  if (env.state === "locked") {
    const blocker = progress.find((p) => p.index < phase.index && !p.optional && p.state !== "done");
    return { ok: false, code: "earlier_phase_not_proven", message: blocker ? `${blocker.sentence} ${blocker.environments.filter((e) => e.state !== "proven").map((e) => e.sentence).join(" ")}`.trim() : "An earlier phase isn't proven yet." };
  }
  return { ok: true };
}

/** The next thing to do with a release, most urgent first: one sentence for the top of its page. */
export function nextStep(progress: readonly PhaseProgress[]): string {
  for (const p of progress) for (const e of p.environments) if (e.state === "failed") return `${e.sentence} Look at its log before going further.`;
  for (const p of progress) for (const e of p.environments) if (e.state === "running") return e.sentence;
  const open = progress.flatMap((p) => p.environments).find((e) => e.state === "open");
  const proving = progress.flatMap((p) => p.environments).find((e) => e.state === "soaking" || e.state === "watch_pending");
  if (proving && !open) return proving.sentence;
  if (open) return open.sentence;
  if (progress.length && progress.every((p) => p.state === "done" || p.state === "skipped")) return "Released everywhere in its lifecycle.";
  return proving?.sentence ?? "Nothing to do yet.";
}
