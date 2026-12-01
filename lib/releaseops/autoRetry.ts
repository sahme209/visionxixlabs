/**
 * Automatic retry of a failed deployment (pure). An environment tagged `auto-retry:1`, `auto-retry:2` or
 * `auto-retry:3` re-runs the failed jobs of a failed deployment up to that many times, on the same commit
 * and inputs, before announcing the failure. This catches the transient failures (a registry timeout, a
 * flaky health probe) that otherwise page someone at night to press "retry".
 *
 * A retry is never a new deployment: it re-runs the same workflow run, inside the 24-hour retry window,
 * after the change window, freeze and archived-tenant checks pass again and only while the person who
 * asked for the deployment can still deploy. A run that built the wrong commit, or that someone cancelled,
 * is never retried.
 */
import { RETRY_WINDOW_HOURS } from "./deploymentRunControlPolicy";

export const AUTO_RETRY_TAG_PREFIX = "auto-retry:";
export const MAX_AUTO_RETRIES = 3;

/** Conclusions worth retrying. `source_mismatch`, `cancelled`, `action_required` and the rest are not. */
const RETRYABLE = new Set(["failure", "timed_out"]);

/**
 * The environment's retry limit from its tags: 0 when untagged. A malformed value counts as 0, and when
 * several `auto-retry:` tags disagree the smallest wins, so a typo can never add retries.
 */
export function autoRetryLimit(tags: readonly string[] | null | undefined): number {
  const values = (tags ?? []).filter((t) => t.startsWith(AUTO_RETRY_TAG_PREFIX)).map((t) => {
    const raw = t.slice(AUTO_RETRY_TAG_PREFIX.length);
    return /^[0-9]$/.test(raw) ? Math.min(Number(raw), MAX_AUTO_RETRIES) : 0;
  });
  return values.length ? Math.min(...values) : 0;
}

export type AutoRetryDecision =
  | { retry: true; attempt: number }
  | { retry: false; reason: "not_enabled" | "not_retryable" | "limit_reached" | "not_tracked" | "retry_window_passed" };

export function autoRetryDecision(input: { limit: number; attempts: number; conclusion: string | null; workflowRunId: string | null; createdAt: Date; now: Date }): AutoRetryDecision {
  if (input.limit <= 0) return { retry: false, reason: "not_enabled" };
  if (!input.conclusion || !RETRYABLE.has(input.conclusion)) return { retry: false, reason: "not_retryable" };
  if (!input.workflowRunId) return { retry: false, reason: "not_tracked" };
  if (input.attempts >= input.limit) return { retry: false, reason: "limit_reached" };
  if (input.now.getTime() - input.createdAt.getTime() > RETRY_WINDOW_HOURS * 3_600_000) return { retry: false, reason: "retry_window_passed" };
  return { retry: true, attempt: input.attempts + 1 };
}
