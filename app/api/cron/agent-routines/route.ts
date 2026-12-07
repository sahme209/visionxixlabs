/**
 * GET/POST /api/cron/agent-routines (every 5 minutes). Runs each due Agent routine (scheduled task
 * or watch) once, as the person who set it up, read-only or proposal-only
 * (lib/axiom/agentRuntime/routineRunner.ts). Each routine is claimed before it runs, so
 * overlapping runs never run it twice. Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runDueAgentRoutines } from "@/lib/axiom/agentRuntime/routineRunnerServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/agent-routines", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const result = await runDueAgentRoutines();
    return NextResponse.json({ ...result, ok: true, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "agent_routines_unavailable" }, { status: 503 });
  }
}
