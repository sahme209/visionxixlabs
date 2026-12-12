import type { AgentImage } from "@/lib/ai/agentImages";
import {readInstallationAIMode} from "@/lib/ai/customerHostedConfig";
import { SMALL_SONNET_55_MODEL, SMALL_SONNET_55_OUTPUT_TOKENS } from "@/lib/billing/smallSonnet55Request";
import { effectiveGatewayModel, gatewayModelOutputBoundVerified } from "@/lib/ai/effectiveGatewayModel";
import { boundedStructuredAIInput } from "@/lib/ai/inputByteBound";
import { minimizeForModel } from "@/lib/ai/contextRedaction";
/**
 * The one place the agent decision loop is allowed to call an LLM.
 * Mirrors the exact fail-closed sequence lib/releaseops/instrumentedAiFetcher.ts
 * already uses for workspace-scoped AI calls: AI is opt-in per workspace
 * (never defaults to enabled), a credit-meter outage fails closed, and an
 * unresolvable provider policy fails closed — never silently falls back
 * to an unapproved provider or an unmetered call.
 */

import "server-only";

import { getAIProviderManager } from "@/lib/ai/AIProviderManager";
import { gatewayPolicyModelIds, loadWorkspaceAIProviderPolicyWithState, resolveWorkspaceAIProviderPolicy } from "@/lib/ai/workspaceProviderPolicy";
import { checkWorkspaceAICredits } from "@/lib/billing/checkWorkspaceAICredits";
import { isAIProviderName, type AIProviderName, type AITextResponse } from "@/lib/ai/AIProvider";
import { admitGovernedExtract } from "@/lib/billing/governedExtractAdmission";
import { AI_REQUEST_MAX_OUTPUT_TOKENS } from "@/lib/billing/requestReservationCents";
import { isConcreteGatewayModelId, loadGatewayModelCatalog } from "@/lib/ai/gatewayModelCatalog";
import { GovernedAiCallRefusal } from "./governedAiCallRefusal";
import { SMALL_SONNET_MODEL } from "@/lib/billing/smallSonnetRequest";
import { AICreditAdmissionRefusal } from "@/lib/billing/aiCreditAdmissionRefusal";
import { AgentStreamInterrupted } from "@/lib/ai/streamedDecisionMessage";
import { readWorkspaceByokCredentials } from "@/lib/ai/workspaceByok";
import { admitByokDirectExtract, consumeByokDirectAdmission } from "@/lib/billing/governedExtractAdmission";
import { anthropicByokHoldCents, anthropicListCostCents, anthropicListCostMicroUsd, directAnthropicModel } from "@/lib/ai/anthropicByokPricing";
import { AnthropicByokCallFailed, sendAnthropicByokMessage } from "@/lib/ai/providers/anthropicByokDirect";
import { recordByokKeyRejected } from "@/lib/ai/workspaceByokHealth";
import { parseGatewayStructuredResponse } from "@/lib/ai/providers/VercelGatewayProvider";
import { firstJsonObjectText } from "@/lib/ai/firstJsonObject";
import { AccountedDecisionMalformed } from "@/lib/ai/accountedDecisionMalformed";
import { streamedDecisionMessage } from "@/lib/ai/streamedDecisionMessage";
import { starterLaneConfigured } from "@/lib/billing/starterActions";
import { claimStarterAction, readStarterBalance } from "@/lib/billing/starterActionStore";
import { loggedAgentCall, type AgentCallNote } from "./agentCallLog";

export type GovernedAiCallError =
  | "workspace_ai_disabled"
  | "workspace_ai_provider_unavailable"
  | "workspace_ai_model_not_allowed"
  | "workspace_ai_output_bound_unverified"
  | "workspace_ai_policy_unavailable"
  | "workspace_ai_credit_meter_unavailable"
  | "workspace_ai_credit_pool_exhausted"
  | "workspace_ai_credit_budget_exceeded"
  | "workspace_ai_invoice_overdue"
  | "workspace_ai_images_unsupported"
  | "workspace_ai_byok_key_failed";

export type GovernedAiCallResult =
  | {
    ok: true;
    /**
     * Keep provider-reported token data attached to the governed response.
     * Callers must not derive a customer price from it: gateway settlement and
     * workspace credit policy are authoritative for that separately.
     */
    /** images: the current request's validated images; only the hosted AI Gateway lane sends them. */
    extract: <T>(text: string, schemaHint: string, correlationId: string, images?: readonly AgentImage[]) => Promise<{
      data: T;
      usage?: AITextResponse["usage"];
    }>;
    /**
     * One web search on its own credit hold, through the same live policy checks as extract.
     * Absent on lanes without hosted search (the starter model and customer-hosted models).
     * Returns the raw search tool output, or throws GovernedAiCallRefusal.
     */
    search?: (query: string, correlationId: string) => Promise<unknown>;
    /**
     * One dictation clip turned into text on its own credit hold, through the same live policy checks.
     * Absent on lanes without hosted models. Returns the transcript, or throws GovernedAiCallRefusal.
     */
    transcribe?: (audio: Uint8Array, mediaType: string, model: string, correlationId: string, prompt?: string) => Promise<string>;
  }
  | { ok: false; error: GovernedAiCallError };

/** Current server authority snapshot; no model or provider comes from model
 * output. A managed service-default can remain implicit for legacy clients. */
async function currentDispatch(organizationId: string, preferredProvider?: string, preferredModel?: string) {
  if (preferredModel !== undefined && (!isConcreteGatewayModelId(preferredModel) || preferredProvider !== "vercel_gateway")) {
    return { ok: false as const, error: "workspace_ai_model_not_allowed" as const };
  }
  const loaded = await loadWorkspaceAIProviderPolicyWithState(organizationId).catch(() => null);
  if (!loaded || loaded.storageState !== "ready") return { ok: false as const, error: "workspace_ai_policy_unavailable" as const };
  const manager = getAIProviderManager();
  const serviceStatus = manager.status();
  const policy = resolveWorkspaceAIProviderPolicy({
    stored: loaded.policy,
    serviceEnabled: serviceStatus.filter(p => p.configured && p.provider === "vercel_gateway" && manager.isServiceProviderAvailable(p.provider)).map(p => p.provider),
  });
  if (!policy.enabled) return { ok: false as const, error: "workspace_ai_disabled" as const };
  if (policy.allowedProviders.length === 0) return { ok: false as const, error: "workspace_ai_provider_unavailable" as const };
  if (preferredProvider && (!isAIProviderName(preferredProvider) || !policy.allowedProviders.includes(preferredProvider))) {
    return { ok: false as const, error: "workspace_ai_model_not_allowed" as const };
  }
  if (preferredModel !== undefined && !gatewayPolicyModelIds(policy).includes(preferredModel)) {
    return { ok: false as const, error: "workspace_ai_model_not_allowed" as const };
  }
  const selected = preferredModel ?? policy.modelSelections.vercel_gateway;
  const effectiveModel = effectiveGatewayModel({ model: preferredModel, modelSelection: policy.modelSelections.vercel_gateway,
    defaultModel: serviceStatus.find(row => row.provider === "vercel_gateway")?.defaultModel });
  if (!gatewayModelOutputBoundVerified(effectiveModel)) {
    return { ok: false as const, error: "workspace_ai_output_bound_unverified" as const };
  }
  if (policy.allowedProviders.includes("vercel_gateway") && selected && selected !== "service-default" && !selected.startsWith("vmc/")) {
    // Dispatch deliberately bypasses the UI catalog's 900-second cache. The
    // service allowlist is applied by the existing loader on every read.
    const catalog = await loadGatewayModelCatalog({ freshness: "current" }).catch(() => null);
    if (!catalog) return { ok: false as const, error: "workspace_ai_policy_unavailable" as const };
    if (!catalog.some(model => model.id === selected)) return { ok: false as const, error: "workspace_ai_model_not_allowed" as const };
  }
  const only: AIProviderName | undefined = preferredProvider && isAIProviderName(preferredProvider) ? preferredProvider : undefined;
  return { ok: true as const, manager, policy, only, effectiveModel };
}

export async function resolveGovernedAiCall(organizationId: string, preferredProvider: string | undefined, userId: string, preferredModel?: string, streaming?: { abortSignal: AbortSignal; onDraft: (message: string) => void; beforeAdmission?: () => Promise<void> }): Promise<GovernedAiCallResult> {
  if (!userId) return { ok: false, error: "workspace_ai_credit_meter_unavailable" };
  const installationMode = readInstallationAIMode(process.env.AXIOM_OFFLINE_MODE);
  if (installationMode === "unavailable" || installationMode === "online" && preferredProvider === "customer_hosted") return { ok: false, error: "workspace_ai_provider_unavailable" };
  if (installationMode === "offline") {
    const {resolveCustomerHostedGovernedAiCall} = await import("./customerHostedGovernedAiCall");
    return resolveCustomerHostedGovernedAiCall(organizationId, preferredProvider, userId, preferredModel, streaming);
  }
  const creditDecision = await checkWorkspaceAICredits(organizationId, 0, { failClosedOnUsageReadError: true }).catch(() => null);
  if (!creditDecision) return { ok: false, error: "workspace_ai_credit_meter_unavailable" };
  if (creditDecision.kind === "block") return resolveStarterLane(organizationId, userId);
  const initial = await currentDispatch(organizationId, preferredProvider, preferredModel);
  if (!initial.ok) return initial;
  return {
    ok: true,
    extract: async <T>(rawText: string, schemaHint: string, correlationId: string, images?: readonly AgentImage[]) => {
      const note: AgentCallNote = { lane: "agent_chat", model: null, sent: false };
      return loggedAgentCall(organizationId, note, async () => {
      streaming?.abortSignal.throwIfAborted();
      // A7.16 context minimization: credentials never reach a model through the governed path.
      const text = minimizeForModel(rawText).text;
      // A loop's initial opt-in is not lasting authority: reread before EACH
      // actual extract, including repair, and before creating its budget hold.
      const current = await currentDispatch(organizationId, preferredProvider, preferredModel);
      if (!current.ok) throw new GovernedAiCallRefusal(current.error);
      // Bring your own key: read before any credit hold. A stored key that cannot be
      // read refuses the call rather than silently running on V19's own keys.
      const byok = await readWorkspaceByokCredentials(organizationId).catch(() => {
        throw new GovernedAiCallRefusal("workspace_ai_policy_unavailable");
      });
      streaming?.abortSignal.throwIfAborted();
      const scope = { organizationId, userId, correlationId };
      const model = preferredModel ?? current.policy.modelSelections.vercel_gateway;
      boundedStructuredAIInput(text, schemaHint);
      // Optional narrower caller fence, after awaited model-policy discovery.
      // A denial cannot create an admission or a credit hold.
      await streaming?.beforeAdmission?.();
      streaming?.abortSignal.throwIfAborted();
      // Own Anthropic key: call Anthropic directly and hold only the 10% fee.
      // Anything this lane can't serve keeps the Gateway path below unchanged.
      const anthropicKey = byok?.anthropic?.[0]?.apiKey;
      const directModel = anthropicKey && process.env.AXIOM_BYOK_ANTHROPIC_DIRECT !== "off" ? directAnthropicModel(current.effectiveModel) : undefined;
      if (anthropicKey && directModel && current.effectiveModel) {
        note.lane = "agent_chat_own_key"; note.model = current.effectiveModel;
        const direct = await extractDirect<T>(anthropicKey, current.effectiveModel, directModel, text, schemaHint, correlationId, images, note);
        if (direct) return direct;
        note.lane = "agent_chat";
        await streaming?.beforeAdmission?.();
        streaming?.abortSignal.throwIfAborted();
      }
      const admission = await ((model === SMALL_SONNET_MODEL || model === SMALL_SONNET_55_MODEL)
        ? admitGovernedExtract(scope, { model, text, schemaHint, ...(images?.length ? { images } : {}) }, streaming?.abortSignal)
        : admitGovernedExtract(scope)).catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") throw error;
        if (error instanceof AICreditAdmissionRefusal) {
          throw new GovernedAiCallRefusal(error.reason === "ai_workspace_budget_exceeded" ? "workspace_ai_credit_budget_exceeded" : error.reason === "ai_credit_invoice_overdue" ? "workspace_ai_invoice_overdue" : "workspace_ai_credit_pool_exhausted");
        }
        throw new AgentStreamInterrupted();
      });
      // Admission can await a durable credit claim. Reread narrower caller
      // authority after that wait and immediately before SDK consumption.
      // Refusal retains the claimed hold; it is never treated as a free retry.
      await streaming?.beforeAdmission?.();
      streaming?.abortSignal.throwIfAborted();
      const options = {
        organizationId,
        allowedProviders: current.policy.allowedProviders,
        modelSelections: current.policy.modelSelections,
        fallbackOrder: current.policy.fallbackOrder,
        model: current.effectiveModel,
        correlationId,
        temperature: 0.1,
        maxTokens: model === SMALL_SONNET_55_MODEL ? SMALL_SONNET_55_OUTPUT_TOKENS : AI_REQUEST_MAX_OUTPUT_TOKENS,
        only: current.only,
        ...(byok ? { byok } : {}),
        ...(images?.length ? { images } : {}),
      };
      note.model = current.effectiveModel ?? null; note.sent = true;
      const result = streaming
        ? await current.manager.extractStructuredDataStreamingWithAdmission<T>(text, schemaHint, { ...options, abortSignal: streaming.abortSignal }, admission, streaming.onDraft)
        : await current.manager.extractStructuredDataWithAdmission<T>(text, schemaHint, options, admission);
      return { data: result.data, usage: result.usage };
      });
    },
    search: async (rawQuery: string, correlationId: string) => {
      // Only public search terms leave V19; anything that looks like a secret is masked first.
      const query = minimizeForModel(rawQuery).text;
      const { current, byok, admission } = await admitHostedCall(correlationId);
      return current.manager.searchWebWithAdmission(query, {
        organizationId,
        allowedProviders: current.policy.allowedProviders,
        modelSelections: current.policy.modelSelections,
        fallbackOrder: current.policy.fallbackOrder,
        model: current.effectiveModel,
        correlationId,
        only: current.only,
        ...(byok ? { byok } : {}),
        ...(streaming ? { abortSignal: streaming.abortSignal } : {}),
      }, admission);
    },
    transcribe: async (audio: Uint8Array, mediaType: string, model: string, correlationId: string, prompt?: string) => {
      const { current, byok, admission } = await admitHostedCall(correlationId);
      return current.manager.transcribeWithAdmission(audio, mediaType, model, {
        organizationId,
        allowedProviders: current.policy.allowedProviders,
        modelSelections: current.policy.modelSelections,
        fallbackOrder: current.policy.fallbackOrder,
        correlationId,
        ...(byok ? { byok } : {}),
        ...(prompt ? { transcriptionPrompt: prompt } : {}),
      }, admission);
    },
  };

  /** One decision step on the workspace's own Anthropic key, or undefined when its ledger can't use the direct lane. */
  async function extractDirect<T>(apiKey: string, gatewayModel: string, directModel: NonNullable<ReturnType<typeof directAnthropicModel>>, text: string, schemaHint: string, correlationId: string, images: readonly AgentImage[] | undefined, note: AgentCallNote): Promise<{ data: T; usage?: AITextResponse["usage"] } | undefined> {
    const system = `Return valid JSON only: one JSON object and nothing before or after it (no sentence, no code fence). The required shape is: ${schemaHint}`;
    const hold = anthropicByokHoldCents(directModel, Buffer.byteLength(text) + Buffer.byteLength(system), images?.length ?? 0);
    const admission = await admitByokDirectExtract({ organizationId, userId, correlationId }, hold, streaming?.abortSignal).catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") throw error;
      if (error instanceof AICreditAdmissionRefusal) {
        throw new GovernedAiCallRefusal(error.reason === "ai_workspace_budget_exceeded" ? "workspace_ai_credit_budget_exceeded" : error.reason === "ai_credit_invoice_overdue" ? "workspace_ai_invoice_overdue" : "workspace_ai_credit_pool_exhausted");
      }
      throw new AgentStreamInterrupted();
    });
    if (!admission) return undefined;
    await streaming?.beforeAdmission?.();
    streaming?.abortSignal.throwIfAborted();
    const authority = consumeByokDirectAdmission(admission, { organizationId, correlationId });
    let draft = "";
    streaming?.onDraft("");
    note.sent = true;
    const result = await sendAnthropicByokMessage({
      apiKey, gatewayModel, prompt: text, system, images, abortSignal: streaming?.abortSignal,
      ...(streaming ? { onText: (raw: string) => {
        const next = streamedDecisionMessage(raw);
        if (next !== draft && next.startsWith(draft)) { draft = next; streaming.onDraft(draft); }
      } } : {}),
    }).catch(async (error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") throw error;
      // A rejected or rate-limited customer key is the customer's to fix; it is never retried on V19's keys.
      // The rejection is noted so the key's card can show it first (best-effort, never the key).
      if (error instanceof AnthropicByokCallFailed && (error.kind === "auth" || error.kind === "rate_limited")) {
        await recordByokKeyRejected({ organizationId, userId, correlationId, kind: error.kind });
        throw new GovernedAiCallRefusal("workspace_ai_byok_key_failed");
      }
      throw new AgentStreamInterrupted();
    });
    const usage = { promptTokens: result.usage.inputTokens + result.usage.cacheReadTokens + result.usage.cacheWriteTokens, completionTokens: result.usage.outputTokens, totalTokens: result.usage.inputTokens + result.usage.cacheReadTokens + result.usage.cacheWriteTokens + result.usage.outputTokens };
    await authority.record({
      messageId: result.messageId, gatewayModel, inputTokens: usage.promptTokens, outputTokens: result.usage.outputTokens,
      cacheReadTokens: result.usage.cacheReadTokens, listCostCents: anthropicListCostCents(directModel, result.usage), listCostMicroUsd: anthropicListCostMicroUsd(directModel, result.usage),
    }).catch(() => { throw new AgentStreamInterrupted(); });
    let parsed;
    try {
      // No JSON output mode on this lane: accept the first whole object if Claude adds a sentence or fence around it.
      const replyJson = firstJsonObjectText(result.text) ?? result.text;
      parsed = parseGatewayStructuredResponse<T>({ text: replyJson, provider: "vercel_gateway", model: gatewayModel, latencyMs: result.latencyMs, finishReason: result.finishReason, usage });
    } catch { throw new AccountedDecisionMalformed(usage); }
    return { data: parsed.data, usage };
  }

  /** Live policy, stored provider key and a fixed credit hold for one hosted call outside the decision loop. */
  async function admitHostedCall(correlationId: string) {
      streaming?.abortSignal.throwIfAborted();
      const current = await currentDispatch(organizationId, preferredProvider, preferredModel);
      if (!current.ok) throw new GovernedAiCallRefusal(current.error);
      const byok = await readWorkspaceByokCredentials(organizationId).catch(() => {
        throw new GovernedAiCallRefusal("workspace_ai_policy_unavailable");
      });
      await streaming?.beforeAdmission?.();
      streaming?.abortSignal.throwIfAborted();
      const admission = await admitGovernedExtract({ organizationId, userId, correlationId }).catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") throw error;
        if (error instanceof AICreditAdmissionRefusal) {
          throw new GovernedAiCallRefusal(error.reason === "ai_workspace_budget_exceeded" ? "workspace_ai_credit_budget_exceeded" : error.reason === "ai_credit_invoice_overdue" ? "workspace_ai_invoice_overdue" : "workspace_ai_credit_pool_exhausted");
        }
        throw new AgentStreamInterrupted();
      });
      await streaming?.beforeAdmission?.();
      streaming?.abortSignal.throwIfAborted();
      return { current, byok, admission };
  }
}

/**
 * Starter lane: when a workspace has no credit, it may still use its free starter actions
 * (500 once plus 50 a month) on the fixed open-weights starter model. The workspace's AI
 * switch and provider policy still apply; each model call claims one action first.
 */
async function resolveStarterLane(organizationId: string, userId: string): Promise<GovernedAiCallResult> {
  const exhausted = { ok: false as const, error: "workspace_ai_credit_pool_exhausted" as const };
  if (!starterLaneConfigured()) return exhausted;
  const balance = await readStarterBalance(organizationId).catch(() => null);
  if (!balance || balance.total <= 0) return exhausted;
  const initial = await currentDispatch(organizationId, undefined, undefined);
  if (!initial.ok) return initial;
  return {
    ok: true,
    extract: async <T>(rawText: string, schemaHint: string, correlationId: string, images?: readonly AgentImage[]) => {
      // The fixed open-weights starter model takes text only; never drop images silently.
      if (images?.length) throw new GovernedAiCallRefusal("workspace_ai_images_unsupported");
      const note: AgentCallNote = { lane: "agent_chat_starter", model: null, sent: false };
      return loggedAgentCall(organizationId, note, async () => {
      const text = minimizeForModel(rawText).text;
      const current = await currentDispatch(organizationId, undefined, undefined);
      if (!current.ok) throw new GovernedAiCallRefusal(current.error);
      boundedStructuredAIInput(text, schemaHint);
      const claimed = await claimStarterAction({ organizationId, userId, correlationId }).catch(() => {
        throw new GovernedAiCallRefusal("workspace_ai_credit_meter_unavailable");
      });
      if (!claimed) throw new GovernedAiCallRefusal("workspace_ai_credit_pool_exhausted");
      note.sent = true;
      const result = await current.manager.extractStructuredDataStarter<T>(text, schemaHint, { organizationId, correlationId });
      return { data: result.data, usage: result.usage };
      });
    },
  };
}
