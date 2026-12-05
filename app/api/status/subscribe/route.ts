/**
 * POST /api/status/subscribe — { email }. Sends a confirm link; nothing else is sent until the
 * address confirms. The answer is the same whether or not the address is already subscribed.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { requestSubscription } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };
const schema = z.object({ email: z.string().min(3).max(254) }).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`status-subscribe:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_email" }, { status: 400, headers: noStore });
  try {
    const r = await requestSubscription(parsed.data.email);
    if (r === "invalid_email") return NextResponse.json({ ok: false, error: r }, { status: 400, headers: noStore });
    if (r === "unavailable") return NextResponse.json({ ok: false, error: r }, { status: 503, headers: noStore });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
  }
}
