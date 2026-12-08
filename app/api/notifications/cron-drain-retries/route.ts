/**
 * GET/POST /api/notifications/cron-drain-retries
 *
 * Vercel-cron entrypoint that drains the OutboundNotificationRetry
 * queue once per tick. Each pending row older than 5 minutes gets
 * exactly one more send attempt; the row resolves to 'succeeded' or
 * 'failed_terminal'. Cron schedule: `*\/5 * * * *`.
 *
 * The same tick retries release emails (approval requests, deploy outcomes) that were
 * queued because the sending request ran out of time, or failed once.
 */

import { NextResponse, type NextRequest } from "next/server";
import { drainRetryQueue } from "@/lib/notifications/outboundRetryQueue";
import { retryReleaseEmails } from "@/lib/releaseops/releaseEmailNotificationsServer";
import { loadAppEnv } from "@/lib/config/env";
import { resolveCorrelationId, apiOk } from "@/lib/api";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function scheduledGET(req: NextRequest)  { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest) {
  const correlationId = resolveCorrelationId(req.headers);
  const env = loadAppEnv();

  if (env.cronSecret) {
    const auth = req.headers.get("authorization") ?? "";
    if (!cronBearerMatches(auth, env.cronSecret)) {
      return NextResponse.json(
        { ok: false, error: { code: "cron.unauthorized", userMessage: "Cron secret mismatch." }, meta: { correlationId, generatedAt: new Date().toISOString() } },
        { status: 401 },
      );
    }
  } else {
    return NextResponse.json(
      { ok: false, error: { code: "cron.not_configured", userMessage: "CRON_SECRET is not set." }, meta: { correlationId, generatedAt: new Date().toISOString() } },
      { status: 503 },
    );
  }

  // Settled separately so a failure in one job never hides the other's work.
  const [drained, released] = await Promise.allSettled([drainRetryQueue({ limit: 50 }), retryReleaseEmails()]);
  const result = drained.status === "fulfilled"
    ? drained.value
    : { total: 0, succeeded: 0, failedTerminal: 0, deferred: 0, interrupted: 0, perRow: [] };
  const releaseEmails = released.status === "fulfilled" ? released.value : { subjects: 0, cancelled: 0, failed: true };
  return apiOk(
    {
      ran: true,
      summary: `Drained ${result.total} pending retry row(s) · ${result.succeeded} recovered · ${result.failedTerminal} terminal · release emails retried for ${releaseEmails.subjects} subject(s).`,
      result,
      releaseEmails,
    },
    { correlationId, safetyContract: "notification_read_only" },
  );
}

export const GET = withEngineRun("/api/notifications/cron-drain-retries", scheduledGET);
