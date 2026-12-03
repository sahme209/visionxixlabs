/**
 * Error budget resets (pure). After the cause of an outage is fixed, an owner or admin can give a service a
 * fresh budget so production deploys are not blocked for the rest of the window by a problem that is gone.
 * A reset needs a written reason, is limited to one a day per service (so it can't be used to keep a
 * failing service shipping), and is kept as evidence. Text that looks like a credential is refused.
 */
import { credentialShape } from "@/lib/releaseops/deploymentOutputs";

export const RESET_COOLDOWN_HOURS = 24;
export const MIN_REASON = 10;
export const MAX_REASON = 500;
const SERVICE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

export type ResetInput = { service: string; reason: string };
export type ResetCheck = { ok: true; value: ResetInput } | { ok: false; error: "invalid_reset"; detail: string };

export function validateReset(body: unknown): ResetCheck {
  const bad = (detail: string): ResetCheck => ({ ok: false, error: "invalid_reset", detail });
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad("send { service, reason }");
  const { service, reason, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length) return bad(`unknown field ${Object.keys(rest)[0]}`);
  if (typeof service !== "string" || (service !== "*" && !SERVICE.test(service))) return bad('service is a service name the samples use, or "*" for every service');
  if (typeof reason !== "string") return bad("reason is required");
  const text = reason.trim();
  if (text.length < MIN_REASON || text.length > MAX_REASON) return bad(`reason is ${MIN_REASON} to ${MAX_REASON} characters: what caused the burn and how it was fixed`);
  const secret = credentialShape(text);
  if (secret) return bad(`reason looks like it contains a ${secret}. Keep credentials in your secret manager.`);
  return { ok: true, value: { service, reason: text } };
}

/** The earliest time the service can be reset again, or null when it can be reset now. A "*" reset covers every service. */
export function nextResetAllowedAt(service: string, previous: ReadonlyArray<{ service: string; resetAt: Date }>, now: Date): Date | null {
  const cooldown = RESET_COOLDOWN_HOURS * 3_600_000;
  let blockedUntil: number | null = null;
  for (const r of previous) {
    if (service !== "*" && r.service !== service && r.service !== "*") continue;
    const until = r.resetAt.getTime() + cooldown;
    if (until > now.getTime() && (blockedUntil === null || until > blockedUntil)) blockedUntil = until;
  }
  return blockedUntil === null ? null : new Date(blockedUntil);
}
