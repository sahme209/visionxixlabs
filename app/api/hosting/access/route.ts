/**
 * GET /api/hosting/access?app=<id>&slot=<slot>&host=<address>&next=<path>
 *
 * Sign in with V19 for a V19 Hosting protected address. The app's server sends visitors without a valid cookie here.
 * Not signed in: to V19's sign-in page, then back here. Signed in with every workspace rule passing (session length,
 * sign-outs, company sign-in, IP allow list) and in the app's workspace: back to the address with a 2-minute token
 * its server turns into a 12-hour cookie for that address only. Anyone else gets a plain page that names nothing
 * about the app. Rules in lib/hosting/hostingMemberAccess.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { ACCESS_REFUSAL_TEXT, accessRequestOf } from "@/lib/hosting/hostingMemberAccess";
import { grantMemberAccess } from "@/lib/hosting/hostingMemberAccessStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "private, no-store", "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };

function page(message: string, status: number) {
  const html = `<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content=noindex><title>V19</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#111;color:#eee"><main style="max-width:32rem;padding:2rem;text-align:center"><h1 style="font-size:1.25rem;font-weight:600">Can't open this address</h1><p style="color:#aaa;line-height:1.5">${message}</p><p><a style="color:#eee" href="/control/hosting">Open V19 Hosting</a></p></main></body></html>`;
  return new NextResponse(html, { status, headers: HEADERS });
}

export async function GET(request: NextRequest) {
  const req = accessRequestOf(request.nextUrl.searchParams);
  if (!req) return page("This sign-in link is incomplete. Open the address again.", 400);
  const c = await currentContext().catch(() => null);
  if (!c?.isAuthenticated) {
    const back = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    return NextResponse.redirect(new URL(`/auth/signin?callbackUrl=${encodeURIComponent(back)}`, request.nextUrl.origin), { status: 303, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!c.organizationId || !c.userId || !c.roles.length) return page(ACCESS_REFUSAL_TEXT.not_member, 403);
  try {
    const r = await grantMemberAccess({ organizationId: String(c.organizationId), userId: String(c.userId) }, req);
    if (!r.ok) return page(ACCESS_REFUSAL_TEXT[r.refusal], r.refusal === "sign_in_unavailable" ? 503 : 403);
    return NextResponse.redirect(r.location, { status: 303, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch {
    return page(ACCESS_REFUSAL_TEXT.sign_in_unavailable, 503);
  }
}
