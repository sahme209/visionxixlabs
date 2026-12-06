/**
 * GET /api/hosting/agent/desired   Authorization: Bearer <server credential>
 * What the hosting server should run, per slot: the image running now (current) and the one to roll out (next),
 * which preview slots to remove, how soon to ask again (3 seconds while something is rolling out or watched), and whether
 * this server also runs test jobs (V19 Runner) with which CPU and memory limits.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent, readDesiredState } from "@/lib/hosting/hostingStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  try {
    const state = await readDesiredState(server);
    return NextResponse.json({ ok: true, data: { serverId: server.id, ...state, ci: { enabled: server.ciEnabled, cpus: server.ciCpus, memoryMb: server.ciMemoryMb } } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
