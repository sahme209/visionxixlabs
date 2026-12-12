import "server-only";
import type { AgentImage } from "@/lib/ai/agentImages";
import type { GatewayByokCredentials } from "@/lib/ai/workspaceByokPolicy";
import { anthropicByokHoldCents, anthropicListCostCents, anthropicListCostMicroUsd, directAnthropicModel } from "@/lib/ai/anthropicByokPricing";
import { openaiByokHoldCents, openaiListCostCents, openaiListCostMicroUsd, directOpenAIModel } from "@/lib/ai/openaiByokPricing";
import { AnthropicByokCallFailed, sendAnthropicByokMessage } from "@/lib/ai/providers/anthropicByokDirect";
import { OpenAIByokCallFailed, sendOpenAIByokMessage } from "@/lib/ai/providers/openaiByokDirect";
import type { ByokRejectionKind } from "@/lib/ai/byokKeyHealthKernel";

export type DirectLaneResult = Readonly<{
  text: string; receiptId: string; finishReason: "stop" | "length"; latencyMs: number;
  promptTokens: number; outputTokens: number; cacheReadTokens: number; listCostCents: number; listCostMicroUsd: number;
}>;

/** One provider's direct own-key lane: same admission, settlement and refusals for both. */
export type DirectLane = Readonly<{
  provider: "anthropic" | "openai";
  gatewayModel: string;
  holdCents(payloadBytes: number, imageCount: number): number;
  send(input: { prompt: string; system: string; images?: readonly AgentImage[]; abortSignal?: AbortSignal; onText?: (raw: string) => void }): Promise<DirectLaneResult>;
  /** The customer's key was turned away (theirs to fix, never retried on V19's keys). */
  keyFailure(error: unknown): ByokRejectionKind | undefined;
}>;

const keyKind = (kind: string): ByokRejectionKind | undefined => (kind === "auth" || kind === "rate_limited" ? kind : undefined);

/**
 * The direct lane for this model and the workspace's stored keys, or undefined
 * (the Gateway path then runs unchanged). Each provider has its own kill switch.
 */
export function directLaneFor(byok: GatewayByokCredentials | null | undefined, gatewayModel: string | undefined): DirectLane | undefined {
  if (!gatewayModel) return undefined;
  const anthropicKey = byok?.anthropic?.[0]?.apiKey;
  const anthropic = anthropicKey && process.env.AXIOM_BYOK_ANTHROPIC_DIRECT !== "off" ? directAnthropicModel(gatewayModel) : undefined;
  if (anthropicKey && anthropic) {
    return {
      provider: "anthropic", gatewayModel,
      holdCents: (bytes, images) => anthropicByokHoldCents(anthropic, bytes, images),
      async send(input) {
        const r = await sendAnthropicByokMessage({ apiKey: anthropicKey, gatewayModel, ...input });
        return {
          text: r.text, receiptId: r.messageId, finishReason: r.finishReason, latencyMs: r.latencyMs,
          promptTokens: r.usage.inputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens,
          outputTokens: r.usage.outputTokens, cacheReadTokens: r.usage.cacheReadTokens,
          listCostCents: anthropicListCostCents(anthropic, r.usage), listCostMicroUsd: anthropicListCostMicroUsd(anthropic, r.usage),
        };
      },
      keyFailure: error => (error instanceof AnthropicByokCallFailed ? keyKind(error.kind) : undefined),
    };
  }
  const openaiKey = byok?.openai?.[0]?.apiKey;
  const openai = openaiKey && process.env.AXIOM_BYOK_OPENAI_DIRECT !== "off" ? directOpenAIModel(gatewayModel) : undefined;
  if (openaiKey && openai) {
    return {
      provider: "openai", gatewayModel,
      holdCents: (bytes, images) => openaiByokHoldCents(openai, bytes, images),
      async send(input) {
        const r = await sendOpenAIByokMessage({ apiKey: openaiKey, gatewayModel, ...input });
        return {
          text: r.text, receiptId: r.responseId, finishReason: r.finishReason, latencyMs: r.latencyMs,
          promptTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, cacheReadTokens: r.usage.cachedTokens,
          listCostCents: openaiListCostCents(openai, r.usage), listCostMicroUsd: openaiListCostMicroUsd(openai, r.usage),
        };
      },
      keyFailure: error => (error instanceof OpenAIByokCallFailed ? keyKind(error.kind) : undefined),
    };
  }
  return undefined;
}
