import {assertOnlineAIDispatch} from "@/lib/ai/installationDispatchMode";
import {lockCodingFinancial,settleCodingLedger,codingBudgetUnavailable} from "@/lib/workforce/pipelines/codingRunReservation";
import type { Prisma } from "@/lib/prismaClient";
import { settleAttributedUsageV2 } from "./newTestSubscription/usageAllocationIO";
import { denyIsolatedUnsupportedOperation } from "./isolatedApplication/runtime";
import "server-only";

import { gateway } from "ai";
import { prisma } from "@/lib/db";
import { applyMargin } from "./aiBillingMargin";
import { byokAllowanceMonthStart, byokFeeAfterAllowance, byokFeeCents } from "@/lib/ai/workspaceByokPolicy";

export interface PendingGatewayUsage {
  id: string;
  externalUsageId: string | null;
  metadata?: unknown;
}

export interface GatewayGenerationUsage {
  id: string;
  totalCost: number;
  model: string;
  providerName: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  /** True when the call ran on the workspace's own provider key. */
  isByok?: boolean;
  /** Provider list cost in USD, reported by the Gateway for BYOK calls. */
  upstreamInferenceCost?: number;
}

/**
 * What the wallet is charged for one Gateway generation. Normal calls: provider cost
 * with the rate-card margin. Calls on the workspace's own key (bring your own key):
 * the customer pays the provider directly and V19 charges 10% of the provider's list
 * price, plus any Gateway fee. A BYOK call that fell back to V19's credentials is
 * reported as not BYOK by the Gateway and is billed normally.
 */
export function gatewayCustomerBilledCents(generation: Pick<GatewayGenerationUsage, "totalCost" | "isByok" | "upstreamInferenceCost">): { providerCostCents: number; billedCents: number } {
  const providerCostCents = centsFromUsd(generation.totalCost);
  if (generation.isByok === true) {
    const upstream = generation.upstreamInferenceCost;
    if (typeof upstream !== "number") throw new Error("invalid_gateway_cost");
    return { providerCostCents, billedCents: providerCostCents + byokFeeCents(centsFromUsd(upstream)) };
  }
  return { providerCostCents, billedCents: Math.max(providerCostCents, applyMargin(providerCostCents)) };
}

export interface GatewayUsageTransaction {
  usageEvent: {
    findMany(args: unknown): Promise<PendingGatewayUsage[]>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  aIUsageReservation?: {
    findUnique(args: unknown): Promise<{ id: string; organizationId: string; reservedCents: number } | null>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
}

export interface GatewayUsageRepository extends GatewayUsageTransaction {
  $transaction: <T>(operation: (transaction: GatewayUsageTransaction) => Promise<T>, options?: { isolationLevel: "Serializable" }) => Promise<T>;
}

export interface GatewayUsageReconciliationResult {
  inspected: number;
  settled: number;
  deferred: number;
  failed: number;
}

type GenerationLookup = (id: string) => Promise<GatewayGenerationUsage>;

const reservationTransitionFailed = new Error("gateway_reservation_transition_failed");
const usageAlreadySettled = new Error("gateway_usage_already_settled");

function centsFromUsd(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) throw new Error("invalid_gateway_cost");
  // Interpret the numeric receipt's canonical decimal value exactly. Binary
  // multiplication can turn 0.07 USD into 7.000000000000001 cents, while an
  // epsilon adjustment can erase a genuine positive sub-cent amount. Neither
  // tolerance nor rounding down is financial evidence. This does not reprice
  // settled history: the existing exact settled-receipt mismatch gate remains.
  // This Number API cannot recover precision already lost while parsing JSON;
  // e.g. numeric 0.07000000000000001 is indistinguishable from numeric 0.07.
  const decimal = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(usd.toString());
  if (!decimal) throw new Error("invalid_gateway_cost");
  const fraction = decimal[2] ?? "";
  const coefficient = BigInt(decimal[1] + fraction);
  const exponent = Number(decimal[3] ?? 0) - fraction.length + 2;
  const power = BigInt(10) ** BigInt(Math.abs(exponent));
  const cents = exponent >= 0
    ? coefficient * power
    : (coefficient + power - BigInt(1)) / power;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("invalid_gateway_cost");
  return Number(cents);
}

function isNotYetAvailable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; statusCode?: unknown };
  return candidate.status === 404 || candidate.statusCode === 404;
}

/** Each provider lookup may take this long before the event is left pending for the next run. */
export const GATEWAY_LOOKUP_TIMEOUT_MS = 10_000;
/** Stop starting lookups after this long, inside the route's 60 s limit. The rest stay pending. */
export const GATEWAY_RECONCILE_BUDGET_MS = 40_000;

const lookupTimedOut = Symbol("gateway_lookup_timed_out");

async function withinLookupTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(lookupTimedOut), GATEWAY_LOOKUP_TIMEOUT_MS); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function reconcilePendingGatewayUsage(
  repository: GatewayUsageRepository = prisma as unknown as GatewayUsageRepository,
  lookup: GenerationLookup = (id) => gateway.getGenerationInfo({ id }),
  limit = 100,
  clock: () => number = Date.now,
): Promise<GatewayUsageReconciliationResult> {
  assertOnlineAIDispatch();
  denyIsolatedUnsupportedOperation();
  const take = Math.max(1, Math.min(500, Math.floor(limit)));
  const where = {
    provider: "vercel_gateway",
    billingStatus: "pending",
    externalUsageId: { not: null },
  };
  const select = { id: true, externalUsageId: true, metadata: true };
  // Half the oldest and half the newest. Oldest-first alone let events that never settle (a receipt the
  // gateway no longer has, a mismatch) fill every run, so newer usage stayed pending indefinitely.
  const [oldest, newest] = await Promise.all([
    repository.usageEvent.findMany({ where, select, orderBy: { createdAt: "asc" }, take: Math.ceil(take / 2) }),
    take > 1 ? repository.usageEvent.findMany({ where, select, orderBy: { createdAt: "desc" }, take: Math.floor(take / 2) }) : Promise.resolve([] as PendingGatewayUsage[]),
  ]);
  const seen = new Set<string>();
  const pending = [...oldest, ...newest].filter((event) => !seen.has(event.id) && (seen.add(event.id), true));

  let settled = 0;
  let deferred = 0;
  let failed = 0;
  const startedAt = clock();

  for (const event of pending) {
    if (clock() - startedAt > GATEWAY_RECONCILE_BUDGET_MS) {
      deferred++;
      continue;
    }
    if (!event.externalUsageId) {
      failed++;
      continue;
    }
    try {
      denyIsolatedUnsupportedOperation();
      assertOnlineAIDispatch();
      const generation = await withinLookupTime(lookup(event.externalUsageId));
      denyIsolatedUnsupportedOperation();
      // Cost evidence must identify the exact request captured on this event.
      // A mismatched receipt leaves both usage and its reservation pending.
      if (generation.id !== event.externalUsageId) throw new Error("gateway_generation_identity_mismatch");
      const settle = (transaction: GatewayUsageTransaction) => settleGatewayGenerationInTransaction(transaction, event, generation);
      await repository.$transaction(settle, { isolationLevel: "Serializable" });
      settled++;
    } catch (error) {
      if (error === usageAlreadySettled) continue;
      if (error === lookupTimedOut || isNotYetAvailable(error)) deferred++;
      else failed++;
    }
  }

  return { inspected: pending.length, settled, deferred, failed };
}

function hasV2Allocation(event: PendingGatewayUsage): boolean {
  return !!event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata) && Object.hasOwn(event.metadata, "axiomTestAllocationV2");
}

/** No provider lookup here: the same settlement composition is exercised by
 * owned fixtures with explicitly synthetic generation records. */
export async function settleGatewayGenerationInTransaction(transaction: GatewayUsageTransaction, event: PendingGatewayUsage, generation: GatewayGenerationUsage): Promise<void> {
  if (!event.externalUsageId || generation.id !== event.externalUsageId) throw new Error("gateway_generation_identity_mismatch");
  const { providerCostCents, billedCents: computedBilledCents } = gatewayCustomerBilledCents(generation);
  // Real transaction clients coordinate run ownership before workspace/allocation locks.
  const tx = "$queryRawUnsafe" in transaction ? transaction as unknown as Prisma.TransactionClient : null;
  const workspace = tx ? await tx.aIUsageReservation.findUnique({where:{usageEventId:event.id}}) : null;
  const coding = tx && workspace ? await lockCodingFinancial(tx,workspace.id) : null;
  if(coding && coding.status === "settled") {
    const saved = await tx!.usageEvent.findUnique({where:{id:event.id}});
    const billed = Math.min(computedBilledCents,workspace!.reservedCents);
    if(!saved || coding.externalUsageId!==generation.id || coding.providerCents!==providerCostCents || saved.billingStatus!=="settled" || saved.costCents!==providerCostCents || saved.billedCents!==billed || saved.model!==generation.model || saved.inputTokens!==Math.max(0,Math.floor(generation.promptTokens)) || saved.outputTokens!==Math.max(0,Math.floor(generation.completionTokens)) || saved.cachedReadTokens!==Math.max(0,Math.floor(generation.cachedTokens)))codingBudgetUnavailable();
    return;
  }
  if (hasV2Allocation(event)) {
    if (!("$queryRawUnsafe" in transaction) || typeof transaction.$queryRawUnsafe !== "function") throw new Error("attributed_usage_unavailable");
    const result = await settleAttributedUsageV2(transaction as unknown as Prisma.TransactionClient, { eventId: event.id, externalUsageId: event.externalUsageId, providerCostCents, billedCents: computedBilledCents, model: generation.model, inputTokens: Math.max(0, Math.floor(generation.promptTokens)), outputTokens: Math.max(0, Math.floor(generation.completionTokens)), cachedReadTokens: Math.max(0, Math.floor(generation.cachedTokens)) });
    if (result === "already_settled") throw usageAlreadySettled;
    if(coding)await settleCodingLedger(tx!,workspace!.id,event.id,generation.id,providerCostCents);
    return;
  }
  const reservation = transaction.aIUsageReservation
    ? await transaction.aIUsageReservation.findUnique({ where: { usageEventId: event.id }, select: { id: true, organizationId: true, reservedCents: true } })
    : null;
  // Own-key calls: the first part of each month's list price has no fee. Needs a
  // real transaction to read this month's use under a per-workspace lock; without
  // one (synthetic fixtures) the full fee applies, which is never less than the
  // allowance would charge.
  const allowance = tx && reservation && generation.isByok === true ? await byokAllowanceInTransaction(tx, reservation.organizationId, providerCostCents, generation) : null;
  // A customer debit is never allowed to exceed the budget explicitly
  // reserved before this generation. Any provider overrun is platform
  // cost to investigate, not an unapproved customer charge.
  const chargeable = allowance ? allowance.billedCents : computedBilledCents;
  const billedCents = reservation ? Math.min(chargeable, reservation.reservedCents) : chargeable;
  if (reservation && transaction.aIUsageReservation) {
    const reservationUpdate = await transaction.aIUsageReservation.updateMany({
      where: {
        id: reservation.id,
        organizationId: reservation.organizationId,
        status: { in: ["pending_settlement", "reserved"] },
        usageEventId: event.id,
      },
      data: { status: "settled", settledCents: billedCents, settledAt: new Date() },
    });
    if (reservationUpdate.count !== 1) throw reservationTransitionFailed;
  }
  const usageUpdate = await transaction.usageEvent.updateMany({
    where: { id: event.id, billingStatus: "pending" },
    data: {
      model: generation.model,
      inputTokens: Math.max(0, Math.floor(generation.promptTokens)),
      outputTokens: Math.max(0, Math.floor(generation.completionTokens)),
      cachedReadTokens: Math.max(0, Math.floor(generation.cachedTokens)),
      costCents: providerCostCents,
      billedCents,
      billingStatus: "settled",
      ...(allowance && allowance.freeListCents > 0 ? { metadata: { ...metadataObject(event.metadata), byokFreeListCents: allowance.freeListCents } } : {}),
    },
  });
  if (usageUpdate.count !== 1) throw usageAlreadySettled;
  if(coding)await settleCodingLedger(tx!,workspace!.id,event.id,generation.id,providerCostCents);
}

function metadataObject(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {};
}

/**
 * The own-key charge for one call after this month's free allowance. Takes a
 * per-workspace lock for the rest of the transaction so two settlements can't
 * both spend the same allowance.
 */
async function byokAllowanceInTransaction(tx: Prisma.TransactionClient, organizationId: string, providerCostCents: number, generation: GatewayGenerationUsage, now: Date = new Date()): Promise<{ billedCents: number; freeListCents: number }> {
  const upstream = generation.upstreamInferenceCost;
  if (typeof upstream !== "number") throw new Error("invalid_gateway_cost");
  await tx.$queryRawUnsafe('SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext($1))', `byok_allowance_${organizationId}`);
  const rows = await tx.$queryRawUnsafe<Array<{ used: bigint | number | null }>>(
    'SELECT COALESCE(SUM(("metadata"->>\'byokFreeListCents\')::bigint),0) AS used FROM "UsageEvent" WHERE "organizationId"=$1 AND "createdAt">=$2 AND "billingStatus"=\'settled\' AND ("metadata"->>\'byokFreeListCents\') IS NOT NULL',
    organizationId, byokAllowanceMonthStart(now),
  );
  const used = Number(rows[0]?.used ?? 0);
  if (!Number.isSafeInteger(used) || used < 0) throw new Error("byok_allowance_invalid");
  const { feeCents, freeListCents } = byokFeeAfterAllowance(centsFromUsd(upstream), used);
  return { billedCents: providerCostCents + feeCents, freeListCents };
}
