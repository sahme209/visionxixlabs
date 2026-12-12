/**
 * V19 Watch status page subscriptions.
 * POST { slug, email }               sends a confirm link (same answer whether or not already subscribed)
 * GET  ?confirm=<token>              confirms, then opens the page
 * GET  ?unsubscribe=<token>          stops the emails, then opens the page
 * POST ?unsubscribe=<token>          RFC 8058 one-click unsubscribe from the mail client
 */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { requestPageSubscription, applySubscriptionToken } from "@/lib/watch/watchPageIncidentStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

export async function GET(req: NextRequest): Promise<NextResponse> {
  const q = req.nextUrl.searchParams;
  const kind = q.has("confirm") ? "confirm" : q.has("unsubscribe") ? "unsubscribe" : null;
  if (!kind) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
  const r = await applySubscriptionToken(kind, q.get(kind));
  if (!("slug" in r)) return NextResponse.json({ ok: false, error: r.result }, { status: r.result === "invalid" ? 400 : 503, headers: noStore });
  return NextResponse.redirect(new URL(`/watch/${r.slug}?subscription=${r.result}`, req.nextUrl.origin), { status: 303, headers: noStore });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get("unsubscribe");
  if (token) {
    const r = await applySubscriptionToken("unsubscribe", token);
    return NextResponse.json({ ok: "slug" in r }, { status: "slug" in r ? 200 : r.result === "invalid" ? 400 : 503, headers: noStore });
  }
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  if (!checkRateLimit(`watch-subscribe:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: noStore });
  const body = (await req.json().catch(() => null)) as { slug?: unknown; email?: unknown } | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (!SLUG_RE.test(slug)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
  const r = await requestPageSubscription(slug, body?.email);
  const status = r === "check_email" ? 200 : r === "invalid_email" ? 400 : r === "not_found" ? 404 : 503;
  return NextResponse.json(r === "check_email" ? { ok: true } : { ok: false, error: r }, { status, headers: noStore });
}
