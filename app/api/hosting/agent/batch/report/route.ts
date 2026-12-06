/**
 * POST /api/hosting/agent/batch/report   Authorization: Bearer <server credential>
 * { taskRunId, log?, done?: { status, exitCode, reason } } — progress (keeps the lease) and the outcome of one
 * V19 Batch task attempt. 200 { cancel } tells the server to stop the container.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent } from "@/lib/hosting/hostingStore";
import { reportBatchTask } from "@/lib/batch/batchStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  const body = await request.json().catch(() => null) as { taskRunId?: unknown; log?: unknown; done?: unknown } | null;
  if (!body || typeof body.taskRunId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.taskRunId)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  try {
    const done = body.done && typeof body.done === "object" && !Array.isArray(body.done) ? body.done as Record<string, unknown> : undefined;
    const r = await reportBatchTask(server, body.taskRunId, { log: body.log, done });
    return r.ok ? NextResponse.json({ ok: true, data: r.data }, { headers: noStore }) : NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "batch_unavailable" }, { status: 503, headers: noStore });
  }
}
