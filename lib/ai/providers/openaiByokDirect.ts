import "server-only";
import OpenAI from "openai";
import { assertOnlineAIDispatch } from "@/lib/ai/installationDispatchMode";
import { denyIsolatedExternalIO } from "@/lib/billing/isolatedApplication/runtime";
import { redact } from "@/lib/security/redaction";
import type { AgentImage } from "@/lib/ai/agentImages";
import { OPENAI_BYOK_OUTPUT_TOKENS, directOpenAIModel, type OpenAIUsage } from "@/lib/ai/openaiByokPricing";

export type OpenAIByokResult = Readonly<{
  text: string;
  /** OpenAI response id (resp_...): the usage receipt for this call. */
  responseId: string;
  gatewayModel: string;
  finishReason: "stop" | "length";
  usage: OpenAIUsage;
  latencyMs: number;
}>;

/** Fixed failure. Raw provider errors can echo the prompt or account details. */
export class OpenAIByokCallFailed extends Error {
  constructor(readonly kind: "auth" | "rate_limited" | "refused" | "bad_response" | "unavailable") {
    super(`openai_byok_${kind}`);
    this.name = "OpenAIByokCallFailed";
  }
}

/**
 * One Responses call on the workspace's own OpenAI key, straight to
 * api.openai.com. No retries, no tools, JSON output, bounded output, not stored
 * by OpenAI. OpenAI caches repeated prompt prefixes on its own, so the stable
 * framing goes first. Text deltas go to onText for the live draft.
 */
export async function sendOpenAIByokMessage(input: {
  apiKey: string;
  gatewayModel: string;
  prompt: string;
  system: string;
  images?: readonly AgentImage[];
  abortSignal?: AbortSignal;
  onText?: (raw: string) => void;
}): Promise<OpenAIByokResult> {
  denyIsolatedExternalIO(); assertOnlineAIDispatch();
  const model = directOpenAIModel(input.gatewayModel);
  if (!model) throw new OpenAIByokCallFailed("unavailable");
  const started = Date.now();
  const client = new OpenAI({ apiKey: input.apiKey, maxRetries: 0, timeout: 120_000 });
  let raw = "";
  let response: OpenAI.Responses.Response;
  try {
    const stream = client.responses.stream({
      model: model.apiModel,
      instructions: redact(input.system),
      input: [{ role: "user", content: [
        { type: "input_text", text: redact(input.prompt) },
        ...(input.images ?? []).map(image => ({ type: "input_image" as const, detail: "auto" as const, image_url: `data:${image.mediaType};base64,${image.data}` })),
      ] }],
      max_output_tokens: OPENAI_BYOK_OUTPUT_TOKENS,
      reasoning: { effort: "low" },
      text: { format: { type: "json_object" } },
      store: false,
    }, { signal: input.abortSignal });
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") {
        raw += event.delta;
        if (raw.length > 131_072) { stream.abort(); throw new OpenAIByokCallFailed("bad_response"); }
        input.onText?.(raw);
      }
    }
    response = await stream.finalResponse();
  } catch (error) {
    if (error instanceof OpenAIByokCallFailed) throw error;
    if (input.abortSignal?.aborted) throw error;
    if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) throw new OpenAIByokCallFailed("auth");
    if (error instanceof OpenAI.RateLimitError) throw new OpenAIByokCallFailed("rate_limited");
    throw new OpenAIByokCallFailed("unavailable");
  }
  const incomplete = response.status === "incomplete" ? response.incomplete_details?.reason : undefined;
  if (incomplete === "content_filter") throw new OpenAIByokCallFailed("refused");
  if (response.status !== "completed" && incomplete !== "max_output_tokens") throw new OpenAIByokCallFailed("bad_response");
  if (typeof response.id !== "string" || !/^resp_[A-Za-z0-9_-]{1,200}$/.test(response.id)) throw new OpenAIByokCallFailed("bad_response");
  const refused = response.output.some(item => item.type === "message" && item.content.some(part => part.type === "refusal"));
  if (refused) throw new OpenAIByokCallFailed("refused");
  const u = response.usage;
  if (!u) throw new OpenAIByokCallFailed("bad_response");
  const usage: OpenAIUsage = {
    inputTokens: u.input_tokens,
    cachedTokens: u.input_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: u.input_tokens_details?.cache_write_tokens ?? 0,
    outputTokens: u.output_tokens,
  };
  if (![usage.inputTokens, usage.cachedTokens, usage.cacheWriteTokens, usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)
    || usage.cachedTokens + usage.cacheWriteTokens > usage.inputTokens || usage.outputTokens > OPENAI_BYOK_OUTPUT_TOKENS) {
    throw new OpenAIByokCallFailed("bad_response");
  }
  return {
    text: response.output_text, responseId: response.id, gatewayModel: input.gatewayModel,
    finishReason: incomplete === "max_output_tokens" ? "length" : "stop",
    usage, latencyMs: Date.now() - started,
  };
}
