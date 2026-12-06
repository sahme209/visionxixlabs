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

export const CREDENTIALS_DOC = "marketing-credentials";

/** The fields each channel needs. `secret` fields are encrypted and never shown again. */
export const CHANNEL_FIELDS: Record<ChannelId, ReadonlyArray<{ key: string; label: string; env: string; secret: boolean; pattern: RegExp }>> = {
  linkedin: [
    { key: "accessToken", label: "Page access token", env: "MARKETING_LINKEDIN_TOKEN", secret: true, pattern: /^\S{20,2000}$/ },
    { key: "organizationUrn", label: "Organization URN (urn:li:organization:…)", env: "MARKETING_LINKEDIN_ORG_URN", secret: false, pattern: /^urn:li:organization:\d{1,20}$/ },
  ],
  x: [
    { key: "apiKey", label: "API key", env: "MARKETING_X_API_KEY", secret: true, pattern: /^\S{10,200}$/ },
    { key: "apiSecret", label: "API key secret", env: "MARKETING_X_API_SECRET", secret: true, pattern: /^\S{10,200}$/ },
    { key: "accessToken", label: "Access token (@v19changesafety)", env: "MARKETING_X_ACCESS_TOKEN", secret: true, pattern: /^\S{10,200}$/ },
    { key: "accessSecret", label: "Access token secret", env: "MARKETING_X_ACCESS_SECRET", secret: true, pattern: /^\S{10,200}$/ },
  ],
  instagram: [
    { key: "accessToken", label: "Instagram access token", env: "MARKETING_INSTAGRAM_TOKEN", secret: true, pattern: /^\S{20,2000}$/ },
    { key: "userId", label: "Instagram user id", env: "MARKETING_INSTAGRAM_USER_ID", secret: false, pattern: /^\d{5,30}$/ },
  ],
  devto: [
    { key: "apiKey", label: "DEV API key", env: "MARKETING_DEVTO_API_KEY", secret: true, pattern: /^\S{10,200}$/ },
  ],
};

type Stored = Partial<Record<ChannelId, Record<string, string>>>;

export interface ChannelKeys {
  linkedin?: { accessToken: string; organizationUrn: string };
  x?: XKeys;
  instagram?: { accessToken: string; userId: string };
  devto?: { apiKey: string };
}

function readStored(raw: unknown): Stored {
  return raw && typeof raw === "object" ? (raw as Stored) : {};
}

/** Every channel's keys, decrypted, from the environment or the founder document. Missing or unreadable keys are left out. */
export async function readChannelKeys(): Promise<{ keys: ChannelKeys; source: Partial<Record<ChannelId, "env" | "console">> }> {
  let stored: Stored = {};
  try { stored = readStored((await readFounderDoc(CREDENTIALS_DOC)).document); } catch { /* read as none */ }
  const keys: Record<string, Record<string, string>> = {};
  const source: Partial<Record<ChannelId, "env" | "console">> = {};
  for (const c of CHANNEL_IDS) {
    const fields = CHANNEL_FIELDS[c];
    const fromEnv = Object.fromEntries(fields.map((f) => [f.key, process.env[f.env]?.trim() ?? ""]));
    if (fields.every((f) => fromEnv[f.key])) { keys[c] = fromEnv; source[c] = "env"; continue; }
    const s = stored[c];
    if (!s) continue;
    try {
      const v = Object.fromEntries(fields.map((f) => [f.key, f.secret ? decryptField(s[f.key] ?? "") : s[f.key] ?? ""]));
      if (fields.every((f) => v[f.key])) { keys[c] = v; source[c] = "console"; }
    } catch { /* an unreadable key counts as not connected */ }
  }
  return { keys: keys as ChannelKeys, source };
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
    if (!values) delete next[channel];
    else next[channel] = Object.fromEntries(CHANNEL_FIELDS[channel].map((f) => [f.key, f.secret ? encryptField(values[f.key].trim()) : values[f.key].trim()]));
    return next;
  });
  return saved ? "saved" : "changed";
}
