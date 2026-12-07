/**
 * Pure kernel: one Agent model call as an AI call log row, or null when the call never reached a model.
 * The lane is the feature name, so the log's "By feature" table separates calls paid on the
 * workspace's own Anthropic key from calls on V19's hosted lane without a schema change.
 */
import type { PersistInput } from "@/lib/releaseops/aiCallLogResponder";

export type AgentCallLane = "agent_chat" | "agent_chat_own_key" | "agent_chat_starter";

type Usage = { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null | undefined;

const count = (n: number | undefined): number | null => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null);

/** Errors that mean "no model call failed": the person stopped it, or V19 refused before or instead of the call. */
const NOT_A_MODEL_FAILURE = new Set(["AbortError", "GovernedAiCallRefusal"]);

export function agentCallLogRow(input: {
  organizationId: string;
  lane: AgentCallLane;
  model: string | null;
  latencyMs: number;
  outcome: { ok: true; usage: Usage } | { ok: false; error: unknown };
}): PersistInput | null {
  const base = {
    organizationId: input.organizationId,
    engineName: input.lane,
    model: input.model,
    latencyMs: Math.max(0, Math.round(input.latencyMs)),
  };
  if (input.outcome.ok) {
    const usage = input.outcome.usage;
    const promptTokens = count(usage?.promptTokens);
    const completionTokens = count(usage?.completionTokens);
    return { ...base, outcome: "ok", errorMessage: null, promptTokens, completionTokens,
      totalTokens: count(usage?.totalTokens) ?? (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null) };
  }
  const name = input.outcome.error instanceof Error ? input.outcome.error.name : "";
  if (NOT_A_MODEL_FAILURE.has(name)) return null;
  // Fixed wording only: a provider's error text can carry request details and never goes in the log.
  const errorMessage = name === "AccountedDecisionMalformed" ? "The model's answer could not be read" : "The model call did not finish";
  return { ...base, outcome: "error", errorMessage, promptTokens: null, completionTokens: null, totalTokens: null };
}
