/**
 * Guided failure for V19 Runner deploys, the pure side. Octopus pauses a deployment on a failed step and lets a
 * person retry, ignore or abort it; Harness has failure strategies. V19 does the same per deploy target, with the
 * person's decision recorded and audited, and two rules they lack: a server is never skipped when nothing else
 * succeeded (a "success" with nothing deployed would be a lie), and an unanswered pause ends as a stop after
 * 24 hours, never as a quiet success. No runtime imports: the store, the cockpit and the desktop read it as is.
 */

/** Target setting: stop the rollout at the first failure (default), or pause and ask a person. */
export type OnFailure = "stop" | "ask";
export type GuidedDecision = "retry" | "skip" | "stop";

export const GUIDED_MAX_ATTEMPTS = 3;
export const GUIDED_PAUSE_MS = 24 * 60 * 60_000;
/** The reason on a job a person chose to go on without. */
export const SKIPPED_REASON = "skipped_by_person";

export function parseOnFailure(raw: unknown): { ok: true; value: OnFailure } | { ok: false; error: "on_failure_invalid" } {
  if (raw === null || raw === undefined || raw === "" || raw === "stop") return { ok: true, value: "stop" };
  if (raw === "ask") return { ok: true, value: "ask" };
  return { ok: false, error: "on_failure_invalid" };
}

/** Stored form: null for the default. */
export const onFailureText = (value: OnFailure): string | null => (value === "ask" ? "ask" : null);

export function onFailureLabel(value: OnFailure | string | null | undefined): string {
  return value === "ask"
    ? "When a step fails: pause and ask (retry the server, go on without it, or stop)"
    : "When a step fails: stop the rollout; servers not started are not touched";
}

export type GuidedJob = { id: string; status: string; reason?: string | null; onFailure?: string | null; decision?: string | null; attempt?: number | null };

/** A failed or silent server that waits for a person, rather than stopping the rollout. A person's own stop never waits. */
export function awaitsDecision(job: GuidedJob): boolean {
  return job.onFailure === "ask" && !job.decision && (job.status === "failed" || job.status === "timed_out");
}

/** A server a person chose to go on without: it neither stops the rollout nor counts as deployed. */
export const isSkipped = (job: GuidedJob): boolean => job.decision === "skip" && (job.status === "failed" || job.status === "timed_out");

export type DecisionRefusal = "not_waiting" | "attempt_limit" | "skip_needs_success";

/**
 * Whether a person may make this decision now. Retry: at most 3 attempts per server. Skip: only when at least
 * one other server of the same deploy has succeeded or can still run, so "went out" never means nowhere.
 */
export function decisionRefusal(job: GuidedJob, decision: GuidedDecision, siblings: readonly GuidedJob[]): DecisionRefusal | null {
  if (!awaitsDecision(job)) return "not_waiting";
  if (decision === "retry" && (job.attempt ?? 1) >= GUIDED_MAX_ATTEMPTS) return "attempt_limit";
  if (decision === "skip") {
    const others = siblings.filter((s) => s.id !== job.id);
    const canStillGoOut = others.some((s) => s.status === "succeeded" || s.status === "running" || s.status === "queued" || s.status === "held");
    if (!canStillGoOut) return "skip_needs_success";
  }
  return null;
}

export function decisionRefusalMessage(refusal: DecisionRefusal): string {
  if (refusal === "not_waiting") return "This server isn't waiting for a decision any more.";
  if (refusal === "attempt_limit") return `This server has been tried ${GUIDED_MAX_ATTEMPTS} times. Go on without it or stop the deploy.`;
  return "No other server has gone out or can still run, so going on without this one would deploy nowhere. Retry it or stop.";
}

/** The one sentence a person reads on a paused deploy, with the step and server named. */
export function pauseSentence(server: string, failedStep: string | null, status: string, attempt: number): string {
  const what = status === "timed_out" ? `${server} ran past its time limit or stopped reporting` : failedStep ? `“${failedStep}” failed on ${server}` : `the deploy failed on ${server}`;
  const tries = attempt > 1 ? ` (attempt ${attempt} of ${GUIDED_MAX_ATTEMPTS})` : "";
  return `Paused: ${what}${tries}. Nothing else starts until someone decides. Steps already run are not undone.`;
}

export function decisionSentence(decision: GuidedDecision, server: string): string {
  if (decision === "retry") return `Retrying the deploy steps on ${server} from the first step.`;
  if (decision === "skip") return `Going on without ${server}; it keeps the version it had before.`;
  return `Stopped at ${server}; servers not started are not touched.`;
}

export const pauseExpired = (finishedAt: Date | string | null, now: Date): boolean =>
  finishedAt !== null && now.getTime() - new Date(finishedAt).getTime() >= GUIDED_PAUSE_MS;
