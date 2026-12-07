import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { founderContext } from "@/lib/founder/founderAccess";
import { draftHandOffReply, sendHandOffReply } from "@/lib/founder/founderHandOff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const leadId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("draft"), leadId }).strict(),
  z.object({ action: z.literal("send"), leadId, body: z.string().max(4_000), edited: z.boolean(), expectedVersion: z.number().int().min(0) }).strict(),
]);

/**
 * POST draft: V19's own model drafts the reply to a conversation V19 Support passed to the founder.
 * POST send: sends the founder-reviewed reply from V19 Support, then marks it answered. Founder only;
 * nothing is sent without this explicit request.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const founder = await founderContext();
  if (!founder) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > 6_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = schema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  if (!checkRateLimit(`founder-support-reply:${founder.email}`, 20)) return fail("rate_limited", 429);
  try {
    if (body.data.action === "draft") {
      const r = await draftHandOffReply(body.data.leadId);
      if (r.kind === "drafted") return NextResponse.json({ ok: true, data: { body: r.body } }, { headers: noStore });
      if (r.kind === "not_waiting") return fail("not_waiting", 409);
      if (r.kind === "ai_unavailable") return fail("v19_ai_unavailable", 503);
      return fail("draft_refused", 422, { reason: r.check.reason });
    }
    const r = await sendHandOffReply({ leadId: body.data.leadId, body: body.data.body, edited: body.data.edited, expectedVersion: body.data.expectedVersion, founderEmail: founder.email });
    if (r.kind === "sent") return NextResponse.json({ ok: true, data: { marked: r.marked, version: r.version } }, { headers: noStore });
    if (r.kind === "not_waiting") return fail("not_waiting", 409);
    if (r.kind === "not_sent") return fail("not_sent", 502);
    return fail("reply_refused", 422, { reason: r.check.reason, detail: r.check.detail });
  } catch {
    return fail("support_reply_unavailable", 503);
  }
}
