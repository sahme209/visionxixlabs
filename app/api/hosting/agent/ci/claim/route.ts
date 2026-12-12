/**
 * POST /api/hosting/agent/ci/claim   Authorization: Bearer <server credential>
 * A V19 Runner asks for the next job of its workspace: a governed deploy for this server, a test job, or an Agent run. 200 { job } or 200 { job: null } when there is none
 * or the server isn't switched on for test jobs (cockpit → Runners).
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent } from "@/lib/hosting/hostingStore";
import { claimCiJob } from "@/lib/ci/ciJobs";
import { claimSandboxRun } from "@/lib/agentSandbox/sandboxStore";
import { claimRunnerDeploy } from "@/lib/runnerDeploy/runnerDeployStore";
import { serverPlatform } from "@/lib/runnerDeploy/windowsSteps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  try {
    // Governed deploys for this server first (a person waits on them), then test jobs; a server an admin switched
    // on for Agent runs takes one of those when nothing else waits.
    // A Windows runner takes deploys only: test jobs and Agent runs need the Linux test container.
    const windows = serverPlatform(server.facts) === "windows";
    const job = await claimRunnerDeploy(server) ?? (windows ? null : await claimCiJob(server) ?? await claimSandboxRun(server));
    return NextResponse.json({ ok: true, data: { job } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "ci_unavailable" }, { status: 503, headers: noStore });
  }
}
