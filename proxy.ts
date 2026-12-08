import { automaticTopUpSetupPath, automaticTopUpSetupPublishableKey } from "./lib/billing/automaticTopUpSetupPage";
import { isolatedHttpAllowed, isolatedRuntimeRequested } from "./lib/billing/isolatedApplication/runtime";
import { NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { isSignedInHomeToken } from "./lib/auth/signedInHome";
import type { NextRequest } from "next/server";
import { backOfficeAllowlist, backOfficeProxyDecision, cookieName, ENTRY_COOKIE, ENTRY_TTL_SECONDS, isBackOfficePath, STEP_UP_COOKIE } from "./lib/backOffice/backOfficeKernel";
import { ipAllowed, parseAllowedCidrs } from "./lib/security/ipAllowlist";
import { clientIp } from "./lib/http/clientIp";

const ALLOWED_DESKTOP_ORIGINS = new Set([
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "http://localhost:1420",
  "http://localhost:5173",
]);

function applySecurityHeaders(response: NextResponse, stripeSetup = false): NextResponse {
  response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), payment=(self \"https://js.stripe.com\"), usb=()");
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; style-src-elem 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; font-src 'self' data:; connect-src 'self' https:; frame-src 'self' data: blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'self';"
      .replace("script-src 'self'", stripeSetup ? "script-src 'self' https://js.stripe.com https://*.js.stripe.com" : "script-src 'self'")
      .replace("frame-src 'self'", stripeSetup ? "frame-src 'self' https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com" : "frame-src 'self'"),
  );
  return response;
}

async function rootEntry(request: NextRequest): Promise<NextResponse> {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET }).catch(() => null);
  if (isSignedInHomeToken(token)) {
    const destination = request.nextUrl.clone();
    destination.pathname = "/control";
    destination.search = "";
    const redirect = NextResponse.redirect(destination, 307);
    redirect.headers.set("Cache-Control", "private, no-store");
    return applySecurityHeaders(redirect);
  }
  return handle(request);
}

/** Typed addresses for starting or signing in, and where each one goes. */
export const TYPED_START_ADDRESSES: Readonly<Record<string, string>> = {
  "/signup": "/start", "/sign-up": "/start", "/register": "/start", "/get-started": "/start",
  "/getting-started": "/start", "/trial": "/start",
  "/login": "/auth/signin", "/signin": "/auth/signin", "/sign-in": "/auth/signin",
};

export function proxy(request: NextRequest): NextResponse | Promise<NextResponse> {
  // The public home is static; a signed-in visitor is sent to the workspace here,
  // per request, so the shared cached page never carries one user's redirect.
  if (request.nextUrl.pathname === "/" && (request.method === "GET" || request.method === "HEAD") && !isolatedRuntimeRequested()) return rootEntry(request);
  return handle(request);
}

/**
 * Back office lock, outer layers (lib/backOffice/backOfficeKernel.ts): cron calls need the cron
 * secret, founder/admin paths are hidden behind the private entrance and the optional network
 * allow list. Hidden requests get the site's ordinary 404 page. The server gate still checks the
 * owner sign-in and passkey on every page and API call; this only hides the doors.
 */
function backOfficeGuard(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  const secure = request.nextUrl.protocol === "https:";
  const allowlist = backOfficeAllowlist(process.env, parseAllowedCidrs);
  const networkAllowed = !allowlist.invalid && ipAllowed(allowlist.cidrs, clientIp(request));
  const decision = backOfficeProxyDecision({
    pathname,
    env: process.env,
    entryCookie: request.cookies.get(cookieName(ENTRY_COOKIE, secure))?.value,
    stepUpCookie: request.cookies.get(cookieName(STEP_UP_COOKIE, secure))?.value,
    userAgent: (request.headers.get("user-agent") ?? "").slice(0, 512),
    authorization: request.headers.get("authorization"),
    networkAllowed,
    nowMs: Date.now(),
  });
  if (decision.kind === "pass") return null;
  if (decision.kind === "enter") {
    const destination = request.nextUrl.clone();
    destination.pathname = decision.target;
    const redirect = NextResponse.redirect(destination, 303);
    redirect.cookies.set(cookieName(ENTRY_COOKIE, secure), decision.entryToken, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: ENTRY_TTL_SECONDS });
    redirect.headers.set("Cache-Control", "private, no-store");
    const response = applySecurityHeaders(redirect);
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }
  const root = isBackOfficePath(pathname) ? pathname.split("/").slice(0, pathname.startsWith("/api/") ? 3 : 2).join("/") : pathname.startsWith("/api/cron") ? "/api/cron" : "entrance";
  console.warn(JSON.stringify({ event: "back_office.hidden", reason: decision.reason, root, method: request.method }));
  const hidden = request.nextUrl.clone();
  hidden.pathname = "/__v19_not_found";
  hidden.search = "";
  const response = NextResponse.rewrite(hidden, { status: 404 });
  response.headers.set("Cache-Control", "private, no-store");
  return applySecurityHeaders(response);
}

function handle(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if ((isolatedRuntimeRequested() && request.headers.has("next-action")) || !isolatedHttpAllowed(pathname, request.method)) return applySecurityHeaders(NextResponse.json({ ok: false, error: "isolated_entrypoint_unsupported" }, { status: 503 }));
  const guarded = backOfficeGuard(request);
  if (guarded) return guarded;
  const origin = request.headers.get("origin");
  const desktopOrigin = origin && ALLOWED_DESKTOP_ORIGINS.has(origin) ? origin : null;

  const governanceRouteMigrations: Record<string, string> = {
    "/dashboard/approvals": "/control/governance",
    "/dashboard/governance": "/control/governance",
    "/dashboard/settings": "/control/settings",
    "/dashboard/team": "/control/members",
    "/dashboard/github-app": "/admin/github-app",
    "/dashboard": "/control",
  };

  if (request.method === "OPTIONS" && pathname.startsWith("/api/")) {
    const preflight = new NextResponse(null, { status: 204 });
    if (desktopOrigin) {
      preflight.headers.set("Access-Control-Allow-Origin", desktopOrigin);
      preflight.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      preflight.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
      preflight.headers.set("Access-Control-Max-Age", "86400");
      preflight.headers.set("Vary", "Origin");
    }
    return applySecurityHeaders(preflight);
  }

  const migratedGovernanceRoute = governanceRouteMigrations[pathname];
  if (migratedGovernanceRoute) {
    const destination = request.nextUrl.clone();
    destination.pathname = migratedGovernanceRoute;
    if (pathname !== "/dashboard/team" && pathname !== "/dashboard/github-app") destination.search = "";
    return applySecurityHeaders(NextResponse.redirect(destination, 307));
  }

  // Addresses people type after a social post. Account creation starts in the
  // app, so the sign-up words all land on /start; the sign-in words on sign-in.
  const typedAddress = TYPED_START_ADDRESSES[pathname];
  if (typedAddress) {
    const destination = request.nextUrl.clone();
    destination.pathname = typedAddress;
    destination.search = "";
    return applySecurityHeaders(NextResponse.redirect(destination, 307));
  }

  // The downloadable app is the canonical operational product. Keep the
  // hosted API/control plane available to desktop clients, but do not expose
  // live cloud operations through browser pages.
  const isWebOperationsRoute =
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/") ||
    pathname === "/operator" ||
    pathname.startsWith("/operator/");

  const isBrowserSignupPage = pathname === "/auth/signup";
  const isBrowserSigninPage = pathname === "/auth/signin";
  const requestedReturnPath =
    request.nextUrl.searchParams.get("callbackUrl") ??
    request.nextUrl.searchParams.get("redirect") ??
    "";
  const isApprovedBrowserAuthFlow =
    requestedReturnPath.startsWith("/desktop/") ||
    requestedReturnPath.startsWith("/accept-invite/") ||
    requestedReturnPath.startsWith("/admin/");

  // A callbackUrl/redirect value that resolves to a different origin than
  // this request is never a legitimate same-site return path — treat it
  // the same as any other unapproved browser operations access rather
  // than letting the sign-in page render and potentially honor it later.
  const isExternalReturnPath = (() => {
    if (!requestedReturnPath) return false;
    try {
      return new URL(requestedReturnPath, request.nextUrl.origin).origin !== request.nextUrl.origin;
    } catch {
      return false;
    }
  })();

  // A browser can authenticate an identity and open the lightweight web
  // companion. New account creation remains desktop-initiated so it is bound
  // to a short-lived device pairing challenge rather than becoming an
  // unrestricted signup API.
  if (
    isWebOperationsRoute ||
    (isBrowserSignupPage && !isApprovedBrowserAuthFlow) ||
    (isBrowserSigninPage && isExternalReturnPath)
  ) {
    const destination = request.nextUrl.clone();
    // A sign-up link opened in a browser lands on /start, which explains that
    // accounts are created from the app and how long each step takes.
    destination.pathname = isBrowserSignupPage && !isWebOperationsRoute ? "/start" : "/download";
    destination.search = "";
    destination.searchParams.set("from", pathname);
    return applySecurityHeaders(NextResponse.redirect(destination, 307));
  }

  const requestHeaders = new Headers(request.headers);
  // Derived here, never trusted from a caller. Used only for sign-in navigation.
  requestHeaders.set("x-axiom-cockpit-path", `${pathname}${request.nextUrl.search}`);
  const response = NextResponse.next({ request: { headers: requestHeaders } });

  if (desktopOrigin && pathname.startsWith("/api/")) {
    response.headers.set("Access-Control-Allow-Origin", desktopOrigin);
    response.headers.set("Vary", "Origin");
  }

  return applySecurityHeaders(response, pathname === automaticTopUpSetupPath && automaticTopUpSetupPublishableKey() !== null);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
