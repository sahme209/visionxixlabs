/**
 * POST /api/status/unsubscribe?token=… — RFC 8058 one-click unsubscribe, posted by mail apps
 * from the List-Unsubscribe header. Cross-origin by design: the signed token is the only
 * authority, and the only thing it can do is stop status emails to its own address.
 */
import { NextResponse, type NextRequest } from "next/server";
import { unsubscribe } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get("token");
  try {
    const r = await unsubscribe(token);
    if (r === "invalid") return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
    if (r === "unavailable") return NextResponse.json({ ok: false, error: r }, { status: 503, headers: noStore });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
  }
}
