/**
 * Bring your own Anthropic key, called directly (no AI Gateway). Pure pricing
 * and request planning, no IO.
 *
 * Why direct: through the Gateway a failed customer-key call can be retried on
 * Vercel's keys at full price, so V19 had to hold the full credit price of every
 * step even on BYOK. Sent straight to Anthropic with the workspace's own key,
 * nothing can be billed to V19's keys, so the only wallet charge is the 10%
 * platform fee and the hold only has to cover that fee.
 *
 * Prices are Anthropic first-party list prices (platform.claude.com pricing,
 * checked 2026-12-06), in nano-dollars per token. A model missing here is never
 * called directly; it keeps the existing Gateway path.
 */

import { byokFeeCents } from "./workspaceByokPolicy";
import { AGENT_IMAGE_ESTIMATED_TOKENS } from "./agentImages";

type DirectModel = Readonly<{
  /** Anthropic API model id. */
  apiModel: string;
  /** Nano-dollars per input token and per output token (list price). */
  input: bigint;
  output: bigint;
  /** Sonnet 5.5 rejects disabled thinking; between_tools keeps the output budget for the answer. */
  thinking?: "between_tools";
}>;

const DIRECT_MODELS: Readonly<Record<string, DirectModel>> = Object.freeze({
  "anthropic/claude-sonnet-5.5": { apiModel: "claude-sonnet-5-5", input: BigInt(2_000), output: BigInt(10_000), thinking: "between_tools" },
  "anthropic/claude-sonnet-5": { apiModel: "claude-sonnet-5", input: BigInt(2_000), output: BigInt(10_000) },
  "anthropic/claude-opus-5.5": { apiModel: "claude-opus-5-5", input: BigInt(4_000), output: BigInt(20_000) },
  "anthropic/claude-opus-5": { apiModel: "claude-opus-5", input: BigInt(5_000), output: BigInt(25_000) },
  "anthropic/claude-fable-5.2": { apiModel: "claude-fable-5-2", input: BigInt(8_000), output: BigInt(40_000) },
  // Haiku 5.5 is cheaper below 100K prompt tokens; the higher tier keeps the hold conservative.
  "anthropic/claude-haiku-5.5": { apiModel: "claude-haiku-5-5", input: BigInt(500), output: BigInt(2_500) },
});

/** Fixed per-request overhead (system prompt, message framing) added to the byte estimate. */
const OVERHEAD_TOKENS = 8_192;

export const ANTHROPIC_BYOK_OUTPUT_TOKENS = 4_096;

export function directAnthropicModel(gatewayModel: string | undefined): DirectModel | undefined {
  return gatewayModel && Object.hasOwn(DIRECT_MODELS, gatewayModel) ? DIRECT_MODELS[gatewayModel] : undefined;
}

/** Whole cents, rounded up, for a nano-dollar amount. */
function centsFromNano(nano: bigint): number {
  const cents = (nano + BigInt(9_999_999)) / BigInt(10_000_000);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("anthropic_byok_cost_invalid");
  return Number(cents);
}

/**
 * The wallet hold for one direct call: 10% of the most the call can cost at list
 * price. A token is never smaller than one byte, so bytes bound input tokens;
 * max_tokens bounds output (thinking included).
 */
export function anthropicByokHoldCents(model: DirectModel, payloadBytes: number, imageCount = 0): number {
  if (!Number.isSafeInteger(payloadBytes) || payloadBytes < 0 || !Number.isSafeInteger(imageCount) || imageCount < 0) throw new Error("anthropic_byok_payload_invalid");
  const inputTokens = BigInt(payloadBytes + OVERHEAD_TOKENS + imageCount * AGENT_IMAGE_ESTIMATED_TOKENS);
  const maximum = centsFromNano(inputTokens * model.input + BigInt(ANTHROPIC_BYOK_OUTPUT_TOKENS) * model.output);
  return Math.max(1, byokFeeCents(maximum));
}

export type AnthropicUsage = Readonly<{ inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>;

/** List price in cents of a finished call, from the usage Anthropic reported. */
export function anthropicListCostCents(model: DirectModel, usage: AnthropicUsage): number {
  const counts = [usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens];
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error("anthropic_byok_usage_invalid");
  // Cache writes cost 1.25x input and cache reads 0.1x input (5-minute cache).
  const nano = BigInt(usage.inputTokens) * model.input
    + BigInt(usage.outputTokens) * model.output
    + (BigInt(usage.cacheWriteTokens) * model.input * BigInt(125)) / BigInt(100)
    + (BigInt(usage.cacheReadTokens) * model.input) / BigInt(10);
  return centsFromNano(nano);
}
