/**
 * GET/POST /api/cron/evidence-schedules (hourly). Builds, signs, keeps and delivers every evidence pack
 * whose period has finished (lib/compliance/evidenceScheduleService.ts). Each schedule is claimed
 * before it runs, so overlapping runs never deliver a period twice. The same run opens recurring access
 * reviews and sends one reminder per overdue review (lib/iam/accessReviewScheduleService.ts); the two
 * jobs are independent, so one failing never stops the other.
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { evidenceSchedules } from "@/lib/compliance/evidenceScheduleServer";
import { accessReviewSchedules } from "@/lib/iam/accessGovernanceServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = (req: NextRequest) => handle(req);
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${env.cronSecret}`) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  const [evidence, reviews] = await Promise.all([
    evidenceSchedules.runDue().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
    accessReviewSchedules.runDue().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
  ]);
  const body = { ...(evidence.ok ? evidence.r : {}), accessReviews: reviews.ok ? reviews.r : "unavailable", ranAt: new Date().toISOString() };
  if (!evidence.ok) return NextResponse.json({ ok: false, reason: "evidence_schedules_unavailable", ...body }, { status: 503 });
  return NextResponse.json({ ok: reviews.ok, ...body }, { status: reviews.ok ? 200 : 503 });
}
