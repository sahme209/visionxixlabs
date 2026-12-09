/**
 * GET /api/hosting/agent/ci/source?job=<id>   Authorization: Bearer <server credential>
 * A short-lived GitHub download link for the exact commit of a test job this runner is running.
 * The runner downloads from GitHub directly; it never holds a GitHub token.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent } from "@/lib/hosting/hostingStore";
import { ciSourceLink } from "@/lib/ci/ciJobs";
import { sandboxSourceLink } from "@/lib/agentSandbox/sandboxStore";
import { isSandboxRunId } from "@/lib/agentSandbox/sandboxKernel";
import { runnerDeploySourceLink } from "@/lib/runnerDeploy/runnerDeployStore";
import { isRunnerDeployJobId } from "@/lib/runnerDeploy/runnerDeployKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  const jobId = request.nextUrl.searchParams.get("job") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    const result = await (isRunnerDeployJobId(jobId) ? runnerDeploySourceLink(server, jobId) : isSandboxRunId(jobId) ? sandboxSourceLink(server, jobId) : ciSourceLink(server, jobId));
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
    return NextResponse.json({ ok: true, data: { url: result.url } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "ci_unavailable" }, { status: 503, headers: noStore });
  }
}
