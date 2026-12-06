import { NextResponse, type NextRequest } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { readClientKeys } from "@/lib/founder/marketing/credentials.server";
import { authorizeUrl, isOAuthChannel, newAuthRequest, redirectUri } from "@/lib/founder/marketing/oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OAUTH_COOKIE = "v19_mk_oauth";

/**
 * GET: the founder's Connect button for X or LinkedIn. Sends the founder to the channel's sign-in
 * page with a one-time state and PKCE verifier kept in a short-lived httpOnly cookie. Founder only.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ channel: string }> }): Promise<NextResponse> {
  const { channel } = await ctx.params;
  const back = (q: string) => NextResponse.redirect(new URL(`/founder/marketing?${q}`, request.nextUrl.origin), 303);
  const founder = await founderContext();
  if (!founder || !isOAuthChannel(channel)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const client = await readClientKeys(channel).catch(() => null);
  if (!client) return back(`oauth_error=${channel}_app_missing`);
  const a = newAuthRequest();
  const res = NextResponse.redirect(authorizeUrl(channel, client.clientId, redirectUri(request.nextUrl.origin, channel), a.state, a.challenge), 303);
  res.cookies.set(OAUTH_COOKIE, `${channel}.${a.state}.${a.verifier}`, {
    httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", maxAge: 600, path: "/api/founder/marketing/oauth",
  });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
