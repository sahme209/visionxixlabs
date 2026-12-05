/** POST /api/status/subscription — { action: "confirm" | "unsubscribe", token } from the button on /status/subscription. */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { confirmSubscription, unsubscribe } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };
const schema = z.object({ action: z.enum(["confirm", "unsubscribe"]), token: z.string().min(10).max(2_000) }).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`status-subscription:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
  try {
    const r = parsed.data.action === "confirm" ? await confirmSubscription(parsed.data.token) : await unsubscribe(parsed.data.token);
    if (r === "invalid") return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
    if (r === "unavailable") return NextResponse.json({ ok: false, error: r }, { status: 503, headers: noStore });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
  }
}
