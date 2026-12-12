/**
 * Releases of a deploy process: an immutable pin of a process version, a commit and a lifecycle, carrying its own
 * evidence. Runs of a release move through its compiled parts (one V19 Runner job each) and pause for a person
 * at each manual intervention. Pure: no runtime imports.
 */

export const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/;
export const RELEASE_NOTES_CHARS = 2_000;

export function versionRefusal(label: unknown, taken: ReadonlySet<string>): string | null {
  if (typeof label !== "string" || !VERSION_RE.test(label)) return "A version is up to 40 letters, digits, dots, dashes, plus or underscores, like 1.4.0 or 2026.12.09-1.";
  if (taken.has(label.toLowerCase())) return `Version ${label} already exists for this process; releases never change, so pick a new version.`;
  return null;
}

/** The next version after the newest: bump the last number, else add `.1`. */
export function suggestVersion(latest: string | null, today: string): string {
  if (!latest) return `${today}.1`;
  const m = /^(.*?)(\d+)$/.exec(latest);
  return m ? `${m[1]}${Number(m[2]) + 1}` : `${latest}.1`;
}

/** What a release pins. Its digest is the release's fingerprint in audit and evidence. */
export interface ReleaseSnapshot {
  processId: string;
  processVersion: number;
  processDigest: string;
  repositoryFullName: string;
  sourceRef: string;
  commitSha: string;
  lifecycleId: string;
  lifecycleDigest: string;
  /** environmentId → digest of the environment's variable names and value hashes when the release was made. */
  variables: Record<string, string>;
}

export function snapshotCanonical(s: ReleaseSnapshot): string {
  const sorted = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  const top: Record<string, unknown> = { ...s, variables: sorted(s.variables) };
  return JSON.stringify(Object.fromEntries(Object.keys(top).sort().map((k) => [k, top[k]])));
}

/** Canonical text of one environment's variables: names and value hashes, never values. */
export function variablesCanonical(pairs: ReadonlyArray<readonly [string, string]>): string {
  return [...pairs].map(([k, h]) => `${k}=${h}`).sort().join("\n");
}

export type VariableDrift = "same" | "changed" | "not_known";

export function variableDrift(snapshot: Record<string, string>, environmentId: string, current: string | null): VariableDrift {
  const then = snapshot[environmentId];
  if (!then || current === null) return "not_known";
  return then === current ? "same" : "changed";
}

export const DRIFT_SENTENCE: Record<VariableDrift, string> = {
  same: "Its variables are the same as when the release was made.",
  changed: "Its variables changed since the release was made; the deploy uses today's values.",
  not_known: "V19 can't say whether its variables changed since the release was made.",
};

// ---------- runs ----------

export type RunStatus = "running" | "waiting" | "verifying" | "succeeded" | "failed" | "cancelled";
export const RUN_FINAL: readonly RunStatus[] = ["succeeded", "failed", "cancelled"];

export interface RunPart { stepSlugs: string[]; pauseAfter: { slug: string; name: string; instructions: string; responsibleGroupId: string | null; allowDeployer: boolean; verifyMinutes?: number } | null }

export interface RunFacts {
  status: RunStatus;
  /** Index of the part running, or the part whose pause is waiting. */
  part: number;
  parts: readonly RunPart[];
  /** Execution of the current part, when one was started. */
  execution: { status: string; conclusion: string | null } | null;
}

export type RunMove =
  | { kind: "none" }
  | { kind: "pause"; part: number }
  | { kind: "verify"; part: number }
  | { kind: "succeed" }
  | { kind: "fail"; reason: "part_failed" | "part_cancelled" };

/** What a run becomes once its current part's deploy has an outcome. */
export function advanceRun(run: RunFacts): RunMove {
  if (run.status !== "running" || !run.execution || run.execution.status !== "completed") return { kind: "none" };
  if (run.execution.conclusion === "success") {
    const part = run.parts[run.part];
    if (part?.pauseAfter?.verifyMinutes) return { kind: "verify", part: run.part };
    if (part?.pauseAfter) return { kind: "pause", part: run.part };
    return { kind: "succeed" };
  }
  return { kind: "fail", reason: run.execution.conclusion === "cancelled" ? "part_cancelled" : "part_failed" };
}

export type PauseDecision = "continue" | "abort";

/**
 * Who may answer a pause: someone in its responsible group (when one is named), otherwise an owner or admin;
 * the person who started the run only when the step allows it.
 */
export function mayAnswerPause(pause: NonNullable<RunPart["pauseAfter"]>, who: { userId: string; role: string; inResponsibleGroup: boolean }, startedBy: string): { ok: true } | { ok: false; reason: string } {
  if (who.userId === startedBy && !pause.allowDeployer) return { ok: false, reason: "The person who started this deploy can't answer its own pause; someone else decides." };
  if (pause.responsibleGroupId) return who.inResponsibleGroup ? { ok: true } : { ok: false, reason: "Only the group named on this step can answer it." };
  return who.role === "owner" || who.role === "admin" ? { ok: true } : { ok: false, reason: "Only owners and admins can answer this pause." };
}

/** The part a continued run starts next, or null when the pause was after the last part (the run then succeeds). */
export function partAfterPause(run: Pick<RunFacts, "part" | "parts">): number | null {
  const next = run.part + 1;
  return next < run.parts.length && run.parts[next]!.stepSlugs.length ? next : null;
}

export function runSentence(run: Pick<RunFacts, "status" | "part" | "parts">, environmentName: string): string {
  const total = run.parts.length;
  const partText = total > 1 ? ` (part ${run.part + 1} of ${total})` : "";
  switch (run.status) {
    case "running": return `Deploying to ${environmentName} on the V19 Runner${partText}.`;
    case "verifying": return `Checking with V19 Watch in ${environmentName}: ${run.parts[run.part]?.pauseAfter?.name ?? "verification"}.`;
    case "waiting": return `Waiting for a person in ${environmentName}: ${run.parts[run.part]?.pauseAfter?.name ?? "manual intervention"}.`;
    case "succeeded": return `Deployed to ${environmentName}.`;
    case "failed": return `The deploy to ${environmentName} failed${partText}.`;
    default: return `The deploy to ${environmentName} was stopped${partText}.`;
  }
}

/** What V19 Watch says about the release in that environment, as the lifecycle reads it. */
export type VerifyWatch = "healthy" | "degraded" | "failing" | "not_watched" | "unknown";

export type VerifyMove =
  | { kind: "none" }
  | { kind: "continue" }
  | { kind: "fail"; reason: "verification_failed" }
  | { kind: "ask"; reason: "verification_degraded" | "verification_not_watched" | "verification_unknown" };

/**
 * A verify step: failing at any moment stops the release; healthy once the time is up continues on its own;
 * anything else once the time is up (degraded, not watched, not known) waits for a person. Not known never passes.
 */
export function verifyMove(input: { minutes: number; since: Date; now: Date; watch: VerifyWatch }): VerifyMove {
  if (input.watch === "failing") return { kind: "fail", reason: "verification_failed" };
  if (input.now.getTime() - input.since.getTime() < input.minutes * 60_000) return { kind: "none" };
  if (input.watch === "healthy") return { kind: "continue" };
  return { kind: "ask", reason: input.watch === "degraded" ? "verification_degraded" : input.watch === "not_watched" ? "verification_not_watched" : "verification_unknown" };
}

export const VERIFY_REASON_SENTENCE: Record<string, string> = {
  verification_failed: "V19 Watch said this release is failing, so it stopped. Steps already run are not undone.",
  verification_degraded: "V19 Watch said degraded when the time was up, so a person decides.",
  verification_not_watched: "Nothing in V19 Watch watches this there, so a person decides.",
  verification_unknown: "V19 Watch couldn't say when the time was up, so a person decides.",
  verified_next_part_held: "V19 Watch said healthy, but the next part didn't start (an approval, freeze or gate), so a person continues it.",
};
