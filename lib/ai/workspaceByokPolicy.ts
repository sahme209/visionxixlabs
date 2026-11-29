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

/** Gateway request-scoped credentials. Only ever placed in providerOptions.gateway.byok. */
export type GatewayByokCredentials = Partial<Record<ByokProvider, Array<{ apiKey: string }>>>;
