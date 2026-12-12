import { NextResponse, type NextRequest } from "next/server";
import { managedAwsConfig } from "@/lib/hosting/managedServerAws";
import { awsHostedMachines } from "@/lib/ci/hostedRunnerAws";
import { reconcileHostedRunners } from "@/lib/ci/hostedRunnerStore";
import { balanceBilling } from "@/lib/ci/hostedRunnerBilling";
import { hostedRunnersLive } from "@/lib/ci/hostedRunners";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Every minute: holds or refuses each waiting test run of workspaces that use V19-hosted runners,
 * charges finished runs, starts a machine when held runs wait and removes it after two idle minutes.
 * Refuses without CRON_SECRET. Does nothing while V19_HOSTED_RUNNERS is off, and starts no machine
 * without V19's AWS settings. Runs are paid from the workspace's prepaid balance: a run waits until
 * its hold is taken, and its exact charge lands on the statement when it ends.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!hostedRunnersLive()) return NextResponse.json({ ok: true, off: true });
  const cfg = managedAwsConfig();
  try {
    const machines = cfg ? await awsHostedMachines(cfg) : null;
    return NextResponse.json({ ok: true, ...(await reconcileHostedRunners({ machines, billing: balanceBilling })) });
  } catch {
    return NextResponse.json({ ok: false, error: "hosted_runners_unavailable" }, { status: 503 });
  }
}

export const GET = withEngineRun("/api/cron/hosted-runners", scheduledGET);
