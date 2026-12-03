/**
 * POST /api/hosting/agent/enroll   { token, facts }
 * The hosting agent trades its one-time enrollment token for its own credential (returned once).
 */
import { NextResponse, type NextRequest } from "next/server";
import { enrollServer } from "@/lib/hosting/hostingStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const text = await request.text().catch(() => "");
  if (text.length > 8 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let body: Record<string, unknown> | null = null;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* invalid */ }
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const result = await enrollServer(token, body?.facts);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.error === "enrollment_invalid" ? 401 : 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { serverId: result.serverId, credential: result.credential } }, { headers: noStore });
}
