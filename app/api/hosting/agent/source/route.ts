/**
 * GET /api/hosting/agent/source?rollout=<id>   Authorization: Bearer <server credential>
 * The source of one commit a server must build (a rollout waiting on that server), as an uncompressed tar with
 * the repository at its root. V19 downloads it with the workspace's GitHub App; the server never holds a GitHub token.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgent, sourceArchiveFor } from "@/lib/hosting/hostingStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  const rolloutId = request.nextUrl.searchParams.get("rollout") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(rolloutId)) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    const result = await sourceArchiveFor(server, rolloutId);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
    return new Response(new Uint8Array(result.tar), { headers: { ...noStore, "Content-Type": "application/x-tar", "Content-Length": String(result.tar.length) } });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
