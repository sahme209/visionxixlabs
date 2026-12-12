/**
 * GET/POST /api/cron/agent-connector-checks — hourly, checks the Agent's connectors again with their saved
 * sign-ins (connectorRecheck.ts): working ones once an hour, broken ones every 6 hours. A connection that
 * breaks moves under Needs you and owners and admins get an email; one that works again is switched back
 * on and they hear that too. Bearer CRON_SECRET; 503 when unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";
import { runConnectorRechecks } from "@/lib/integrations/connectorMarketplace/connectorRecheck.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function scheduledGET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  const result = await runConnectorRechecks(new Date(), AbortSignal.timeout(50_000)).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, reason: "connectors_unavailable" }, { status: 503 });
  return NextResponse.json({ ok: true, ...result });
}

export const GET = withEngineRun("/api/cron/agent-connector-checks", scheduledGET);
