/**
 * POST /api/status/subscription — from /status/subscription:
 * { action: "confirm" | "unsubscribe", token } or { action: "preferences", token, components: string[] }.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { confirmSubscription, savePreferences, unsubscribe } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };
const token = z.string().min(10).max(2_000);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["confirm", "unsubscribe"]), token }).strict(),
  z.object({ action: z.literal("preferences"), token, components: z.array(z.string().max(64)).max(32) }).strict(),
]);

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`status-subscription:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
  try {
    const d = parsed.data;
    const r = d.action === "confirm" ? await confirmSubscription(d.token) : d.action === "preferences" ? await savePreferences(d.token, d.components) : await unsubscribe(d.token);
    if (r === "invalid") return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
    if (r === "unavailable") return NextResponse.json({ ok: false, error: r }, { status: 503, headers: noStore });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
  }
}
