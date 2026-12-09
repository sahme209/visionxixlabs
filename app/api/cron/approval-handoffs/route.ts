/**
 * GET/POST /api/cron/approval-handoffs (every 5 minutes). Checks every active approval hand-off and, where
 * every condition holds, approves the deploy on the approver's behalf (lib/approvalHandoff/handoffServer.ts).
 * It never rejects anything. Bearer CRON_SECRET; 503 when the secret is unset. V19_APPROVAL_HANDOFFS=off stops it.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runApprovalHandoffs } from "@/lib/approvalHandoff/handoffServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/approval-handoffs", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const result = await runApprovalHandoffs();
    return NextResponse.json({ ...result, ok: true, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "approval_handoffs_unavailable" }, { status: 503 });
  }
}
