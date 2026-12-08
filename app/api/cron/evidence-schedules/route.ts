/**
 * GET/POST /api/cron/evidence-schedules (hourly). Builds, signs, keeps and delivers every evidence pack
 * whose period has finished (lib/compliance/evidenceScheduleService.ts). Each schedule is claimed
 * before it runs, so overlapping runs never deliver a period twice. The same run opens recurring access
 * reviews and sends one reminder per overdue review (lib/iam/accessReviewScheduleService.ts); the two
 * jobs are independent, so one failing never stops the other. It also tells owners and admins, once per
 * key, about API keys that expire within 14 days (lib/security/apiKeyExpiryNotices.ts).
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { evidenceSchedules } from "@/lib/compliance/evidenceScheduleServer";
import { accessReviewSchedules } from "@/lib/iam/accessGovernanceServer";
import { apiKeyExpiryNotices } from "@/lib/security/apiKeyExpiryNoticesServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/evidence-schedules", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  const [evidence, reviews, keys] = await Promise.all([
    evidenceSchedules.runDue().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
    accessReviewSchedules.runDue().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
    apiKeyExpiryNotices.runDue().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
  ]);
  const body = { ...(evidence.ok ? evidence.r : {}), accessReviews: reviews.ok ? reviews.r : "unavailable", apiKeyExpiryNotices: keys.ok ? keys.r : "unavailable", ranAt: new Date().toISOString() };
  if (!evidence.ok) return NextResponse.json({ ok: false, reason: "evidence_schedules_unavailable", ...body }, { status: 503 });
  const ok = reviews.ok && keys.ok;
  return NextResponse.json({ ok, ...body }, { status: ok ? 200 : 503 });
}
