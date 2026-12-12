/**
 * Back office lock, server side. Every founder/admin page (via its layout) and every founder/admin
 * API (via founderContext / requireAdmin / requireStatusAdmin) calls backOfficeAccess(). It checks,
 * in order: network allow list, private entrance cookie, rate limit, owner sign-in (ADMIN_EMAILS),
 * then the passkey step-up. Every attempt is written to the audit log (action back_office.access),
 * and refusals of a signed-in person email the owner (at most once an hour per kind).
 */
import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isPlatformAdmin, listAdminEmails } from "@/lib/auth/platformAdmin";
import { canonicalAuthOrigin } from "@/lib/auth/canonicalAuthOrigin";
import { clientIp } from "@/lib/http/clientIp";
import { ipAllowed, parseAllowedCidrs } from "@/lib/security/ipAllowlist";
import { allowAttempt } from "@/lib/security/durableRateLimit";
import { logAudit } from "@/lib/security/auditLog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import {
  backOfficeAllowlist,
  backOfficeSigningKey,
  cookieName,
  ENTRY_COOKIE,
  hashForBinding,
  STEP_UP_COOKIE,
  stepUpMinutes,
  verifyEntryToken,
  verifyStepUpToken,
  withBackOfficeLinks,
  type StepUpMethod,
} from "./backOfficeKernel";
import { readUnlockFloor } from "./unlockFloor.server";

export type BackOfficeRefusal = "hidden" | "sign_in" | "step_up" | "rate_limited";
export type BackOfficeAccess =
  | { ok: true; email: string; stepUp: { method: StepUpMethod; expiresAtMs: number } | null }
  | { ok: false; reason: BackOfficeRefusal; email?: string };

export interface RequestFacts {
  ip: string | null;
  userAgent: string;
  secure: boolean;
  entryCookie?: string;
  stepUpCookie?: string;
}

export async function requestFacts(): Promise<RequestFacts> {
  const h = await headers();
  const jar = await cookies();
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const secure = proto ? proto === "https" : (process.env.NEXTAUTH_URL ?? "").startsWith("https:");
  return {
    ip: clientIp({ headers: h }),
    userAgent: (h.get("user-agent") ?? "").slice(0, 512),
    secure,
    entryCookie: jar.get(cookieName(ENTRY_COOKIE, secure))?.value,
    stepUpCookie: jar.get(cookieName(STEP_UP_COOKIE, secure))?.value,
  };
}

/** The same facts read straight from a route handler's request (no request-scope APIs needed). */
export function requestFactsFrom(req: NextRequest): RequestFacts {
  const h = req.headers;
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const secure = proto ? proto === "https" : (process.env.NEXTAUTH_URL ?? "").startsWith("https:");
  return {
    ip: clientIp({ headers: h }),
    userAgent: (h.get("user-agent") ?? "").slice(0, 512),
    secure,
    entryCookie: req.cookies?.get(cookieName(ENTRY_COOKIE, secure))?.value,
    stepUpCookie: req.cookies?.get(cookieName(STEP_UP_COOKIE, secure))?.value,
  };
}

/** The origin and rp id passkeys are bound to: NEXTAUTH_URL's origin. */
export function passkeyRelyingParty(): { origin: string; rpId: string } | null {
  const origin = canonicalAuthOrigin(process.env.NEXTAUTH_URL);
  if (!origin) return null;
  return { origin, rpId: new URL(origin).hostname };
}

export async function auditBackOffice(event: string, facts: Pick<RequestFacts, "ip" | "userAgent">, metadata: Record<string, unknown>): Promise<void> {
  await logAudit({
    action: `back_office.${event}`,
    actor: metadata.outcome === "granted" || metadata.outcome === "ok" ? "admin" : "user",
    metadata: { ...metadata, ip: facts.ip, userAgentHash: hashForBinding(facts.userAgent) },
  });
}

export type OwnerAlertKind = "refused_signed_in" | "step_up_failed" | "passkey_added" | "passkey_removed" | "recovery_code_sent" | "recovery_used" | "locked_everywhere";

const ALERT_SUBJECT: Record<OwnerAlertKind, string> = {
  refused_signed_in: "Someone signed in tried to open the V19 back office",
  step_up_failed: "A back office passkey or code check failed",
  passkey_added: "A passkey was added to the V19 back office",
  passkey_removed: "A passkey was removed from the V19 back office",
  recovery_code_sent: "A back office recovery code was sent",
  recovery_used: "The back office was unlocked with a recovery code",
  locked_everywhere: "Every browser was locked out of the V19 back office",
};

/** Emails every ADMIN_EMAILS address. Noisy kinds are limited to one email an hour; account changes to ten. */
export async function alertOwner(kind: OwnerAlertKind, detail: string, facts: Pick<RequestFacts, "ip" | "userAgent">): Promise<void> {
  try {
    const noisy = kind === "refused_signed_in" || kind === "step_up_failed";
    if (!(await allowAttempt({ scope: `back_office_alert:${kind}`, max: noisy ? 1 : 10, windowSeconds: 3600 }, "owner"))) return;
    const when = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
    const text = withBackOfficeLinks(
      `${ALERT_SUBJECT[kind]}.\n\n${detail}\n\nWhen: ${when}\nNetwork address: ${facts.ip ?? "unknown"}\nBrowser: ${facts.userAgent.slice(0, 160) || "unknown"}\n\nIf this wasn't you, open the back office, remove any passkey you don't recognise under Back office → Passkeys, and change your password. Every attempt is in the audit log as back_office.*. Back office: https://visionxixlabs.com/founder`,
      process.env,
    );
    for (const to of listAdminEmails()) await sendSupportEmail({ to, subject: `[V19 security] ${ALERT_SUBJECT[kind]}`, text });
  } catch {
    /* best-effort: an email outage never blocks the lock */
  }
}

/** Pure decision over gathered facts; exported for tests. */
export function decideBackOfficeAccess(input: {
  facts: RequestFacts;
  env: Readonly<Record<string, string | undefined>>;
  nowMs: number;
  rateAllowed: boolean;
  signedInEmail: string | null;
  isOwner: (email: string) => boolean;
  requireStepUp: boolean;
  /** Unlocks expiring at or before this second were ended by "Lock every browser"; "unknown" ends them all. */
  unlockFloor?: number | "unknown";
}): BackOfficeAccess {
  const { facts, env } = input;
  const key = backOfficeSigningKey(env);
  const list = backOfficeAllowlist(env, parseAllowedCidrs);
  if (!key || list.invalid || !ipAllowed(list.cidrs, facts.ip)) return { ok: false, reason: "hidden" };
  if (!verifyEntryToken(key, facts.entryCookie, input.nowMs)) return { ok: false, reason: "hidden" };
  if (!input.rateAllowed) return { ok: false, reason: "rate_limited" };
  if (!input.signedInEmail) return { ok: false, reason: "sign_in" };
  const email = input.signedInEmail.trim().toLowerCase();
  if (!input.isOwner(email)) return { ok: false, reason: "hidden", email };
  const minutes = stepUpMinutes(env);
  const stepUp = verifyStepUpToken(key, facts.stepUpCookie, { email, userAgent: facts.userAgent, nowMs: input.nowMs, minutes });
  const floor = input.unlockFloor ?? 0;
  if (!stepUp.ok || floor === "unknown" || stepUp.expiresAtMs <= floor * 1000) {
    if (input.requireStepUp) return { ok: false, reason: "step_up", email };
    return { ok: true, email, stepUp: null };
  }
  return { ok: true, email, stepUp: { method: stepUp.method, expiresAtMs: stepUp.expiresAtMs } };
}

async function evaluate(surface: string, requireStepUp: boolean): Promise<BackOfficeAccess> {
  const facts = await requestFacts();
  const ctx = await currentContext().catch(() => null);
  return judge(surface, facts, ctx?.isAuthenticated && ctx.email ? ctx.email : null, requireStepUp);
}

async function judge(surface: string, facts: RequestFacts, signedInEmail: string | null, requireStepUp: boolean): Promise<BackOfficeAccess> {
  const rateAllowed = await allowAttempt({ scope: "back_office_access", max: 600, windowSeconds: 600 }, facts.ip ?? "unknown");
  // Only an owner carrying an unlock cookie can be affected by the floor, so only then is it read.
  const email = signedInEmail?.trim().toLowerCase() ?? null;
  const unlockFloor = email && facts.stepUpCookie && isPlatformAdmin(email) ? await readUnlockFloor(email) : 0;
  const result = decideBackOfficeAccess({
    facts,
    unlockFloor,
    env: process.env,
    nowMs: Date.now(),
    rateAllowed,
    signedInEmail,
    isOwner: (email) => isPlatformAdmin(email),
    requireStepUp,
  });
  try {
    if (result.ok) {
      await auditBackOffice("access", facts, { outcome: "granted", surface, email: result.email, method: result.stepUp?.method ?? "none" });
    } else {
      await auditBackOffice("access", facts, { outcome: "refused", reason: result.reason, surface, email: result.email ?? null });
      if (result.reason === "hidden" && result.email) await alertOwner("refused_signed_in", `${result.email} is signed in but is not an owner, and was shown "not found" at ${surface}.`, facts);
    }
  } catch {
    /* best-effort */
  }
  return result;
}

/**
 * The lock for an API route handler that has already confirmed the signed-in owner: private
 * entrance, allowlist, rate limit and a fresh passkey unlock, read from the request itself.
 */
export function backOfficeRequestLock(req: NextRequest, ownerEmail: string, surface: string): Promise<BackOfficeAccess> {
  return judge(surface, requestFactsFrom(req), ownerEmail, true);
}

/** Full check including the passkey step-up. Cached per request, so a layout and page share one check and one audit row. */
export const backOfficeAccess = cache((surface: string) => evaluate(surface, true));

/** Owner check without the step-up: only for the step-up screens themselves. */
export const backOfficeOwner = cache((surface: string) => evaluate(surface, false));
