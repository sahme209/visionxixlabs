/**
 * GET|POST|HEAD /api/watch/heartbeat/<token>[?status=ok|fail|start]
 * A scheduled job calls this when it finishes (V19 Watch heartbeats). No sign-in: the token is the secret. Unknown
 * tokens answer 404 with nothing stored. The body is never read.
 */
import { NextResponse, type NextRequest } from "next/server";
import { pingKind } from "@/lib/watch/watchHeartbeats";
import { recordPing } from "@/lib/watch/watchHeartbeatStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

async function handle(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kind = pingKind(req.nextUrl.searchParams.get("status"));
  if (!kind) return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400, headers });
  const r = await recordPing(token, kind);
  if (r === "unknown") return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers });
  if (r === "unavailable") return NextResponse.json({ ok: false, error: "heartbeat_unavailable" }, { status: 503, headers });
  return NextResponse.json({ ok: true }, { headers });
}

export const GET = handle;
export const POST = handle;
export const HEAD = handle;
