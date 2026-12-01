/**
 * The V19 AI model slot. Product code asks for the model named `v19-ai`;
 * which weights answer to that name is a deployment detail. Today the slot
 * is filled by an unmodified open-weights base model (see
 * ml/v19-ai/Modelfile); after the fine-tune it is filled by V19's own
 * weights. No call site changes when the weights are swapped.
 *
 * Pure. The slot never adds a provider, never bypasses the governed path and
 * never falls back to a cloud model: it is only a model id that local
 * providers (Ollama, LM Studio, a customer-hosted vLLM) can serve.
 */

export const V19_AI_MODEL_ID = "v19-ai";

export type V19AiSlotSource = "fine_tuned" | "base_preview";

export interface V19AiSlotFill {
  /** Model id local runtimes must expose. Always V19_AI_MODEL_ID. */
  modelId: string;
  /** What currently fills the slot. */
  source: V19AiSlotSource;
  /** Open-weights model the slot is built from (Ollama tag). */
  baseModel: string;
  /** Licence of the weights that fill the slot. Apache-2.0 or MIT only. */
  licence: "Apache-2.0" | "MIT";
}

/**
 * Recommended fill until V19's fine-tuned weights ship. Chosen from the
 * ml/v19-ai benchmark; change it only together with ml/v19-ai/Modelfile.
 */
export const V19_AI_SLOT_DEFAULT: V19AiSlotFill = {
  modelId: V19_AI_MODEL_ID,
  source: "base_preview",
  baseModel: "qwen3.5:4b",
  licence: "Apache-2.0",
};

/** True when a model id refers to the V19 AI slot (with or without an Ollama tag). */
export function isV19AiModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  return id === V19_AI_MODEL_ID || id.startsWith(`${V19_AI_MODEL_ID}:`);
}
