/**
 * GET/POST /api/cron/evidence-schedules (hourly). Builds, signs, keeps and delivers every evidence pack
 * whose period has finished (lib/compliance/evidenceScheduleService.ts). Each schedule is claimed
 * before it runs, so overlapping runs never deliver a period twice.
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { evidenceSchedules } from "@/lib/compliance/evidenceScheduleServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = (req: NextRequest) => handle(req);
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${env.cronSecret}`) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const r = await evidenceSchedules.runDue();
    return NextResponse.json({ ok: true, ...r, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "evidence_schedules_unavailable" }, { status: 503 });
  }
}
