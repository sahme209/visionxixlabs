/**
 * GET/POST /api/cron/v19-change-tickets — hourly: closes V19 change tickets whose outcome is known
 * (the deploy under it failed, its review period passed, or its window ended with no deploy) and
 * records the closure. Bearer CRON_SECRET guard; 503 when unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { sweepTickets } from "@/lib/changeTickets/v19/ticketHttp";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function scheduledGET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await sweepTickets(new Date())) });
  } catch {
    return NextResponse.json({ ok: false, reason: "change_tickets_unavailable" }, { status: 503 });
  }
}

export const GET = withEngineRun("/api/cron/v19-change-tickets", scheduledGET);
