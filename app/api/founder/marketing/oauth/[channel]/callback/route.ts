import { NextResponse, type NextRequest } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { readClientKeys, saveChannelToken } from "@/lib/founder/marketing/credentials.server";
import { audit } from "@/lib/founder/marketing/marketingRun.server";
import { isOAuthChannel, parseTokenAnswer, redirectUri, tokenRequest } from "@/lib/founder/marketing/oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OAUTH_COOKIE = "v19_mk_oauth";

/**
 * GET: where X or LinkedIn sends the founder back after Allow. Checks the one-time state against the
 * cookie, swaps the code for a token, stores it encrypted, and returns to /founder/marketing. Only
 * the outcome (never a token) is audited.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ channel: string }> }): Promise<NextResponse> {
  const { channel } = await ctx.params;
  const done = (q: string) => {
    const r = NextResponse.redirect(new URL(`/founder/marketing?${q}`, request.nextUrl.origin), 303);
    r.cookies.set(OAUTH_COOKIE, "", { maxAge: 0, path: "/api/founder/marketing/oauth" });
    r.headers.set("Cache-Control", "private, no-store");
    return r;
  };
  const founder = await founderContext();
  if (!founder || !isOAuthChannel(channel)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const fail = async (reason: string) => { await audit("marketing.channel_connect_failed", { channel, reason }, founder.email); return done(`oauth_error=${channel}_${reason}`); };

  const q = request.nextUrl.searchParams;
  if (q.get("error")) return fail("declined");
  const [cChannel, cState, verifier] = (request.cookies.get(OAUTH_COOKIE)?.value ?? "").split(".");
  const code = q.get("code");
  if (!code || code.length > 2000 || cChannel !== channel || !cState || cState !== q.get("state") || !verifier) return fail("state_mismatch");

  const client = await readClientKeys(channel).catch(() => null);
  if (!client) return fail("app_missing");
  const req = tokenRequest(channel, client, { code, redirect: redirectUri(request.nextUrl.origin, channel), verifier });
  let json: unknown = null;
  try {
    const res = await fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return fail(`token_${res.status}`);
    json = await res.json();
  } catch { return fail("token_unreachable"); }
  const token = parseTokenAnswer(json, new Date());
  if (!token) return fail("token_unreadable");
  if (!(await saveChannelToken(channel, token, founder.email))) return fail("not_saved");
  await audit("marketing.channel_signed_in", { channel, expiresAt: token.expiresAt, renews: !!token.refreshToken }, founder.email);
  return done(`connected=${channel}`);
}
