import { denyIsolatedUnsupportedOperation } from "@/lib/billing/isolatedApplication/runtime";
/**
 * API-key authentication boundary — Phase 394.
 *
 * The single place that turns an inbound `Authorization: Bearer ...`
 * header into a (workspace, scopes) authority. Wraps the pure crypto
 * kernels + Prisma + rate limiting + audit emission. Every public
 * v1 route MUST call this and check the result before doing work.
 *
 * Closed-union failure shape so the route handler can render
 * specific 401/403 messages without leaking which step failed
 * (we collapse "no row" + "bad hash" into one outcome to stop
 * username-enumeration-style probes).
 *
 * Side-effects on success:
 *   - lastUsedAt + lastUsedIp + useCount updated (best-effort).
 *   - workforce.api_key_authenticated audit emitted.
 *
 * Side-effects on failure:
 *   - workforce.api_key_denied audit emitted with reason.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { parseApiKey, hashApiKey, verifyKeyHash } from "./apiKeyCrypto";
import {
  assertScope,
  normalizeScopes,
  type ApiKeyScope,
  type RequiredScope,
} from "./apiKeyScope";
import { checkRateLimit } from "@/lib/rateLimit";
import { decideDesktopCommercialAccess } from "@/lib/desktop/desktopCommercialAccessPolicy";

export const API_KEY_REQUESTS_PER_MINUTE = 120;
/** Monthly API calls every workspace gets (CI check reports, freezes, release gates). */
export const FREE_API_CALLS_PER_MONTH = 100_000;
import { ipAllowed } from "./ipAllowlist";
import { keyMakerIsPerson } from "./revokeMemberApiKeys";
import { isPlatformAdmin } from "@/lib/auth/platformAdmin";
import { computeApiQuota, currentMonthStartUtc } from "./computeApiQuota";
import { readBillingPlan } from "@/lib/billing/tenantBillingStore";
import { planForStripeTier } from "@/lib/billing/planRegistry";

export type AuthFailureKind =
  | "no_bearer_token"
  | "malformed_token"
  | "unknown_token"     // intentionally vague — covers "no row" + "hash mismatch"
  | "token_expired"
  | "token_revoked"
  | "ip_not_allowed"    // the key has an IP allowlist and the source IP is outside it
  | "missing_scope"
  | "commercial_access_required"
  | "rate_limited"
  | "quota_exhausted";  // Phase 398 — monthly plan quota

export interface AuthFailure {
  ok: false;
  reason: AuthFailureKind;
  /** When reason="missing_scope" — which scope was required. */
  requiredScope?: RequiredScope;
  /** When reason="quota_exhausted" or "rate_limited" — seconds until retry is sensible. */
  retryAfterSeconds?: number;
  /** HTTP status the caller should return. */
  httpStatus: 401 | 403 | 429;
}

export interface AuthSuccess {
  ok: true;
  apiKeyId: string;
  organizationId: string;
  scopes: ReadonlyArray<ApiKeyScope>;
  env: "live" | "test";
}

export type AuthResult = AuthSuccess | AuthFailure;

export interface AuthenticateInput {
  /** Full `Authorization` header value, or null when absent. */
  authorizationHeader: string | null;
  /** Source IP from the request. Used for last-used tracking + rate-limit key. */
  sourceIp: string | null;
  /** Required scope for this route. Pass the most specific scope possible. */
  requiredScope: RequiredScope;
  /** Correlation id for the audit trail. */
  correlationId: string;
  /** Route name for the audit detail (e.g. "GET /api/v1/release-gate"). */
  route: string;
  /** False only for identity/access introspection routes that must explain a blocked entitlement. */
  requireActiveCommercialAccess?: boolean;
}

function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const m = header.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}

async function emitDeniedAudit(
  reason: AuthFailureKind,
  input: AuthenticateInput,
  apiKeyId: string | null,
  organizationId: string | null,
): Promise<void> {
  try {
    await recordAudit({
      organizationId: idFactory.organization(organizationId ?? "ws_unknown"),
      actorKind: "system",
      action: "workforce.api_key_denied",
      outcome: "blocked",
      entityRef: apiKeyId ? `api_key:${apiKeyId}` : `route:${input.route}`,
      correlationId: idFactory.correlation(input.correlationId),
      source: "live",
      detail: {
        reason,
        route: input.route,
        sourceIp: input.sourceIp,
        requiredScope: input.requiredScope,
      },
    });
  } catch { /* best-effort */ }
}

/**
 * This month's v1 call count per workspace, cached for 30 seconds in this
 * server instance and bumped locally on each counted call. Counting every
 * UsageEvent row of the month on every request grew with usage (a busy
 * workspace scanned a million index entries per call). The quota is a soft
 * monthly budget that already fails open, so a few seconds of drift between
 * instances is acceptable.
 */
const MONTHLY_COUNT_TTL_MS = 30_000;
const MONTHLY_COUNT_MAX_ENTRIES = 5_000;
const monthlyCounts = new Map<string, { monthStart: number; fetchedAt: number; count: number }>();

async function monthlyApiCallCount(organizationId: string, monthStart: Date): Promise<number> {
  const now = Date.now();
  const cached = monthlyCounts.get(organizationId);
  if (cached && cached.monthStart === monthStart.getTime() && now - cached.fetchedAt < MONTHLY_COUNT_TTL_MS) return cached.count;
  const count = await prisma.usageEvent.count({
    where: { organizationId, eventKind: "api_v1_call", createdAt: { gte: monthStart } },
  }).catch(() => null);
  if (count === null) return cached?.monthStart === monthStart.getTime() ? cached.count : 0;
  if (monthlyCounts.size >= MONTHLY_COUNT_MAX_ENTRIES) monthlyCounts.clear();
  monthlyCounts.set(organizationId, { monthStart: monthStart.getTime(), fetchedAt: now, count });
  return count;
}

function noteApiCallCounted(organizationId: string): void {
  const cached = monthlyCounts.get(organizationId);
  if (cached) cached.count += 1;
}

/** Test seam: forget cached monthly counts. */
export function resetApiCallCountCacheForTests(): void {
  monthlyCounts.clear();
}

export async function authenticateApiKey(input: AuthenticateInput): Promise<AuthResult> {
  denyIsolatedUnsupportedOperation();
  const plaintext = bearerToken(input.authorizationHeader);
  if (!plaintext) {
    await emitDeniedAudit("no_bearer_token", input, null, null);
    return { ok: false, reason: "no_bearer_token", httpStatus: 401 };
  }

  // Cheap structural check first — never hit the DB for obvious garbage.
  const parsed = parseApiKey(plaintext);
  if (!parsed.ok) {
    await emitDeniedAudit("malformed_token", input, null, null);
    return { ok: false, reason: "malformed_token", httpStatus: 401 };
  }

  // Per-prefix rate limit so a probe with a constant prefix can't brute
  // the keyHash. Source-IP fallback for keys not yet successfully bound.
  const rateKey = input.sourceIp ? `apikey:${parsed.prefix}:${input.sourceIp}` : `apikey:${parsed.prefix}`;
  // 120 a minute: enough for a CI pipeline reporting many checks at once. Keys carry 24 random
  // bytes, so this limit is about runaway clients, not brute force.
  if (!checkRateLimit(rateKey, API_KEY_REQUESTS_PER_MINUTE)) {
    await emitDeniedAudit("rate_limited", input, null, null);
    return { ok: false, reason: "rate_limited", httpStatus: 429, retryAfterSeconds: 60 };
  }

  // Prefix-indexed lookup. Could be > 1 row if prefix collides (24-byte
  // suffix entropy makes that astronomically unlikely, but iterate
  // anyway so the timing channel stays closed).
  const candidates = await prisma.apiKey.findMany({
    where: { prefix: parsed.prefix },
    select: {
      id: true,
      organizationId: true,
      keyHash: true,
      env: true,
      scopes: true,
      expiresAt: true,
      revokedAt: true,
      allowedCidrs: true,
      createdBy: true,
    },
  });

  const candidateHash = hashApiKey(plaintext);
  let matched: typeof candidates[number] | null = null;
  // Constant-time over the candidate set (always loops all rows).
  for (const row of candidates) {
    if (verifyKeyHash(candidateHash, row.keyHash)) matched = row;
  }

  if (!matched) {
    await emitDeniedAudit("unknown_token", input, null, null);
    return { ok: false, reason: "unknown_token", httpStatus: 401 };
  }

  if (matched.revokedAt !== null) {
    await emitDeniedAudit("token_revoked", input, matched.id, matched.organizationId);
    return { ok: false, reason: "token_revoked", httpStatus: 401 };
  }

  if (matched.expiresAt !== null && matched.expiresAt.getTime() < Date.now()) {
    await emitDeniedAudit("token_expired", input, matched.id, matched.organizationId);
    return { ok: false, reason: "token_expired", httpStatus: 401 };
  }

  // A key made by a person works only while that person is still an accepted member here. Removal
  // and SCIM revoke the keys directly; this also covers anyone who left before that existed.
  // Keys a V19 platform admin made for a workspace (support) are not tied to a membership.
  if (keyMakerIsPerson(matched.createdBy) && !isPlatformAdmin(matched.createdBy)) {
    const makerUser = await prisma.user.findFirst({ where: { email: { equals: matched.createdBy.trim(), mode: "insensitive" } }, select: { id: true } });
    const maker = makerUser ? await prisma.orgMembership.findFirst({ where: { organizationId: matched.organizationId, userId: makerUser.id, acceptedAt: { not: null } }, select: { id: true } }) : null;
    if (!maker) {
      await prisma.apiKey.updateMany({ where: { id: matched.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "The person who made this key is no longer a member of the workspace." } }).catch(() => undefined);
      await emitDeniedAudit("token_revoked", input, matched.id, matched.organizationId);
      return { ok: false, reason: "token_revoked", httpStatus: 401 };
    }
  }

  if (!ipAllowed(matched.allowedCidrs ?? [], input.sourceIp)) {
    await emitDeniedAudit("ip_not_allowed", input, matched.id, matched.organizationId);
    return { ok: false, reason: "ip_not_allowed", httpStatus: 403 };
  }

  // The workspace network allow list, when the owner included API keys in it.
  if (!(await workspaceNetworkAllows(matched.organizationId, matched.id, input.sourceIp))) {
    await emitDeniedAudit("ip_not_allowed", input, matched.id, matched.organizationId);
    return { ok: false, reason: "ip_not_allowed", httpStatus: 403 };
  }

  // Narrow stored JSON to ApiKeyScope[] via the validator. Anything that
  // somehow got into the column unknown to the current code gets dropped,
  // so a stale schema can't accidentally widen authority.
  const rawScopes = Array.isArray(matched.scopes) ? matched.scopes : [];
  const scopes = normalizeScopes(rawScopes);

  const scopeCheck = assertScope(input.requiredScope, scopes);
  if (!scopeCheck.allowed) {
    await emitDeniedAudit("missing_scope", input, matched.id, matched.organizationId);
    return {
      ok: false,
      reason: "missing_scope",
      requiredScope: scopeCheck.required,
      httpStatus: 403,
    };
  }

  // Authentication, API-key possession, and commercial entitlement are
  // separate controls. Operational API calls fail closed unless the tenant
  // has an active paid plan. The dedicated desktop access-introspection route
  // opts out so it can tell a verified caller how to resolve the block.
  // Read once and reused by the quota gate below (was two reads per call).
  let billingRead: Awaited<ReturnType<typeof readBillingPlan>> | undefined;
  if (input.requireActiveCommercialAccess !== false) {
    // Same rule as the desktop app: V19 is free to use (pricing approved 2026-11-29), so only a
    // subscription that can't be confirmed, is past due or was canceled blocks API calls.
    const billing = await readBillingPlan(matched.organizationId);
    billingRead = billing;
    if (!decideDesktopCommercialAccess(billing).allowed) {
      await emitDeniedAudit("commercial_access_required", input, matched.id, matched.organizationId);
      return { ok: false, reason: "commercial_access_required", httpStatus: 403 };
    }
  }

  // Phase 398: monthly v1 quota gate. Reads the workspace's plan, counts
  // this month's api_v1_call UsageEvents, runs the pure quota kernel.
  // Best-effort wrapped: any plan/usage lookup failure FAILS OPEN (allows
  // the request) so a billing DB outage cannot lock every customer out
  // of their integration. The audit row still records the issue.
  try {
    const monthStart = currentMonthStartUtc();
    let monthlyLimit: number | null = null;
    try {
      const billing = billingRead ?? await readBillingPlan(matched.organizationId);
      const plan = billing.pricingPlan ?? planForStripeTier(billing.tier);
      // Deployments are free and unlimited, so every workspace gets at least the free API
      // allowance; larger legacy plans keep their higher limits.
      const planLimit = plan.entitlements.monthlyApiV1Calls;
      monthlyLimit = planLimit === null ? null : Math.max(planLimit, FREE_API_CALLS_PER_MONTH);
    } catch {
      // Fall back to "starter" defaults rather than locking out.
      monthlyLimit = 10_000;
    }

    const currentCalls = await monthlyApiCallCount(matched.organizationId, monthStart);

    const quota = computeApiQuota({ currentCalls, monthlyLimit });
    if (!quota.allowed) {
      await emitDeniedAudit("quota_exhausted", input, matched.id, matched.organizationId);
      return {
        ok: false,
        reason: "quota_exhausted",
        retryAfterSeconds: quota.retryAfterSeconds,
        httpStatus: 429,
      };
    }
  } catch { /* fail-open — never block valid auth on quota plumbing */ }

  // Best-effort usage tracking. Failures here NEVER block auth. The three
  // writes are independent, so they run together instead of one after another.
  noteApiCallCounted(matched.organizationId);
  await Promise.allSettled([
    prisma.apiKey.update({
      where: { id: matched.id },
      data: {
        lastUsedAt: new Date(),
        lastUsedIp: input.sourceIp ?? null,
        useCount: { increment: 1 },
      },
    }),
    // Phase 398: persist a UsageEvent for this v1 call. The cron-driven
    // billing alert scanner already aggregates UsageEvent by eventKind, so
    // this row participates in budget telemetry automatically.
    prisma.usageEvent.create({
      data: {
        organizationId: matched.organizationId,
        eventKind: "api_v1_call",
        costCents: 0,                    // v1 calls don't burn AI credits
        metadata: {
          apiKeyId: matched.id,
          route: input.route,
          requiredScope: input.requiredScope,
          env: matched.env,
          // Source address, for "where is this key called from" (lib/security/keySources.ts).
          ip: input.sourceIp ?? null,
        } as unknown as object,
      },
    }),
    recordAudit({
      organizationId: idFactory.organization(matched.organizationId),
      actorKind: "system",
      action: "workforce.api_key_authenticated",
      outcome: "success",
      entityRef: `api_key:${matched.id}`,
      correlationId: idFactory.correlation(input.correlationId),
      source: "live",
      detail: {
        route: input.route,
        sourceIp: input.sourceIp,
        scope: input.requiredScope,
        env: matched.env,
      },
    }),
  ]);

  return {
    ok: true,
    apiKeyId: matched.id,
    organizationId: matched.organizationId,
    scopes,
    env: (matched.env === "test" ? "test" : "live"),
  };
}

/** Loaded lazily so key authentication keeps working (allowing) if the allow list can't be loaded. */
async function workspaceNetworkAllows(organizationId: string, apiKeyId: string, sourceIp: string | null): Promise<boolean> {
  try {
    const { networkPolicy } = await import("./networkPolicyServer");
    return await networkPolicy.check(organizationId, `api_key:${apiKeyId}`, sourceIp, "api_key");
  } catch {
    return true;
  }
}
