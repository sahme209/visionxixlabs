/**
 * Sign-in for connectors (hosted MCP servers): an API token the admin pastes, or MCP OAuth
 * (protected-resource discovery, dynamic client registration, PKCE) through the official MCP SDK.
 *
 * Rules:
 * - Everything secret (token, OAuth client, access/refresh tokens, PKCE verifier) is stored as one
 *   AES-GCM envelope bound to "connector:<workspace>:<server id>", so it can't be moved to another
 *   row or workspace. It is never returned to any client.
 * - OAuth discovery and token requests only reach hosts that resolve to public addresses, with no
 *   redirects or cookies; the server itself is reached only at its stored https address.
 * - A pending sign-in is found by the SHA-256 of a 32-byte random state and expires after 10 minutes.
 */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { connectorCredentialContext as context } from "./connectorCredentialContext";
import { isNonPublicAddress } from "@/lib/security/publicAddress";

export const OAUTH_PENDING_MS = 10 * 60 * 1000;
const REFRESH_MARGIN_MS = 60 * 1000;
const MAX_TOKEN_CHARS = 4096;

export type StoredCredential =
  | { kind: "token"; token: string }
  | { kind: "oauth"; client?: OAuthClientInformationMixed; tokens?: OAuthTokens & { obtainedAt: number }; verifier?: string; pendingExpiresAt?: number };

/** Sealed with the workspace's own key when it has one (V19 Secrets helpers), otherwise V19's keys. */
export async function sealCredential(organizationId: string, serverId: string, credential: StoredCredential): Promise<string> {
  return encryptSecretValue(organizationId, JSON.stringify(credential), context(organizationId, serverId));
}

export async function openCredential(organizationId: string, serverId: string, ciphertext: string | null | undefined): Promise<StoredCredential | null> {
  if (!ciphertext) return null;
  try {
    const parsed = JSON.parse(await decryptSecretValue(organizationId, ciphertext, context(organizationId, serverId))) as StoredCredential;
    return parsed && (parsed.kind === "token" || parsed.kind === "oauth") ? parsed : null;
  } catch { return null; }
}

/** A pasted API token: printable, no whitespace inside, bounded. A leading "Bearer " is removed. */
export function normalizeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim().replace(/^bearer\s+/i, "");
  return token.length >= 8 && token.length <= MAX_TOKEN_CHARS && /^[\x21-\x7e]+$/.test(token) ? token : null;
}

export function hashState(state: string): string { return createHash("sha256").update(state).digest("hex"); }

/** The authorization header for a stored credential, or null when there is none usable. */
export function authorizationHeader(credential: StoredCredential | null): string | null {
  if (!credential) return null;
  if (credential.kind === "token") return `Bearer ${credential.token}`;
  const access = credential.tokens?.access_token;
  return access ? `Bearer ${access}` : null;
}

export function oauthNeedsRefresh(credential: StoredCredential | null, now = Date.now()): boolean {
  if (credential?.kind !== "oauth" || !credential.tokens?.refresh_token || !credential.tokens.expires_in) return false;
  return credential.tokens.obtainedAt + credential.tokens.expires_in * 1000 - REFRESH_MARGIN_MS <= now;
}

type Lookup = (host: string) => Promise<Array<{ address: string }>>;

/** fetch for OAuth discovery/token calls: public hosts only, https only, no redirects or cookies. */
export function publicOnlyFetch(lookup: Lookup = (h) => dnsLookup(h, { all: true, verbatim: true })): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("oauth_endpoint_refused");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addrs = isIP(host) ? [{ address: host }] : await lookup(host);
    if (!addrs.length || addrs.some((a) => isNonPublicAddress(a.address))) throw new Error("oauth_endpoint_refused");
    const headers = new Headers(init?.headers); headers.delete("cookie");
    return fetch(url, { ...init, headers, redirect: "error", credentials: "omit", cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(15_000) });
  }) as typeof fetch;
}

/** OAuthClientProvider backed by one in-memory credential the caller seals and saves afterwards. */
export class StoredOAuthProvider implements OAuthClientProvider {
  authorizationUrl: URL | null = null;
  constructor(public credential: Extract<StoredCredential, { kind: "oauth" }>, private readonly redirect: string, private readonly pendingState?: string) {}
  get redirectUrl() { return this.redirect; }
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: "V19", client_uri: "https://visionxixlabs.com", redirect_uris: [this.redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }
  state() { if (!this.pendingState) throw new Error("oauth_state_missing"); return this.pendingState; }
  clientInformation() { return this.credential.client; }
  saveClientInformation(client: OAuthClientInformationMixed) { this.credential.client = client; }
  tokens() { return this.credential.tokens; }
  saveTokens(tokens: OAuthTokens) { this.credential.tokens = { ...tokens, obtainedAt: Date.now() }; }
  redirectToAuthorization(url: URL) {
    if (url.protocol !== "https:") throw new Error("oauth_authorization_url_refused");
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string) { this.credential.verifier = verifier; }
  codeVerifier() { if (!this.credential.verifier) throw new Error("oauth_verifier_missing"); return this.credential.verifier; }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "client") delete this.credential.client;
    if (scope === "all" || scope === "tokens") delete this.credential.tokens;
    if (scope === "all" || scope === "verifier") delete this.credential.verifier;
  }
}

export type AuthFn = typeof auth;

/** Begins MCP OAuth: returns where to send the person, the state hash to store, and the sealed-to-be credential. */
export async function startConnectorOAuth(input: { serverUrl: string; redirectUrl: string; previous?: StoredCredential | null }, deps: { auth?: AuthFn; fetchFn?: typeof fetch } = {}): Promise<{ ok: true; authorizationUrl: string; stateHash: string; credential: StoredCredential } | { ok: false; error: string }> {
  const state = randomBytes(32).toString("base64url");
  // Keep an earlier dynamic registration (same server), never earlier tokens.
  const credential: Extract<StoredCredential, { kind: "oauth" }> = { kind: "oauth", ...(input.previous?.kind === "oauth" && input.previous.client ? { client: input.previous.client } : {}), pendingExpiresAt: Date.now() + OAUTH_PENDING_MS };
  const provider = new StoredOAuthProvider(credential, input.redirectUrl, state);
  try {
    const result = await (deps.auth ?? auth)(provider, { serverUrl: input.serverUrl, fetchFn: deps.fetchFn ?? publicOnlyFetch() });
    if (result === "AUTHORIZED") return { ok: false, error: "oauth_unexpected_authorized" };
    if (!provider.authorizationUrl) return { ok: false, error: "oauth_not_offered" };
    return { ok: true, authorizationUrl: provider.authorizationUrl.toString(), stateHash: hashState(state), credential: provider.credential };
  } catch { return { ok: false, error: "oauth_not_offered" }; }
}

/** Finishes MCP OAuth with the code from the callback; returns the credential with tokens. */
export async function finishConnectorOAuth(input: { serverUrl: string; redirectUrl: string; code: string; credential: StoredCredential | null }, deps: { auth?: AuthFn; fetchFn?: typeof fetch; now?: number } = {}): Promise<{ ok: true; credential: StoredCredential } | { ok: false; error: string }> {
  const cred = input.credential;
  if (cred?.kind !== "oauth" || !cred.verifier || !cred.pendingExpiresAt) return { ok: false, error: "oauth_not_pending" };
  if (cred.pendingExpiresAt < (deps.now ?? Date.now())) return { ok: false, error: "oauth_expired" };
  if (!/^[\x21-\x7e]{1,2048}$/.test(input.code)) return { ok: false, error: "oauth_code_invalid" };
  const provider = new StoredOAuthProvider({ ...cred }, input.redirectUrl);
  try {
    const result = await (deps.auth ?? auth)(provider, { serverUrl: input.serverUrl, authorizationCode: input.code, fetchFn: deps.fetchFn ?? publicOnlyFetch() });
    if (result !== "AUTHORIZED" || !provider.credential.tokens?.access_token) return { ok: false, error: "oauth_exchange_failed" };
    const { verifier: _v, pendingExpiresAt: _p, ...rest } = provider.credential;
    return { ok: true, credential: rest };
  } catch { return { ok: false, error: "oauth_exchange_failed" }; }
}

/** Refreshes expiring OAuth tokens. Returns the new credential, or null if refresh failed (reconnect needed). */
export async function refreshConnectorOAuth(input: { serverUrl: string; redirectUrl: string; credential: StoredCredential }, deps: { auth?: AuthFn; fetchFn?: typeof fetch } = {}): Promise<StoredCredential | null> {
  if (input.credential.kind !== "oauth") return input.credential;
  const provider = new StoredOAuthProvider({ ...input.credential }, input.redirectUrl);
  try {
    const result = await (deps.auth ?? auth)(provider, { serverUrl: input.serverUrl, fetchFn: deps.fetchFn ?? publicOnlyFetch() });
    return result === "AUTHORIZED" && provider.credential.tokens?.access_token ? provider.credential : null;
  } catch { return null; }
}

/** Where providers send the person back after signing in. */
export function connectorOAuthRedirectUrl(): string {
  const configured = process.env.NEXTAUTH_URL?.trim();
  let origin = "https://visionxixlabs.com";
  try { if (configured) origin = new URL(configured).origin; } catch { /* keep default */ }
  return `${origin}/api/connectors/oauth/callback`;
}
