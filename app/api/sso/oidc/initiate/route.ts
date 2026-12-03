/**
 * GET or POST /api/sso/oidc/initiate?iss=...&target_link_uri=...  — the "initiate login URI"
 * (OpenID Connect Core 1.0 §4, third-party-initiated login). Okta, Microsoft Entra My Apps and other
 * portals call it when someone clicks V19's app tile. V19 finds the one active connection with that
 * issuer and starts its own sign-in (state, nonce, PKCE); nothing in this request is trusted.
 */
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { safeCallback, startFromIdentityProvider } from "@/lib/identity/oidc/tenantSsoService";
import { ssoOrigin, ssoRedirectUri, tenantSsoDeps } from "@/lib/identity/oidc/tenantSsoDeps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** target_link_uri may be a full V19 URL or a path; only a same-site path is kept. */
function target(value: unknown, origin: string): string {
  if (typeof value !== "string" || !value) return "/control";
  if (value.startsWith("/")) return safeCallback(value);
  try { const u = new URL(value); return u.origin === origin ? safeCallback(u.pathname + u.search) : "/control"; } catch { return "/control"; }
}

async function initiate(request: NextRequest, params: { get(name: string): unknown }) {
  const origin = ssoOrigin() ?? request.nextUrl.origin;
  const back = (reason: string) => NextResponse.redirect(new URL(`/auth/sso?error=${encodeURIComponent(reason)}`, origin), 303);
  const redirectUri = ssoRedirectUri();
  if (!redirectUri) return back("sso.unavailable");
  const iss = params.get("iss");
  if (typeof iss !== "string" || !iss) return back("sso.no_provider_for_domain");
  if (!checkRateLimit(`sso-initiate:${iss.slice(0, 200)}`)) return back("sso.rate_limited");
  try {
    const r = await startFromIdentityProvider(tenantSsoDeps(), { issuer: iss, callbackUrl: target(params.get("target_link_uri"), origin), redirectUri, origin });
    return r.ok ? NextResponse.redirect(r.redirectUrl, 303) : back("sso.no_provider_for_domain");
  } catch {
    return back("sso.unavailable");
  }
}

export async function GET(request: NextRequest) {
  return initiate(request, request.nextUrl.searchParams);
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  return initiate(request, { get: (name: string) => form?.get(name) ?? request.nextUrl.searchParams.get(name) });
}
