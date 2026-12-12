import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { assertOnlineAIDispatch } from "@/lib/ai/installationDispatchMode";
import { denyIsolatedExternalIO } from "@/lib/billing/isolatedApplication/runtime";
import { safeForModel } from "@/lib/ai/modelInput";
import type { AgentImage } from "@/lib/ai/agentImages";
import { anthropicCachePlan } from "@/lib/ai/anthropicByokCachePlan";
import { ANTHROPIC_BYOK_OUTPUT_TOKENS, directAnthropicModel, type AnthropicUsage } from "@/lib/ai/anthropicByokPricing";

export type AnthropicByokResult = Readonly<{
  text: string;
  /** Anthropic message id (msg_...): the usage receipt for this call. */
  messageId: string;
  gatewayModel: string;
  finishReason: "stop" | "length";
  usage: AnthropicUsage;
  latencyMs: number;
}>;

/** Fixed failure. Raw provider errors can echo the prompt or account details. */
export class AnthropicByokCallFailed extends Error {
  constructor(readonly kind: "auth" | "rate_limited" | "refused" | "bad_response" | "unavailable") {
    super(`anthropic_byok_${kind}`);
    this.name = "AnthropicByokCallFailed";
  }
}

/**
 * One Messages call on the workspace's own Anthropic key, straight to
 * api.anthropic.com. No retries (each step has exactly one admitted attempt),
 * no tools, bounded output, prompt caching on (5-minute). Text deltas go to onText for the live draft.
 */
export async function sendAnthropicByokMessage(input: {
  apiKey: string;
  gatewayModel: string;
  prompt: string;
  system: string;
  images?: readonly AgentImage[];
  abortSignal?: AbortSignal;
  onText?: (raw: string) => void;
}): Promise<AnthropicByokResult> {
  denyIsolatedExternalIO(); assertOnlineAIDispatch();
  const model = directAnthropicModel(input.gatewayModel);
  if (!model) throw new AnthropicByokCallFailed("unavailable");
  const started = Date.now();
  const client = new Anthropic({ apiKey: input.apiKey, maxRetries: 0, timeout: 120_000 });
  const prompt = safeForModel(input.prompt);
  const content: Anthropic.ContentBlockParam[] = [
    // Cut and marked so each step reads the framing and earlier conversation from Anthropic's cache.
    ...anthropicCachePlan(prompt).map(block => ({ type: "text" as const, text: block.text, ...(block.cache ? { cache_control: { type: "ephemeral" as const } } : {}) })),
    ...(input.images ?? []).map(image => ({ type: "image" as const, source: { type: "base64" as const, media_type: image.mediaType, data: image.data } })),
  ];
  let raw = "";
  let message: Anthropic.Message;
  try {
    const stream = client.messages.stream({
      model: model.apiModel,
      max_tokens: ANTHROPIC_BYOK_OUTPUT_TOKENS,
      system: safeForModel(input.system),
      messages: [{ role: "user", content }],
      ...(model.thinking ? { thinking: { type: model.thinking } } : {}),
      output_config: { effort: model.thinking ? "medium" : "low" },
    }, { signal: input.abortSignal });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        raw += event.delta.text;
        if (raw.length > 131_072) { stream.abort(); throw new AnthropicByokCallFailed("bad_response"); }
        input.onText?.(raw);
      }
    }
    message = await stream.finalMessage();
  } catch (error) {
    if (error instanceof AnthropicByokCallFailed) throw error;
    if (input.abortSignal?.aborted) throw error;
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new AnthropicByokCallFailed("auth");
    if (error instanceof Anthropic.RateLimitError) throw new AnthropicByokCallFailed("rate_limited");
    throw new AnthropicByokCallFailed("unavailable");
  }
  if (message.stop_reason === "refusal") throw new AnthropicByokCallFailed("refused");
  if (message.stop_reason !== "end_turn" && message.stop_reason !== "max_tokens") throw new AnthropicByokCallFailed("bad_response");
  if (typeof message.id !== "string" || !/^msg_[A-Za-z0-9_-]{1,200}$/.test(message.id)) throw new AnthropicByokCallFailed("bad_response");
  const text = message.content.filter((block): block is Anthropic.TextBlock => block.type === "text").map(block => block.text).join("");
  const usage: AnthropicUsage = {
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
    cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
  };
  if (![usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens].every(n => Number.isSafeInteger(n) && n >= 0) || usage.outputTokens > ANTHROPIC_BYOK_OUTPUT_TOKENS) {
    throw new AnthropicByokCallFailed("bad_response");
  }
  return {
    text, messageId: message.id, gatewayModel: input.gatewayModel,
    finishReason: message.stop_reason === "max_tokens" ? "length" : "stop",
    usage, latencyMs: Date.now() - started,
  };
}
