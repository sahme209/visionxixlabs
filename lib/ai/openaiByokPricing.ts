/**
 * Bring your own OpenAI key, called directly (no AI Gateway). Pure pricing, no IO.
 *
 * Same reason as the Anthropic lane: through the Gateway a failed customer-key
 * call can be retried on Vercel's keys at full price, so V19 had to hold the
 * full credit price. Sent straight to OpenAI, nothing can land on V19's keys,
 * so the hold only has to cover the 10% fee.
 *
 * Prices: OpenAI standard tier as listed in the Vercel AI Gateway catalog for
 * the same models (checked 2026-12-12), in nano-dollars per token. Above
 * 272,000 input tokens a call is priced at the long-context rate (2x input and
 * cache, 1.5x output). A model missing here keeps the Gateway path.
 */

import { byokFeeCents } from "./workspaceByokPolicy";
import { AGENT_IMAGE_ESTIMATED_TOKENS } from "./agentImages";

type OpenAIDirectModel = Readonly<{ apiModel: string; input: bigint; cacheRead: bigint; output: bigint }>;

const m = (apiModel: string, input: number, cacheRead: number, output: number): OpenAIDirectModel =>
  Object.freeze({ apiModel, input: BigInt(input), cacheRead: BigInt(cacheRead), output: BigInt(output) });

const DIRECT_MODELS: Readonly<Record<string, OpenAIDirectModel>> = Object.freeze({
  "openai/gpt-6.3-astra": m("gpt-6.3-astra", 8_000, 400, 40_000),
  "openai/gpt-6.2-astra": m("gpt-6.2-astra", 8_000, 400, 40_000),
  "openai/gpt-6.2-sol": m("gpt-6.2-sol", 2_000, 100, 10_000),
  "openai/gpt-6.1-sol": m("gpt-6.1-sol", 2_000, 100, 10_000),
  "openai/gpt-6.1-terra": m("gpt-6.1-terra", 1_000, 50, 5_000),
  "openai/gpt-6-astra": m("gpt-6-astra", 10_000, 1_000, 50_000),
  "openai/gpt-6-sol": m("gpt-6-sol", 2_000, 200, 10_000),
  "openai/gpt-6-luna": m("gpt-6-luna", 100, 10, 500),
});

export const OPENAI_LONG_CONTEXT_FROM = 272_001;
const OVERHEAD_TOKENS = 8_192;
export const OPENAI_BYOK_OUTPUT_TOKENS = 4_096;

export function directOpenAIModel(gatewayModel: string | undefined): OpenAIDirectModel | undefined {
  return gatewayModel && Object.hasOwn(DIRECT_MODELS, gatewayModel) ? DIRECT_MODELS[gatewayModel] : undefined;
}

export type OpenAIUsage = Readonly<{ inputTokens: number; cachedTokens: number; cacheWriteTokens: number; outputTokens: number }>;

function costNano(model: OpenAIDirectModel, usage: OpenAIUsage): bigint {
  const counts = [usage.inputTokens, usage.cachedTokens, usage.cacheWriteTokens, usage.outputTokens];
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0) || usage.cachedTokens + usage.cacheWriteTokens > usage.inputTokens) throw new Error("openai_byok_usage_invalid");
  const long = usage.inputTokens >= OPENAI_LONG_CONTEXT_FROM;
  const inMul = BigInt(long ? 2 : 1);
  const uncached = BigInt(usage.inputTokens - usage.cachedTokens - usage.cacheWriteTokens);
  const inputNano = uncached * model.input * inMul
    + (BigInt(usage.cacheWriteTokens) * model.input * inMul * BigInt(125)) / BigInt(100)
    + BigInt(usage.cachedTokens) * model.cacheRead * inMul;
  const outputNano = long ? (BigInt(usage.outputTokens) * model.output * BigInt(3)) / BigInt(2) : BigInt(usage.outputTokens) * model.output;
  return inputNano + outputNano;
}

const toCents = (nano: bigint) => {
  const cents = (nano + BigInt(9_999_999)) / BigInt(10_000_000);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("openai_byok_cost_invalid");
  return Number(cents);
};

/** Wallet hold for one call: 10% of the most it can cost (every input token written to cache, long-context rate if it could reach it). */
export function openaiByokHoldCents(model: OpenAIDirectModel, payloadBytes: number, imageCount = 0): number {
  if (!Number.isSafeInteger(payloadBytes) || payloadBytes < 0 || !Number.isSafeInteger(imageCount) || imageCount < 0) throw new Error("openai_byok_payload_invalid");
  const inputTokens = payloadBytes + OVERHEAD_TOKENS + imageCount * AGENT_IMAGE_ESTIMATED_TOKENS;
  const maximum = toCents(costNano(model, { inputTokens, cachedTokens: 0, cacheWriteTokens: inputTokens, outputTokens: OPENAI_BYOK_OUTPUT_TOKENS }));
  return Math.max(1, byokFeeCents(maximum));
}

/** List price in cents of a finished call, rounded up (the fee is worked out from it). */
export function openaiListCostCents(model: OpenAIDirectModel, usage: OpenAIUsage): number {
  return toCents(costNano(model, usage));
}

/** The same price in millionths of a dollar, for totals shown to people. */
export function openaiListCostMicroUsd(model: OpenAIDirectModel, usage: OpenAIUsage): number {
  const micro = (costNano(model, usage) + BigInt(999)) / BigInt(1_000);
  if (micro > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("openai_byok_cost_invalid");
  return Number(micro);
}
