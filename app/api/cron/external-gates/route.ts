/**
 * GET/POST /api/cron/external-gates — every minute, reports V19 decisions to
 * deployments waiting in other CI/CD systems (Azure DevOps checks), retries
 * failed reports and gives up on expired job tokens. Also moves deploy lanes on
 * (lib/deployLanes/laneStore.ts sweepDeployLanes) and says when a booked deploy
 * slot opens or passed with no deploy (lib/deployCalendar/slotSignalsServer.ts).
 * Bearer CRON_SECRET guard;
 * 503 when unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { sweepExternalGates } from "@/lib/externalGates/externalGateService";
import { sweepDeployLanes } from "@/lib/deployLanes/laneStore";
import { sweepSlotSignals } from "@/lib/deployCalendar/slotSignalsServer";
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
  const signal = AbortSignal.timeout(55_000);
  // Deploy lanes ride the same every-minute run: free finished holds, move lines on, raise overlaps.
  // The two sweeps are independent, so a failing gate sweep never stops lanes moving (or the reverse).
  const [gates, lanes, slots] = await Promise.allSettled([sweepExternalGates(new Date(), signal), sweepDeployLanes(new Date(), signal), sweepSlotSignals(new Date(), signal)]);
  const slotSignals = slots.status === "fulfilled" ? slots.value : null;
  if (gates.status === "rejected") return NextResponse.json({ ok: false, reason: "external_gates_unavailable", lanes: lanes.status === "fulfilled" ? lanes.value : null, slotSignals }, { status: 503 });
  return NextResponse.json({ ok: true, ...gates.value, lanes: lanes.status === "fulfilled" ? lanes.value : null, slotSignals });
}

export const GET = withEngineRun("/api/cron/external-gates", scheduledGET);
