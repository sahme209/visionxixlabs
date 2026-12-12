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
import { runDigestSweep, type DigestOutcome } from "@/lib/workforce/domains/dailyDigestSweep";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

const HARD_DEADLINE_MS = 110_000;
const ACTIVE_WINDOW_DAYS = 30;

/** One workspace: write its digest, then tell its Slack when the outcome calls for it. */
async function digestWorkspace(organizationId: string): Promise<DigestOutcome> {
  const counts = await buildDailyDigest(organizationId);
  await persistDailyDigest(organizationId, counts);

  // Phase 635: fan out to Slack when this workspace has a webhook
  // configured AND the digest outcome crosses the operator's threshold.
  // Best-effort: the digest row already landed above.
  try {
    const slackConfig = await readSlackConfig(organizationId);
    if (!slackConfig || !slackConfig.enabled) return { digested: true, slack: "none" };
    const digest = await readDailyDigest(organizationId);
    if (!digest) return { digested: true, slack: "none" };
    const shouldNotify =
      slackConfig.minOutcome === "active"
        ? digest.outcome === "active" || digest.outcome === "critical"
        : digest.outcome === "critical";
    // Governance F17: while enrolled, only a critical digest is sent.
    if (!shouldNotify || !(await mayDeliverTenantNotification(organizationId, { outcome: digest.outcome }))) {
      return { digested: true, slack: "none" };
    }
    const title = digest.outcome === "critical"
      ? "🚨 Workforce digest · critical"
      : "ℹ️ Workforce digest · active";
    const sent = await postSlackMessage(slackConfig, digest.narrative, title);
    return { digested: true, slack: sent.ok ? "sent" : "failed" };
  } catch (err) {
    // Never let Slack take down the cron.
    console.warn("[workforce-daily-digest:slack]", organizationId, "fan-out failed:", err instanceof Error ? err.message : err);
    return { digested: true, slack: "failed" };
  }
}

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

  const result = await runDigestSweep(
    activeOrgRows.map((org) => org.organizationId),
    digestWorkspace,
    { budgetMs: HARD_DEADLINE_MS - (Date.now() - startedAt) },
  );

  return NextResponse.json({
    ok: true,
    ...result,
    durationMs: Date.now() - startedAt,
    digestedAt: new Date().toISOString(),
  });
}

export const GET = withEngineRun("/api/cron/workforce-daily-digest", scheduledGET);
