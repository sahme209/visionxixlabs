/** Sends messages as the V19 Teams bot through Microsoft's Bot Connector API. */
import "server-only";
import { isTrustedServiceUrl } from "./botAuth";

let cached: { token: string; expiresAt: number } | null = null;

async function botToken(): Promise<string | null> {
  const id = process.env.TEAMS_BOT_APP_ID, secret = process.env.TEAMS_BOT_APP_PASSWORD;
  if (!id || !secret) return null;
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const tenant = process.env.TEAMS_BOT_TENANT_ID?.trim() || "botframework.com";
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(8000), redirect: "error",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret, scope: "https://api.botframework.com/.default" }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) return null;
  cached = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3000) * 1000 };
  return cached.token;
}

/** Posts an activity to a Teams conversation. Best-effort; returns whether Microsoft accepted it. */
export async function sendTeamsActivity(serviceUrl: string, conversationId: string, activity: Record<string, unknown>): Promise<boolean> {
  try {
    if (!isTrustedServiceUrl(serviceUrl) || !conversationId || conversationId.length > 512) return false;
    const token = await botToken();
    if (!token) return false;
    const url = `${serviceUrl.replace(/\/+$/, "")}/v3/conversations/${encodeURIComponent(conversationId)}/activities`;
    const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(activity), signal: AbortSignal.timeout(8000), redirect: "error" });
    return res.ok;
  } catch {
    return false;
  }
}
