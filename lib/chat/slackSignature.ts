/**
 * Slack request signing (pure). Slack signs every slash command and button
 * press with the app's signing secret: v0=HMAC-SHA256("v0:<timestamp>:<raw body>").
 * We reject anything older than five minutes so a captured request cannot be replayed later.
 * https://api.slack.com/authentication/verifying-requests-from-slack
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SLACK_MAX_AGE_SECONDS = 300;

export type SlackSignatureResult = { ok: true } | { ok: false; reason: "not_configured" | "missing_headers" | "stale" | "bad_signature" };

export function verifySlackSignature(input: { signingSecret: string | undefined; timestamp: string | null; signature: string | null; rawBody: string; nowSeconds: number }): SlackSignatureResult {
  if (!input.signingSecret) return { ok: false, reason: "not_configured" };
  if (!input.timestamp || !input.signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,12}$/.test(input.timestamp)) return { ok: false, reason: "missing_headers" };
  if (Math.abs(input.nowSeconds - Number(input.timestamp)) > SLACK_MAX_AGE_SECONDS) return { ok: false, reason: "stale" };
  const expected = "v0=" + createHmac("sha256", input.signingSecret).update(`v0:${input.timestamp}:${input.rawBody}`).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(input.signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "bad_signature" };
  return { ok: true };
}
