import "server-only";

import { prisma } from "@/lib/db";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import type { ByokHealthFacts, ByokRejectionKind } from "./byokKeyHealthKernel";

const DAY_MS = 86_400_000;

type Repo = Pick<typeof prisma, "usageEvent" | "secureAuditRecord">;

/**
 * Note that Anthropic turned the workspace key away on a direct Agent step.
 * Best-effort: a failed audit write never changes the step's own refusal.
 * The record carries the reason only, never the key or the provider's message.
 */
export async function recordByokKeyRejected(input: { organizationId: string; userId?: string; correlationId: string; kind: ByokRejectionKind; provider?: "anthropic" | "openai" }): Promise<void> {
  const provider = input.provider ?? "anthropic";
  try {
    await recordAudit({
      organizationId: idFactory.organization(input.organizationId),
      ...(input.userId ? { actorUserId: idFactory.user(input.userId) } : {}),
      actorKind: input.userId ? "user" : "system",
      action: "ai.provider_key_rejected",
      outcome: "failure",
      entityRef: `workspace_provider_key:${provider}`,
      correlationId: idFactory.correlation(input.correlationId),
      source: "live",
      detail: { provider, kind: input.kind },
      errorCode: `${provider}_byok_${input.kind}`,
    });
  } catch { /* best-effort */ }
}

/** Facts for a stored key's health line. Never reads or returns the key. */
export async function readByokHealthFacts(organizationId: string, provider: "anthropic" | "openai", keyUpdatedAt: string, now: Date = new Date(), repo: Repo = prisma): Promise<ByokHealthFacts> {
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const where = { organizationId, provider: `${provider}_byok` };
  const [last, recent, rejection] = await Promise.all([
    repo.usageEvent.findFirst({ where, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    repo.usageEvent.findMany({ where: { ...where, createdAt: { gte: since } }, select: { billedCents: true, metadata: true }, take: 5000 }),
    repo.secureAuditRecord.findFirst({
      where: { organizationId, action: "ai.provider_key_rejected", entityRef: `workspace_provider_key:${provider}` },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true, detail: true },
    }),
  ]);
  // Added up in millionths of a dollar: a cached step often costs under a cent.
  let listMicroUsd = 0;
  let v19FeeCents30d = 0;
  const amount = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
  for (const row of recent) {
    v19FeeCents30d += row.billedCents;
    const meta = row.metadata as { listCostCents?: unknown; listCostMicroUsd?: unknown } | null;
    listMicroUsd += amount(meta?.listCostMicroUsd) ?? (amount(meta?.listCostCents) ?? 0) * 10_000;
  }
  const providerListCents30d = Math.round(listMicroUsd / 10_000);
  const kind = (rejection?.detail as { kind?: unknown } | null)?.kind;
  return {
    keyUpdatedAt,
    lastUsedAt: last ? last.createdAt.toISOString() : null,
    lastRejection: rejection ? { at: rejection.occurredAt.toISOString(), kind: kind === "rate_limited" ? "rate_limited" : "auth" } : null,
    steps30d: recent.length,
    providerListCents30d,
    v19FeeCents30d,
  };
}

/** Kept for callers of the first version. */
export function readAnthropicByokHealthFacts(organizationId: string, keyUpdatedAt: string, now: Date = new Date(), repo: Repo = prisma): Promise<ByokHealthFacts> {
  return readByokHealthFacts(organizationId, "anthropic", keyUpdatedAt, now, repo);
}
