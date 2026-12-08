/**
 * Bring your own key (owner-approved 2026-11-29). Pure policy, no IO.
 *
 * A workspace may store its own Anthropic or OpenAI key. Calls then run on that key
 * through the AI Gateway, the provider bills the customer directly, and V19 charges
 * a platform fee of 10% of the provider's list price from the prepaid wallet.
 * If the Gateway has to fall back to V19's own provider credentials (for example the
 * customer key was rejected), the call is billed at the normal credit rate instead.
 */
export const BYOK = {
  feeRate: 0.1,
  /**
   * Free allowance (decided 2026-12-07, Samir left it to us): the first $50 of
   * provider list price on the workspace's own keys each calendar month (UTC)
   * has no V19 fee. V19 pays no provider cost on these calls, so the most it
   * forgoes is $5 of fee per workspace a month.
   */
  freeListCentsPerMonth: 5_000,
  providers: ["anthropic", "openai"] as const,
} as const;

export type ByokProvider = (typeof BYOK.providers)[number];

export const isByokProvider = (value: unknown): value is ByokProvider =>
  typeof value === "string" && (BYOK.providers as readonly string[]).includes(value);

const KEY_SHAPE: Record<ByokProvider, RegExp> = {
  anthropic: /^sk-ant-[A-Za-z0-9_-]{20,300}$/,
  openai: /^sk-[A-Za-z0-9_-]{20,300}$/,
};

/** True when the text has the shape of a key for that provider. Never echoes the key. */
export function validByokKey(provider: ByokProvider, key: unknown): key is string {
  return typeof key === "string" && KEY_SHAPE[provider].test(key) && !(provider === "openai" && key.startsWith("sk-ant-"));
}

export const byokLastFour = (key: string) => key.slice(-4);

/** Encryption context binding a stored key to exactly one workspace and provider. */
export const byokEncryptionContext = (organizationId: string, provider: ByokProvider) =>
  `axiom.workspace-provider-key/v1:${organizationId}:${provider}`;

/** Platform fee in cents for a BYOK call, from the provider's upstream list cost in cents. */
export function byokFeeCents(upstreamCostCents: number): number {
  if (!Number.isSafeInteger(upstreamCostCents) || upstreamCostCents < 0) throw new Error("byok_upstream_cost_invalid");
  return Math.ceil(upstreamCostCents * BYOK.feeRate);
}

/**
 * The fee for one own-key call after the monthly free allowance. `usedFreeListCents`
 * is the list price already covered by the allowance this month. Returns the fee
 * and how much of this call's list price the allowance covered.
 */
export function byokFeeAfterAllowance(upstreamCostCents: number, usedFreeListCents: number): { feeCents: number; freeListCents: number } {
  if (!Number.isSafeInteger(usedFreeListCents) || usedFreeListCents < 0) throw new Error("byok_allowance_invalid");
  const left = Math.max(0, BYOK.freeListCentsPerMonth - usedFreeListCents);
  const freeListCents = Math.min(left, upstreamCostCents);
  return { feeCents: byokFeeCents(upstreamCostCents - freeListCents), freeListCents };
}

/** First instant of the calendar month (UTC) that `now` falls in. */
export const byokAllowanceMonthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** The allowance in the customer's words, for every place the fee appears. */
export const BYOK_ALLOWANCE_TEXT = "The first $50 of own-key usage each month has no fee";

/** Gateway request-scoped credentials. Only ever placed in providerOptions.gateway.byok. */
export type GatewayByokCredentials = Partial<Record<ByokProvider, Array<{ apiKey: string }>>>;
