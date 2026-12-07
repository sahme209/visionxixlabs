/**
 * Channel keys for the marketing autopilot. The founder pastes them in /founder/marketing; they are
 * stored encrypted (FIELD_ENCRYPTION_KEY) in a founder document and never sent back to the browser.
 * Environment variables of the same meaning take precedence, for deployments that prefer them.
 */
import "server-only";
import { decryptField, encryptField, isEncryptionConfigured } from "@/lib/security/fieldEncryption";
import { readFounderDoc, saveFounderDoc } from "@/lib/founder/founderDocs";
import { CHANNEL_IDS, type ChannelId } from "./channels";
import type { XKeys } from "./xOauth";
import { isOAuthChannel, tokenRequest, parseTokenAnswer, tokenState, type OAuthChannel, type TokenSet } from "./oauth";

export const CREDENTIALS_DOC = "marketing-credentials";

/**
 * The fields each channel needs. `secret` fields are encrypted and never shown again. X and LinkedIn
 * take the app's OAuth client here; the founder then presses Connect and the token arrives through
 * the OAuth callback (see ./oauth.ts). Environment variables can still carry a ready token instead.
 */
export const CHANNEL_FIELDS: Record<ChannelId, ReadonlyArray<{ key: string; label: string; env: string; secret: boolean; pattern: RegExp }>> = {
  linkedin: [
    { key: "clientId", label: "App client ID", env: "MARKETING_LINKEDIN_CLIENT_ID", secret: false, pattern: /^[A-Za-z0-9]{8,40}$/ },
    { key: "clientSecret", label: "App client secret", env: "MARKETING_LINKEDIN_CLIENT_SECRET", secret: true, pattern: /^\S{8,200}$/ },
    { key: "organizationUrn", label: "Organization URN (urn:li:organization:…)", env: "MARKETING_LINKEDIN_ORG_URN", secret: false, pattern: /^urn:li:organization:\d{1,20}$/ },
  ],
  x: [
    { key: "clientId", label: "OAuth 2.0 client ID", env: "MARKETING_X_CLIENT_ID", secret: false, pattern: /^[A-Za-z0-9_-]{10,100}$/ },
    { key: "clientSecret", label: "OAuth 2.0 client secret", env: "MARKETING_X_CLIENT_SECRET", secret: true, pattern: /^\S{10,200}$/ },
  ],
  instagram: [
    { key: "accessToken", label: "Instagram access token", env: "MARKETING_INSTAGRAM_TOKEN", secret: true, pattern: /^\S{20,2000}$/ },
    { key: "userId", label: "Instagram user id", env: "MARKETING_INSTAGRAM_USER_ID", secret: false, pattern: /^\d{5,30}$/ },
  ],
  devto: [
    { key: "apiKey", label: "DEV API key", env: "MARKETING_DEVTO_API_KEY", secret: true, pattern: /^\S{10,200}$/ },
  ],
};

interface StoredToken { a: string; r?: string; e: string }
type StoredChannel = Record<string, string>;
type Stored = Partial<Record<ChannelId, StoredChannel>> & { tokens?: Partial<Record<OAuthChannel, StoredToken>> };

export interface ChannelKeys {
  linkedin?: { accessToken: string; organizationUrn: string };
  /** OAuth 2.0 user token (apps from December 2026), or OAuth 1.0a keys from the environment (older apps). */
  x?: { kind: "bearer"; accessToken: string } | { kind: "oauth1"; keys: XKeys };
  instagram?: { accessToken: string; userId: string };
  devto?: { apiKey: string };
}

/** What the page shows per channel. `needs_connect`: the app is saved but no usable token (press Connect). */
export interface ChannelStatus { state: "connected" | "needs_connect" | "none"; source: "env" | "console" | null; tokenExpiresAt: string | null; renews: boolean }

function readStored(raw: unknown): Stored {
  return raw && typeof raw === "object" ? (raw as Stored) : {};
}

const env = (name: string) => process.env[name]?.trim() ?? "";

function decryptFields(c: ChannelId, s: Record<string, string> | undefined): Record<string, string> | null {
  if (!s) return null;
  try {
    const v = Object.fromEntries(CHANNEL_FIELDS[c].map((f) => [f.key, f.secret ? decryptField(s[f.key] ?? "") : s[f.key] ?? ""]));
    return CHANNEL_FIELDS[c].every((f) => v[f.key]) ? v : null;
  } catch { return null; }
}

function decryptToken(t: StoredToken | undefined): TokenSet | null {
  if (!t?.a || !t.e) return null;
  try { return { accessToken: decryptField(t.a), ...(t.r ? { refreshToken: decryptField(t.r) } : {}), expiresAt: t.e }; } catch { return null; }
}

async function readStoredDoc(): Promise<{ stored: Stored; version: number } | null> {
  try { const d = await readFounderDoc(CREDENTIALS_DOC); return { stored: readStored(d.document), version: d.version }; } catch { return null; }
}

/** Ready-to-use tokens from the environment, which take precedence over the console. */
function fromEnvironment(c: ChannelId): ChannelKeys[ChannelId] | null {
  if (c === "linkedin") return env("MARKETING_LINKEDIN_TOKEN") && env("MARKETING_LINKEDIN_ORG_URN") ? { accessToken: env("MARKETING_LINKEDIN_TOKEN"), organizationUrn: env("MARKETING_LINKEDIN_ORG_URN") } : null;
  if (c === "x") {
    const k = { apiKey: env("MARKETING_X_API_KEY"), apiSecret: env("MARKETING_X_API_SECRET"), accessToken: env("MARKETING_X_ACCESS_TOKEN"), accessSecret: env("MARKETING_X_ACCESS_SECRET") };
    return Object.values(k).every(Boolean) ? { kind: "oauth1", keys: k } : null;
  }
  const fields = CHANNEL_FIELDS[c];
  const v = Object.fromEntries(fields.map((f) => [f.key, env(f.env)]));
  return fields.every((f) => v[f.key]) ? (v as never) : null;
}

/**
 * Every channel's keys, decrypted, from the environment or the founder document. With `refresh`,
 * OAuth tokens close to expiry are renewed first and the new ones saved before use (X rotates its
 * refresh token, so a renewed token that could not be saved is not used). Missing, unreadable or
 * lapsed keys are left out.
 */
export async function readChannelKeys(opts: { refresh?: boolean; now?: Date } = {}): Promise<{ keys: ChannelKeys; source: Partial<Record<ChannelId, "env" | "console">>; status: Record<ChannelId, ChannelStatus> }> {
  const now = opts.now ?? new Date();
  const doc = await readStoredDoc();
  const stored = doc?.stored ?? {};
  const keys: Record<string, unknown> = {};
  const source: Partial<Record<ChannelId, "env" | "console">> = {};
  const status = Object.fromEntries(CHANNEL_IDS.map((c) => [c, { state: "none", source: null, tokenExpiresAt: null, renews: false } as ChannelStatus])) as Record<ChannelId, ChannelStatus>;
  for (const c of CHANNEL_IDS) {
    const e = fromEnvironment(c);
    if (e) { keys[c] = e; source[c] = "env"; status[c] = { state: "connected", source: "env", tokenExpiresAt: null, renews: false }; continue; }
    const fields = decryptFields(c, stored[c]);
    if (!fields) continue;
    if (!isOAuthChannel(c)) { keys[c] = fields; source[c] = "console"; status[c] = { state: "connected", source: "console", tokenExpiresAt: null, renews: false }; continue; }
    let token = decryptToken(stored.tokens?.[c]);
    if (token && opts.refresh && tokenState(token, now) === "refresh") token = await renewToken(c, { clientId: fields.clientId, clientSecret: fields.clientSecret }, token, now);
    const usable = token && Date.parse(token.expiresAt) > now.getTime();
    status[c] = { state: usable ? "connected" : "needs_connect", source: "console", tokenExpiresAt: token?.expiresAt ?? null, renews: !!token?.refreshToken };
    if (!usable || !token) continue;
    source[c] = "console";
    keys[c] = c === "x" ? { kind: "bearer", accessToken: token.accessToken } : { accessToken: token.accessToken, organizationUrn: fields.organizationUrn };
  }
  return { keys: keys as ChannelKeys, source, status };
}

/** The app's client keys for the OAuth Connect button, or null when not saved. */
export async function readClientKeys(channel: OAuthChannel): Promise<{ clientId: string; clientSecret: string } | null> {
  const doc = await readStoredDoc();
  const f = decryptFields(channel, doc?.stored[channel]);
  return f ? { clientId: f.clientId, clientSecret: f.clientSecret } : null;
}

/** Saves a token from the OAuth callback or a renewal. Returns false if the document changed meanwhile. */
export async function saveChannelToken(channel: OAuthChannel, token: TokenSet | null, by: string): Promise<boolean> {
  const doc = await readStoredDoc();
  if (!doc) return false;
  const saved = await saveFounderDoc(CREDENTIALS_DOC, doc.version, by, token ? `Signed in ${channel} for marketing posts` : `Signed out ${channel}`, (current) => {
    const next: Stored = { ...readStored(current) };
    const tokens = { ...(next.tokens ?? {}) };
    if (token) tokens[channel] = { a: encryptField(token.accessToken), ...(token.refreshToken ? { r: encryptField(token.refreshToken) } : {}), e: token.expiresAt };
    else delete tokens[channel];
    next.tokens = tokens;
    return next;
  });
  return !!saved;
}

async function renewToken(channel: OAuthChannel, client: { clientId: string; clientSecret: string }, token: TokenSet, now: Date): Promise<TokenSet | null> {
  if (!token.refreshToken) return null;
  const req = tokenRequest(channel, client, { refreshToken: token.refreshToken });
  let json: unknown = null;
  try {
    const res = await fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return Date.parse(token.expiresAt) > now.getTime() ? token : null;
    json = await res.json();
  } catch { return Date.parse(token.expiresAt) > now.getTime() ? token : null; }
  const next = parseTokenAnswer(json, now, token.refreshToken);
  if (!next) return null;
  // The old refresh token may now be spent: only use the new one if it is safely stored.
  return (await saveChannelToken(channel, next, "marketing-autopilot@v19")) ? next : null;
}


export type SaveKeysResult = "saved" | "invalid" | "encryption_off" | "changed";

/** Saves one channel's keys (encrypting the secret ones), or removes them when `values` is null. */
export async function saveChannelKeys(channel: ChannelId, values: Record<string, string> | null, by: string): Promise<SaveKeysResult> {
  if (values) {
    if (!isEncryptionConfigured()) return "encryption_off";
    if (!CHANNEL_FIELDS[channel].every((f) => f.pattern.test(values[f.key]?.trim() ?? ""))) return "invalid";
  }
  const { version } = await readFounderDoc(CREDENTIALS_DOC);
  const saved = await saveFounderDoc(CREDENTIALS_DOC, version, by, values ? `Connected ${channel} for marketing posts` : `Disconnected ${channel}`, (current) => {
    const next: Stored = { ...readStored(current) };
    if (isOAuthChannel(channel) && next.tokens?.[channel]) { const t = { ...next.tokens }; delete t[channel]; next.tokens = t; }
    if (!values) delete next[channel];
    else next[channel] = Object.fromEntries(CHANNEL_FIELDS[channel].map((f) => [f.key, f.secret ? encryptField(values[f.key].trim()) : values[f.key].trim()]));
    return next;
  });
  return saved ? "saved" : "changed";
}
