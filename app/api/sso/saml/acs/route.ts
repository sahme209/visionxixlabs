/**
 * POST /api/sso/saml/acs  (form: SAMLResponse, RelayState) — the Assertion Consumer Service URL.
 * Only answers to an AuthnRequest V19 sent for a live sign-in attempt are accepted. A response V19
 * did not ask for (the person clicked V19's tile in their identity provider's portal) is never
 * trusted: V19 reads which of its connections it names and starts a fresh, bound sign-in with that
 * connection instead. Success hands off a one-time ticket exactly like OIDC.
 */
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { completeSamlResponse, safeCallback, startFromIdentityProvider } from "@/lib/identity/oidc/tenantSsoService";
import { ssoOrigin, ssoRedirectUri, tenantSsoDeps } from "@/lib/identity/oidc/tenantSsoDeps";
import { providerIdFromEntityId, unsolicitedRoute } from "@/lib/identity/saml/tenantSaml";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const origin = ssoOrigin();
  const noStore = (res: NextResponse) => { res.headers.set("Cache-Control", "private, no-store"); res.headers.set("Referrer-Policy", "no-referrer"); return res; };
  const go = (path: string, hash?: string) => { const u = new URL(path, origin ?? request.nextUrl.origin); if (hash) u.hash = hash; return noStore(NextResponse.redirect(u, 303)); };
  if (!origin) return go("/auth/sso?error=sso.unavailable");
  const form = await request.formData().catch(() => null);
  const relayState = form?.get("RelayState"), samlResponse = form?.get("SAMLResponse");
  // V19's own RelayState is a long random value; an app tile sends none, or a default path the admin set.
  const fromTile = relayState === null || relayState === undefined || relayState === "" || (typeof relayState === "string" && relayState.startsWith("/"));
  if (fromTile) {
    const route = typeof samlResponse === "string" ? unsolicitedRoute(samlResponse) : null;
    const providerId = route ? providerIdFromEntityId(origin, route.audience) : null;
    const redirectUri = ssoRedirectUri();
    if (!route || !providerId || !redirectUri) return go("/auth/sso?error=sso.saml_response_invalid");
    if (!checkRateLimit(`sso-tile:${providerId}`)) return go("/auth/sso?error=sso.rate_limited");
    let started;
    try { started = await startFromIdentityProvider(tenantSsoDeps(), { providerId, samlIssuer: route.issuer, callbackUrl: safeCallback(relayState), redirectUri, origin }); }
    catch { started = { ok: false as const, reason: "sso.unavailable" }; }
    return started.ok ? noStore(NextResponse.redirect(started.redirectUrl, 303)) : go("/auth/sso?error=sso.no_provider_for_domain");
  }
  let r;
  try { r = await completeSamlResponse(tenantSsoDeps(), { relayState, samlResponse, origin }); }
  catch { r = { ok: false as const, reason: "sso.unavailable" }; }
  if (!r.ok) return go(`/auth/sso?error=${encodeURIComponent(r.reason)}`);
  if (r.kind === "test_passed") return go("/auth/sso?test=passed");
  return go("/auth/sso/complete", new URLSearchParams({ ticket: r.ticket, callbackUrl: r.callbackUrl }).toString());
}
