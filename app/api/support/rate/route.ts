/**
 * POST /api/support/rate — "Did this solve it?" from the link under a V19 Support email.
 * Body: { token, value: "solved" | "not_solved", comment }. The signed token names one
 * conversation and reply. "Not solved" needs a short note, which V19 Support answers; a second
 * "not solved" on the same conversation passes it to a person.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { rateConversation } from "@/lib/supportAgent/conversation.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "no-store" };
const schema = z.object({ token: z.string().min(10).max(2_000), value: z.enum(["solved", "not_solved"]), comment: z.string().max(2_000).optional() }).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`support-rate:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
  try {
    const r = await rateConversation({ token: parsed.data.token, value: parsed.data.value, comment: parsed.data.comment ?? "" });
    if (r.kind === "invalid" || r.kind === "needs_comment") return NextResponse.json({ ok: false, error: r.kind }, { status: r.kind === "invalid" ? 400 : 422, headers: noStore });
    if (r.kind === "unavailable") return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
    // Chat shows the new answer in place; email customers get it by email as well.
    const extra = r.kind === "reopened" ? { reply: r.reply, ratingToken: r.ratingToken } : r.kind === "escalated" ? { reply: r.reply } : {};
    return NextResponse.json({ ok: true, result: r.kind, ...extra }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
  }
}
