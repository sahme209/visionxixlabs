/**
 * GET/POST /api/cron/v19-secrets — every 5 minutes, moves V19 Secrets forward: applies secret changes whose
 * approval came in (re-checking freezes and change windows), closes refused ones and discards their values,
 * emails owners and admins when a secret is due for rotation, and drops replaced values older than the 30-day
 * restore window. Bearer CRON_SECRET; 503 when unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { tickSecrets } from "@/lib/secrets/secretsStore";
import { secretsEnabled } from "@/lib/secrets/secretsKernel";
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
  if (!secretsEnabled()) return NextResponse.json({ ok: true, skipped: "secrets_switched_off" });
  const result = await tickSecrets(new Date(), AbortSignal.timeout(55_000)).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, reason: "secrets_unavailable" }, { status: 503 });
  return NextResponse.json({ ok: true, ...result });
}

export const GET = withEngineRun("/api/cron/v19-secrets", scheduledGET);
