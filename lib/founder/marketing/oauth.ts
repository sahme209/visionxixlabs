/**
 * OAuth 2.0 for the marketing channels that sign in a person's account (X, LinkedIn). Pure: builds
 * the authorize URL and token requests and reads token answers; the routes and credential store do
 * the I/O. X apps created from December 1, 2026 only offer OAuth 2.0 (PKCE, rotating refresh
 * tokens); LinkedIn page tokens last 60 days and come with a refresh token only for approved apps.
 */
import { createHash, randomBytes } from "node:crypto";

export type OAuthChannel = "x" | "linkedin";
export const OAUTH_CHANNELS: readonly OAuthChannel[] = ["x", "linkedin"];
export const isOAuthChannel = (v: string): v is OAuthChannel => (OAUTH_CHANNELS as readonly string[]).includes(v);

interface Provider { authorize: string; token: string; scopes: readonly string[]; pkce: boolean; basicAuth: boolean }

export const PROVIDERS: Record<OAuthChannel, Provider> = {
  // tweet.write to post, users.read is required alongside it, offline.access returns a refresh token.
  x: { authorize: "https://x.com/i/oauth2/authorize", token: "https://api.x.com/2/oauth2/token", scopes: ["tweet.read", "tweet.write", "users.read", "offline.access"], pkce: true, basicAuth: true },
  // Community Management API: post as the company page, read its posts.
  linkedin: { authorize: "https://www.linkedin.com/oauth/v2/authorization", token: "https://www.linkedin.com/oauth/v2/accessToken", scopes: ["w_organization_social", "r_organization_social"], pkce: false, basicAuth: false },
};

/** Refresh when less than this is left, so a post never goes out with a token about to lapse. */
export const REFRESH_MARGIN_MS = 10 * 60_000;

export interface ClientKeys { clientId: string; clientSecret: string }
export interface TokenSet { accessToken: string; refreshToken?: string; expiresAt: string }

const b64url = (buf: Buffer) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A random state value and PKCE verifier/challenge pair (S256). */
export function newAuthRequest(): { state: string; verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(48));
  return { state: b64url(randomBytes(24)), verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

export function redirectUri(origin: string, channel: OAuthChannel): string {
  return `${origin.replace(/\/$/, "")}/api/founder/marketing/oauth/${channel}/callback`;
}

export function authorizeUrl(channel: OAuthChannel, clientId: string, redirect: string, state: string, challenge: string): string {
  const p = PROVIDERS[channel];
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirect, scope: p.scopes.join(" "), state });
  if (p.pkce) { q.set("code_challenge", challenge); q.set("code_challenge_method", "S256"); }
  return `${p.authorize}?${q.toString()}`;
}

/** The token endpoint call for an authorization code or a refresh token. */
export function tokenRequest(
  channel: OAuthChannel,
  client: ClientKeys,
  grant: { code: string; redirect: string; verifier: string } | { refreshToken: string },
): { url: string; headers: Record<string, string>; body: string } {
  const p = PROVIDERS[channel];
  const form = new URLSearchParams();
  if ("code" in grant) {
    form.set("grant_type", "authorization_code"); form.set("code", grant.code); form.set("redirect_uri", grant.redirect);
    if (p.pkce) form.set("code_verifier", grant.verifier);
  } else {
    form.set("grant_type", "refresh_token"); form.set("refresh_token", grant.refreshToken);
  }
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (p.basicAuth) headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`).toString("base64")}`;
  else { form.set("client_id", client.clientId); form.set("client_secret", client.clientSecret); }
  if (p.basicAuth) form.set("client_id", client.clientId);
  return { url: p.token, headers, body: form.toString() };
}

/** Reads a token answer. A refresh answer without a new refresh token keeps the old one. */
export function parseTokenAnswer(json: unknown, now: Date, previousRefresh?: string): TokenSet | null {
  if (!json || typeof json !== "object") return null;
  const j = json as Record<string, unknown>;
  const access = j.access_token, expires = j.expires_in, refresh = j.refresh_token;
  if (typeof access !== "string" || access.length < 10 || access.length > 4000) return null;
  const seconds = typeof expires === "number" && expires > 0 ? expires : 2 * 3600;
  const refreshToken = typeof refresh === "string" && refresh.length >= 10 && refresh.length <= 4000 ? refresh : previousRefresh;
  return { accessToken: access, ...(refreshToken ? { refreshToken } : {}), expiresAt: new Date(now.getTime() + seconds * 1000).toISOString() };
}

export type TokenState = "fresh" | "refresh" | "expired";

/** Whether a stored token can be used as is, should be refreshed first, or needs the founder to reconnect. */
export function tokenState(t: Pick<TokenSet, "expiresAt" | "refreshToken">, now: Date): TokenState {
  const left = Date.parse(t.expiresAt) - now.getTime();
  if (Number.isNaN(left)) return t.refreshToken ? "refresh" : "expired";
  if (left > REFRESH_MARGIN_MS) return "fresh";
  return t.refreshToken ? "refresh" : "expired";
}
