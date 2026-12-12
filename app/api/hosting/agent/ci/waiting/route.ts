/**
 * GET /api/hosting/agent/ci/waiting   Authorization: Bearer <server credential>
 * How many test jobs wait for this runner. A machine that is rented by the hour is started by a small scheduler
 * that asks this first (deploy/aws/ci-runner-starter.py), so the machine only runs when there is work.
 * 200 { waiting } (0 when the server isn't switched on for test jobs). Reads only; claims nothing.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent } from "@/lib/hosting/hostingStore";
import { waitingCiJobs } from "@/lib/ci/ciJobs";
import { waitingSandboxRuns } from "@/lib/agentSandbox/sandboxStore";
import { waitingRunnerDeploys } from "@/lib/runnerDeploy/runnerDeployStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  try {
    return NextResponse.json({ ok: true, data: { waiting: await waitingRunnerDeploys(server) + await waitingCiJobs(server) + await waitingSandboxRuns(server) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "ci_unavailable" }, { status: 503, headers: noStore });
  }
}
