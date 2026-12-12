/**
 * POST /api/hosting/agent/ci/report   Authorization: Bearer <server credential>
 * { jobId, log?, steps?, done?: { status, exitCode, reason } } — progress and the outcome of a test job.
 * Answers { cancel } so the runner stops a job someone cancelled in V19.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent } from "@/lib/hosting/hostingStore";
import { reportCiJob } from "@/lib/ci/ciJobs";
import { reportSandboxRun } from "@/lib/agentSandbox/sandboxStore";
import { isSandboxRunId } from "@/lib/agentSandbox/sandboxKernel";
import { reportRunnerDeploy } from "@/lib/runnerDeploy/runnerDeployStore";
import { isRunnerDeployJobId } from "@/lib/runnerDeploy/runnerDeployKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  const text = await request.text().catch(() => "");
  if (text.length > 1_100_000) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let body: Record<string, unknown> | null = null;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* invalid */ }
  const jobId = typeof body?.jobId === "string" ? body.jobId : "";
  if (!body || !/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    const done = body.done && typeof body.done === "object" ? body.done as { status?: unknown; exitCode?: unknown; reason?: unknown } : undefined;
    const result = await (isRunnerDeployJobId(jobId) ? reportRunnerDeploy : isSandboxRunId(jobId) ? reportSandboxRun : reportCiJob)(server, jobId, { log: body.log, steps: body.steps, done });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
    return NextResponse.json({ ok: true, data: { cancel: result.cancel } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "ci_unavailable" }, { status: 503, headers: noStore });
  }
}
