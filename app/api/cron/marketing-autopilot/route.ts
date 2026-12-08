import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runMarketingAutopilot } from "@/lib/founder/marketing/marketingRun.server";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

async function scheduledGET(request: NextRequest): Promise<Response> { return handle(request); }
export async function POST(request: NextRequest): Promise<Response> { return handle(request); }

/** Hourly marketing autopilot: drafts upcoming posts, sends due ones through official APIs. Requires the cron secret. */
async function handle(request: NextRequest): Promise<Response> {
  const secret = loadAppEnv().cronSecret;
  if (!secret) return NextResponse.json({ ok: false, error: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(request.headers.get("authorization"), secret)) return NextResponse.json({ ok: false, error: "cron_unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, data: await runMarketingAutopilot() });
  } catch {
    return NextResponse.json({ ok: false, error: "marketing_unavailable" }, { status: 503 });
  }
}

export const GET = withEngineRun("/api/cron/marketing-autopilot", scheduledGET);
