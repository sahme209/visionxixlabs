/**
 * POST /api/hosting/agent/batch/claim   Authorization: Bearer <server credential>
 * A V19 Hosting server asks for the next V19 Batch task assigned to it (docs/product/v19-batch.md).
 * 200 { task } or { task: null }. Due schedules of the workspace become runs first.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent } from "@/lib/hosting/hostingStore";
import { claimBatchTask } from "@/lib/batch/batchStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  try {
    return NextResponse.json({ ok: true, data: { task: await claimBatchTask(server) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "batch_unavailable" }, { status: 503, headers: noStore });
  }
}
