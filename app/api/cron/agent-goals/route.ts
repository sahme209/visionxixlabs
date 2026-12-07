/**
 * GET/POST /api/cron/agent-goals (every 5 minutes). Runs one leg of each due background Agent goal,
 * as the person who started it, in Build mode on the Agent's own v19/ branches only
 * (lib/axiom/agentRuntime/goalRunner.ts). Each goal is claimed before its leg runs, so
 * overlapping runs never run it twice. Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runDueAgentGoals } from "@/lib/axiom/agentRuntime/goalRunnerServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/agent-goals", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const result = await runDueAgentGoals();
    return NextResponse.json({ ...result, ok: true, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "agent_goals_unavailable" }, { status: 503 });
  }
}
