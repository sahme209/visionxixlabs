/**
 * POST /api/support/confirm-refund — runs a refund V19 Support offered.
 * Body: { token, source: "email" | "chat" }. The token was sent only to the workspace
 * owner/admin's stored email (email) or shown in their own signed-in chat (chat, which
 * also requires that same session). The policy is re-checked with fresh records.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { executeConfirmedRefund } from "@/lib/supportAgent/refund.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };
const schema = z.object({ token: z.string().min(10).max(2_000), source: z.enum(["email", "chat"]) }).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`support-refund:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  const ctx = await currentContext();
  const result = await executeConfirmedRefund(parsed.data.token, {
    requireSession: parsed.data.source === "chat",
    sessionUserId: ctx.sessionUserId ? String(ctx.sessionUserId) : null,
  });
  return NextResponse.json(result, { status: result.ok ? 200 : result.error === "payment_unavailable" ? 503 : 409, headers: noStore });
}
