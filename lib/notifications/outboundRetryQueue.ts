/**
 * Outbound notification retry queue.
 *
 * Two operations:
 *
 *   enqueueRetry — called by the outbound lane when a send fails
 *     entirely (no channel succeeded). Writes a pending row.
 *
 *   drainRetryQueue — called by the retry cron. Picks up pending
 *     rows older than 5 minutes (a debounce — the lane just tried),
 *     claims each one ('pending' → 'sending'), attempts one more send
 *     and resolves the row to 'succeeded' or 'failed_terminal'. A row
 *     is retried exactly once: five sends at a time, no new sends after
 *     35 s, and a row stuck in 'sending' is closed, never resent.
 *
 * Hard rules:
 *   - Single-shot retry. We don't queue infinite re-attempts. If the
 *     second try fails, the row is marked terminal and operators see
 *     it on the outbound dashboard.
 *   - Tenant cross-talk guard: the drain reads rows tenant-bounded
 *     by the caller; no global drain.
 *   - Best-effort: a DB failure during enqueue must not break the
 *     send path.
 */

import "server-only";

import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { sendOutboundNotification, type OutboundNotification } from "./outboundNotificationLane";

const RETRY_AGE_MS = 5 * 60 * 1000;
const MAX_PER_DRAIN = 50;

export async function enqueueRetry(n: OutboundNotification, lastError?: string): Promise<void> {
  try {
    await prisma.outboundNotificationRetry.create({
      data: {
        id: randomUUID(),
        organizationId: n.tenantId,
        dedupeKey: n.dedupeKey,
        kind: n.kind,
        severity: n.severity,
        headline: n.headline.slice(0, 500),
        body: n.body.slice(0, 5000),
        evidenceRefs: n.evidenceRefs.slice(0, 20),
        safeActionLabel: n.safeNextAction?.label.slice(0, 200) ?? null,
        safeActionHref: n.safeNextAction?.href.slice(0, 500) ?? null,
        status: "pending",
        attemptCount: 0,
        lastError: lastError?.slice(0, 500) ?? null,
      },
    });
  } catch {
    // Best-effort.
  }
}

export interface DrainResult {
  total: number;
  succeeded: number;
  failedTerminal: number;
  /** Rows left pending because the time budget ran out; the next tick picks them up. */
  deferred: number;
  /** Rows found stuck in "sending" (a drain died mid-send), closed as terminal without resending. */
  interrupted: number;
  perRow: Array<{ id: string; status: "succeeded" | "failed_terminal"; reason?: string }>;
}

/** Sends in flight at once. */
export const RETRY_DRAIN_CONCURRENCY = 5;
/** Stop starting new sends after this long; the route allows 60 s and shares it with release emails. */
export const RETRY_DRAIN_BUDGET_MS = 35_000;
/** A row still "sending" after this long belongs to a drain that died. */
export const RETRY_SENDING_STALE_MS = 15 * 60 * 1000;

type RetryRow = {
  id: string;
  organizationId: string;
  dedupeKey: string;
  kind: string;
  severity: string;
  headline: string;
  body: string;
  evidenceRefs: string[];
  safeActionLabel: string | null;
  safeActionHref: string | null;
};

export async function drainRetryQueue(opts: {
  /** When set, drains only the tenant's rows. */
  organizationId?: string;
  /** Max rows to attempt this drain. */
  limit?: number;
  clock?: () => number;
}): Promise<DrainResult> {
  const clock = opts.clock ?? Date.now;
  const startedAt = clock();
  const limit = Math.max(1, Math.min(opts.limit ?? MAX_PER_DRAIN, MAX_PER_DRAIN));
  const cutoff = new Date(startedAt - RETRY_AGE_MS);
  const tenant = opts.organizationId ? { organizationId: opts.organizationId } : {};

  // A row left in "sending" means a drain stopped between claiming and recording the result, so
  // the message may already have gone out. The retry is single-shot: close it for operators to see
  // instead of risking a duplicate send.
  let interrupted = 0;
  try {
    const stale = await prisma.outboundNotificationRetry.updateMany({
      where: { status: "sending", retriedAt: { lt: new Date(startedAt - RETRY_SENDING_STALE_MS) }, ...tenant },
      data: { status: "failed_terminal", lastError: "interrupted_during_retry" },
    });
    interrupted = stale.count;
  } catch {
    // Best-effort; the next tick tries again.
  }

  let rows: RetryRow[] = [];
  try {
    rows = await prisma.outboundNotificationRetry.findMany({
      where: { status: "pending", enqueuedAt: { lte: cutoff }, ...tenant },
      orderBy: { enqueuedAt: "asc" },
      take: limit,
    });
  } catch {
    return { total: 0, succeeded: 0, failedTerminal: 0, deferred: 0, interrupted, perRow: [] };
  }

  let succeeded = 0;
  let failedTerminal = 0;
  let deferred = 0;
  const perRow: DrainResult["perRow"] = [];

  const attempt = async (row: RetryRow): Promise<void> => {
    // Claim the row so an overlapping drain (a slow tick running into the next one) can't send it too.
    try {
      const claim = await prisma.outboundNotificationRetry.updateMany({
        where: { id: row.id, status: "pending" },
        data: { status: "sending", retriedAt: new Date(clock()) },
      });
      if (claim.count !== 1) return;
    } catch {
      return;
    }

    const candidate: OutboundNotification = {
      dedupeKey: `${row.dedupeKey}:retry:${row.id}`,
      kind: row.kind as OutboundNotification["kind"],
      severity: row.severity as OutboundNotification["severity"],
      tenantId: row.organizationId,
      headline: row.headline,
      body: row.body,
      evidenceRefs: row.evidenceRefs,
      safeNextAction: row.safeActionLabel && row.safeActionHref
        ? { label: row.safeActionLabel, href: row.safeActionHref }
        : undefined,
    };

    let ok = false;
    let reason: string | undefined;
    try {
      const result = await sendOutboundNotification(candidate);
      ok = result.ok;
      reason = result.reason;
    } catch (err) {
      reason = `send_threw: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500);
    }
    const finalStatus = ok ? "succeeded" : "failed_terminal";
    try {
      await prisma.outboundNotificationRetry.updateMany({
        where: { id: row.id, status: "sending" },
        data: {
          status: finalStatus,
          attemptCount: { increment: 1 },
          lastError: ok ? null : reason ?? "no_channels_succeeded",
          retriedAt: new Date(clock()),
        },
      });
    } catch {
      // The row stays "sending" and is closed as interrupted by a later drain, never resent.
    }

    if (ok) succeeded++;
    else failedTerminal++;
    perRow.push({ id: row.id, status: finalStatus, reason });
  };

  for (let i = 0; i < rows.length; i += RETRY_DRAIN_CONCURRENCY) {
    if (clock() - startedAt >= RETRY_DRAIN_BUDGET_MS) {
      deferred = rows.length - i;
      break;
    }
    await Promise.all(rows.slice(i, i + RETRY_DRAIN_CONCURRENCY).map(attempt));
  }

  return { total: rows.length, succeeded, failedTerminal, deferred, interrupted, perRow };
}

export interface RetryQueueSummary {
  pending: number;
  succeeded: number;
  failedTerminal: number;
  total: number;
}

export async function readRetryQueueSummary(opts: { organizationId: string }): Promise<RetryQueueSummary> {
  try {
    const rows = await prisma.outboundNotificationRetry.findMany({
      where: { organizationId: opts.organizationId },
      select: { status: true },
      take: 1000,
    });
    let pending = 0, succeeded = 0, failedTerminal = 0;
    for (const r of rows) {
      if (r.status === "pending") pending++;
      else if (r.status === "succeeded") succeeded++;
      else if (r.status === "failed_terminal") failedTerminal++;
    }
    return { pending, succeeded, failedTerminal, total: rows.length };
  } catch {
    return { pending: 0, succeeded: 0, failedTerminal: 0, total: 0 };
  }
}
