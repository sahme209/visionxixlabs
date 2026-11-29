import { NextResponse, type NextRequest } from "next/server";
import { runAutomaticTopUps } from "@/lib/billing/automaticTopUpRun";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Every 30 minutes: tops up workspaces at or below their automatic top-up trigger. Refuses without CRON_SECRET. */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await runAutomaticTopUps()) });
}
