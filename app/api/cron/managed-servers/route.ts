import { NextResponse, type NextRequest } from "next/server";
import { awsManagedMachines, managedAwsConfig } from "@/lib/hosting/managedServerAws";
import { reconcileManagedServers } from "@/lib/hosting/managedServerStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Every 10 minutes: starts the AWS machine for each newly paid V19-run server, stops machines whose
 * paid time (and grace) ended, deletes them after the hold, and sends renewal reminders.
 * Refuses without CRON_SECRET. Without V19's AWS settings nothing is launched.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const cfg = managedAwsConfig();
  try {
    const machines = cfg ? await awsManagedMachines(cfg) : null;
    return NextResponse.json({ ok: true, ...(await reconcileManagedServers(machines)) });
  } catch {
    return NextResponse.json({ ok: false, error: "managed_servers_unavailable" }, { status: 503 });
  }
}

export const GET = withEngineRun("/api/cron/managed-servers", scheduledGET);
