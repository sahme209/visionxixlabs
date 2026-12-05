/**
 * POST /api/support/agent — in-app chat with V19 Support (an AI assistant).
 * Body: { message, conversationId?, email?, name? }
 * Signed-in visitors talk as their account; others give an email address so V19 Support
 * can follow up. Replies come back in the response; nothing is emailed for chat turns.
 * An answered reply also carries `ratingToken` for the in-chat "Did this solve it?" buttons.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { handleSupportMessage } from "@/lib/supportAgent/conversation.server";
import { containsSupportSecret } from "@/lib/support/secretQuestion";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };
const schema = z.object({
  message: z.string().trim().min(1).max(4_000),
  conversationId: z.string().min(1).max(64).optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  name: z.string().trim().max(120).optional(),
}).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`support-agent:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  if (containsSupportSecret(parsed.data.message)) return NextResponse.json({ ok: false, error: "secret_pasted" }, { status: 400, headers: noStore });
  const ctx = await currentContext();
  const sessionEmail = ctx.isAuthenticated && ctx.email ? String(ctx.email).toLowerCase() : null;
  const fromEmail = sessionEmail ?? parsed.data.email;
  if (!fromEmail) return NextResponse.json({ ok: false, error: "email_required" }, { status: 400, headers: noStore });
  try {
    const handled = await handleSupportMessage({
      channel: "chat", fromEmail, fromName: parsed.data.name ?? (ctx.isAuthenticated && ctx.displayName && ctx.displayName !== ctx.email ? String(ctx.displayName) : null),
      subject: "", text: parsed.data.message, sessionEmail, leadId: parsed.data.conversationId ?? null,
    });
    const r = handled.result;
    return NextResponse.json({ ok: true, conversationId: handled.leadId, reply: r.reply, status: r.status, refundConfirm: r.refundConfirm, ratingToken: handled.ratingToken }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "support_unavailable" }, { status: 503, headers: noStore });
  }
}
