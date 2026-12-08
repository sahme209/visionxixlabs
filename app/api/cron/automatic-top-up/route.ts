import { NextResponse, type NextRequest } from "next/server";
import { runAutomaticTopUps } from "@/lib/billing/automaticTopUpRun";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Every 30 minutes: tops up workspaces at or below their automatic top-up trigger. Refuses without CRON_SECRET. */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await runAutomaticTopUps()) });
}

export const GET = withEngineRun("/api/cron/automatic-top-up", scheduledGET);
