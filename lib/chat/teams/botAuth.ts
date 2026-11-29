/**
 * Verifies that a request to the V19 Teams bot really comes from Microsoft's Bot Framework.
 * Every activity carries a JWT signed by Bot Framework keys, issued for our bot's app id, and
 * bound to the service URL it came from. https://learn.microsoft.com/azure/bot-service/rest-api/bot-framework-rest-connector-authentication
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export const BOT_FRAMEWORK_ISSUER = "https://api.botframework.com";
const BOT_FRAMEWORK_KEYS = new URL("https://login.botframework.com/v1/.well-known/keys");
let defaultKeys: JWTVerifyGetKey | null = null;
const keys = () => (defaultKeys ??= createRemoteJWKSet(BOT_FRAMEWORK_KEYS, { timeoutDuration: 5000, cooldownDuration: 30_000 }));

export type BotAuthResult = { ok: true } | { ok: false; reason: "not_configured" | "missing_token" | "invalid_token" | "service_url_mismatch" };

/** Only Microsoft's own connector hosts may receive replies (they also receive our bot token). */
export function isTrustedServiceUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  return u.hostname === "smba.trafficmanager.net" || u.hostname.endsWith(".botframework.com");
}

const sameServiceUrl = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

export async function verifyBotFrameworkRequest(input: { appId: string | undefined; authorization: string | null; activityServiceUrl: unknown; getKey?: JWTVerifyGetKey }): Promise<BotAuthResult> {
  if (!input.appId) return { ok: false, reason: "not_configured" };
  const m = /^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(input.authorization ?? "");
  if (!m) return { ok: false, reason: "missing_token" };
  let claims: Record<string, unknown>;
  try {
    const r = await jwtVerify(m[1], input.getKey ?? keys(), { issuer: BOT_FRAMEWORK_ISSUER, audience: input.appId, algorithms: ["RS256"], clockTolerance: 300 });
    claims = r.payload as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "invalid_token" };
  }
  const claimed = claims.serviceurl ?? claims.serviceUrl;
  if (!isTrustedServiceUrl(input.activityServiceUrl) || typeof claimed !== "string" || !sameServiceUrl(claimed, input.activityServiceUrl)) return { ok: false, reason: "service_url_mismatch" };
  return { ok: true };
}
