/**
 * GET /api/cron/workforce-daily-digest — Phase 627 · daily.
 *
 * Once per day, walks active workspaces and rolls up the last 24h
 * of workforce signals into a per-workspace digest row. The digest
 * is the surface external consumers (Slack, email, exec dashboard)
 * subscribe to instead of polling individual engineer rows.
 *
 * Auth: Bearer CRON_SECRET (lib/cron/cronAuth); refused when the secret is unset.
 */

import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { buildDailyDigest, persistDailyDigest, readDailyDigest } from "@/lib/workforce/domains/dailyDigest";
import { readSlackConfig, postSlackMessage } from "@/lib/workforce/domains/slackNotify";
import { mayDeliverTenantNotification } from "@/lib/governance/intelligence/enrolledRefusal";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

const HARD_DEADLINE_MS = 110_000;
const ACTIVE_WINDOW_DAYS = 30;

async function scheduledGET(req: NextRequest) {
  // Sends messages to every workspace's Slack: never run it without the cron secret.
  const expected = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!expected || !cronBearerMatches(auth, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const since = new Date(Date.now() - ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  let activeOrgRows: Array<{ organizationId: string }> = [];
  try {
    const grouped = await prisma.cloudAccount.groupBy({
      by: ["organizationId"],
      where: { connectedAt: { gte: since } },
      _count: { _all: true },
    });
    activeOrgRows = grouped as unknown as typeof activeOrgRows;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/relation .* does not exist|table .* does not exist/i.test(msg)) {
      return NextResponse.json({ ok: true, digested: 0, migrationPending: true });
    }
    throw err;
  }

  if (activeOrgRows.length === 0) {
    return NextResponse.json({ ok: true, digested: 0, workspaces: 0, digestedAt: new Date().toISOString() });
  }

  let digested = 0;
  let failed = 0;
  let slackNotified = 0;
  let slackFailed = 0;
  for (const org of activeOrgRows) {
    if (Date.now() - startedAt > HARD_DEADLINE_MS) break;
    try {
      const counts = await buildDailyDigest(org.organizationId);
      await persistDailyDigest(org.organizationId, counts);
      digested += 1;

      // Phase 635: fan out to Slack when this workspace has a webhook
      // configured AND the digest outcome crosses the operator's threshold.
      // Best-effort — Slack failures log and continue. The digest row
      // itself already landed above; this is just the notification layer.
      try {
        const slackConfig = await readSlackConfig(org.organizationId);
        if (slackConfig && slackConfig.enabled) {
          const digest = await readDailyDigest(org.organizationId);
          if (digest) {
            const shouldNotify =
              slackConfig.minOutcome === "active"
                ? digest.outcome === "active" || digest.outcome === "critical"
                : digest.outcome === "critical";
            // Governance F17: while enrolled, only a critical digest is sent.
            if (shouldNotify && await mayDeliverTenantNotification(org.organizationId, { outcome: digest.outcome })) {
              const title = digest.outcome === "critical"
                ? "🚨 Workforce digest · critical"
                : "ℹ️ Workforce digest · active";
              const result = await postSlackMessage(slackConfig, digest.narrative, title);
              if (result.ok) slackNotified += 1;
              else slackFailed += 1;
            }
          }
        }
      } catch (err) {
        // Never let Slack take down the cron.
        console.warn("[workforce-daily-digest:slack]", org.organizationId, "fan-out failed:", err instanceof Error ? err.message : err);
        slackFailed += 1;
      }
    } catch (err) {
      console.warn("[workforce-daily-digest]", org.organizationId, "failed:", err instanceof Error ? err.message : err);
      failed += 1;
    }
  }

  return NextResponse.json({
    ok: true,
    workspaces: activeOrgRows.length,
    digested,
    failed,
    slackNotified,
    slackFailed,
    durationMs: Date.now() - startedAt,
    digestedAt: new Date().toISOString(),
  });
}

export const GET = withEngineRun("/api/cron/workforce-daily-digest", scheduledGET);
