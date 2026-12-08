/**
 * Webhook retry-queue worker — Phase 395.
 *
 * Cron-invoked. Picks all `WebhookDelivery` rows where:
 *   - status = "queued" AND nextAttemptAt <= now()
 *
 * For each, calls `deliverWebhookDelivery(id)` which performs the
 * HTTP attempt, classifies the outcome, and schedules the next retry
 * (or deadletters) via the pure kernels.
 *
 * Designed to be safely re-invoked: every row claim is an atomic
 * compare-and-swap inside `deliverWebhookDelivery` (status → "delivering"),
 * so two concurrent workers can't double-deliver.
 *
 * Reliability rules (December 2026):
 * - Bounded concurrency: up to 8 deliveries in flight, so one slow
 *   receiver (10 s timeout) no longer holds up everyone else.
 * - Time budget: no new delivery starts after 40 s, so the run always
 *   finishes inside the 60 s function limit instead of being killed with
 *   rows half-done.
 * - Fair share: at most 10 rows per endpoint per run.
 * - Stale claims: a row left "delivering" for 5 minutes (its run died
 *   mid-attempt) goes back to "queued". Receivers already see the stable
 *   event id header, so the rare repeat is recognisable.
 *
 * Vercel-cron-shaped: returns a JSON-able summary so the operator can
 * see how many rows fired in each invocation.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { deliverWebhookDelivery } from "./deliverWebhook";

const INTERNAL_WORKSPACE_ID = "ws_internal_admin_visionxixlabs";

export interface RetryQueueResult {
  attempted: number;
  delivered: number;
  rescheduled: number;
  deadlettered: number;
  /** Rows found stuck in "delivering" and put back in the queue. */
  recoveredStale: number;
  /** Due rows left for the next run because the time budget ran out. */
  deferredForTime: number;
  durationMs: number;
}

export interface RetryQueueOptions {
  /** Max rows to process per invocation (Vercel cron has a 60s ceiling). */
  maxBatchSize?: number;
  /** Deliveries in flight at once. */
  concurrency?: number;
  /** No new delivery starts after this many ms. */
  timeBudgetMs?: number;
  /** "now" override for tests. */
  now?: Date;
  /** Clock override for tests (budget checks). */
  clock?: () => number;
}

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_CONCURRENCY = 8;
const DEFAULT_TIME_BUDGET_MS = 40_000;
const MAX_PER_ENDPOINT = 10;
export const STALE_CLAIM_MS = 5 * 60_000;

/** Pure: keep the oldest rows but cap how many one endpoint may take. */
export function fairShare<T extends { endpointId: string }>(rows: readonly T[], limit: number, perEndpoint = MAX_PER_ENDPOINT): T[] {
  const counts = new Map<string, number>();
  const out: T[] = [];
  for (const row of rows) {
    const n = counts.get(row.endpointId) ?? 0;
    if (n >= perEndpoint) continue;
    counts.set(row.endpointId, n + 1);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

export async function processWebhookRetryQueue(options: RetryQueueOptions = {}): Promise<RetryQueueResult> {
  const clock = options.clock ?? Date.now;
  const t0 = clock();
  const now = options.now ?? new Date();
  const batchSize = options.maxBatchSize ?? DEFAULT_BATCH_SIZE;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const timeBudgetMs = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;

  // A run that died mid-attempt leaves its row "delivering" forever. Put
  // those back so they are retried instead of silently lost.
  let recoveredStale = 0;
  try {
    const stale = await prisma.webhookDelivery.updateMany({
      where: { status: "delivering", attemptedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
      data: { status: "queued", nextAttemptAt: now },
    });
    recoveredStale = stale.count;
  } catch { /* best-effort: never block the queue on recovery */ }

  const candidates = await prisma.webhookDelivery.findMany({
    where: {
      status: "queued",
      OR: [
        { nextAttemptAt: null },        // first-attempt rows that weren't fired inline
        { nextAttemptAt: { lte: now } },// scheduled retries that are due
      ],
    },
    orderBy: { createdAt: "asc" },
    take: batchSize * 3,
    select: { id: true, endpointId: true },
  });
  const due = fairShare(candidates, batchSize);

  let delivered = 0;
  let rescheduled = 0;
  let deadlettered = 0;
  let attempted = 0;
  let next = 0;

  const worker = async () => {
    while (next < due.length) {
      if (clock() - t0 >= timeBudgetMs) return;
      const row = due[next++];
      attempted++;
      let r: Awaited<ReturnType<typeof deliverWebhookDelivery>>;
      try {
        r = await deliverWebhookDelivery(row.id);
      } catch {
        // A database error mid-attempt: the stale-claim sweep retries it.
        continue;
      }
      if (!r) continue;
      if (r.outcomeKind === "delivered") delivered++;
      else if (r.outcomeKind === "governance_coverage_unavailable") continue; // held, not failed
      else if (r.finalDeadletter) deadlettered++;
      else if (r.retryable) rescheduled++;
      else deadlettered++;  // non-retryable, non-delivered = deadletter
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, worker));

  const deferredForTime = due.length - attempted;
  const durationMs = clock() - t0;

  try {
    await recordAudit({
      organizationId: idFactory.organization(INTERNAL_WORKSPACE_ID),
      actorKind: "system",
      action: "workforce.webhook_queue_processed",
      outcome: "success",
      entityRef: "webhook_retry_queue",
      correlationId: idFactory.correlation(`webhook_queue_${t0.toString(36)}`),
      source: "live",
      detail: {
        attempted,
        delivered,
        rescheduled,
        deadlettered,
        recoveredStale,
        deferredForTime,
        durationMs,
        batchSize,
        concurrency,
      },
    });
  } catch { /* best-effort */ }

  return {
    attempted,
    delivered,
    rescheduled,
    deadlettered,
    recoveredStale,
    deferredForTime,
    durationMs,
  };
}
