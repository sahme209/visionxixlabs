/**
 * POST /api/hosting/agent/report   Authorization: Bearer <server credential>
 * Body: { facts?, rollouts?: [{ rolloutId, status: pulling|starting|healthy|failed, reason?, logTail? }] }
 * Log lines are trimmed and secret-looking values removed before they are stored.
 */
import { NextResponse, type NextRequest } from "next/server";
import { applyAgentReport, authenticateAgent } from "@/lib/hosting/hostingStore";
import { parseAgentReport } from "@/lib/hosting/hostingKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  const text = await request.text().catch(() => "");
  if (text.length > 256 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  const parsed = parseAgentReport(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers: noStore });
  try {
    const result = await applyAgentReport(server, parsed.facts, parsed.rollouts);
    return NextResponse.json({ ok: true, data: result }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
