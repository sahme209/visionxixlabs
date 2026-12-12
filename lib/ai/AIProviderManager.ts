import {assertOnlineAIDispatch} from "@/lib/ai/installationDispatchMode";
import { boundedAIInput } from "./inputByteBound";
import { denyIsolatedExternalIO } from "@/lib/billing/isolatedApplication/runtime";
/**
 * AIProviderManager — singleton that:
 *   - wires every provider from env (no secrets in logs)
 *   - exposes the priority-ordered list (configured providers first,
 *     then mock)
 *   - delegates each AIProvider method through runWithFallback so a
 *     failure cleanly slides to the next provider
 *
 * Server-only. Lazy-initialized.
 */

import "server-only";
import {
  AIProviderError,
  type AIClassifyResponse, type AIHealthCheck, type AIProvider, type AIProviderName,
  type AIRequestOptions, type AIStreamChunk, type AIStructuredResponse, type AITextResponse,
} from "./AIProvider";
import { PROVIDER_PRIORITY } from "./AIModelRegistry";
import { runWithFallback } from "./AIFallbackHandler";
import { recordUsage } from "./AIUsageLogger";
import { safeForModel } from "./modelInput";
import { recordAIUsageEvent } from "@/lib/billing/recordAIUsageEvent";
import { publicBillingPolicyEnabled } from "@/lib/billing/publicBillingConfig";
import { consumeGovernedExtractAdmission, consumeGovernedTextAdmission, discardGovernedAIAdmission, type GovernedAIAdmission, type GovernedExtractAdmission } from "@/lib/billing/governedExtractAdmission";
import { parseGatewayStructuredResponse, VercelGatewayProvider } from "./providers/VercelGatewayProvider";
import { effectiveGatewayModel, gatewayModelOutputBoundVerified } from "./effectiveGatewayModel";
import { AccountedDecisionMalformed } from "./accountedDecisionMalformed";
import { AgentStreamInterrupted, streamedDecisionMessage } from "./streamedDecisionMessage";
import { STARTER, starterLaneConfigured } from "@/lib/billing/starterActions";

let SINGLETON: AIProviderManager | null = null;

function requireAdmittedWorkspaceCall(options?: AIRequestOptions) {
  if (options?.organizationId && publicBillingPolicyEnabled()) {
    throw new AIProviderError({
      provider: "vercel_gateway", kind: "not_configured",
      message: "Workspace AI requires prepaid admission.", retryable: false,
    });
  }
}

export interface AIEnvSnapshot {
  AI_GATEWAY_AUTH: boolean;
  AI_GATEWAY_MODEL: boolean;
  OPENAI_API_KEY: boolean;
  ANTHROPIC_API_KEY: boolean;
  XAI_API_KEY: boolean;
  GITHUB_TOKEN: boolean;
  GROQ_API_KEY: boolean;
  HUGGINGFACE_API_KEY: boolean;
  OPENROUTER_API_KEY: boolean;
  GEMINI_API_KEY: boolean;
  CLOUDFLARE_ACCOUNT_ID: boolean;
  CLOUDFLARE_API_TOKEN: boolean;
  OLLAMA_BASE_URL: string;
  LM_STUDIO_BASE_URL: string;
}

export interface ProviderStatusRow {
  provider: AIProviderName;
  configured: boolean;
  defaultModel: string;
  /** Index in the priority list (lower = higher priority). */
  priority: number;
}

function parseAccountedDecision<T>(response: AITextResponse): AIStructuredResponse<T> {
  try { return parseGatewayStructuredResponse<T>(response); }
  catch { throw new AccountedDecisionMalformed(response.usage); }
}

export class AIProviderManager {
  private readonly providers: Map<AIProviderName, AIProvider>;

  constructor() {
    const env = process.env;
    this.providers = new Map<AIProviderName, AIProvider>([
      ["vercel_gateway", new VercelGatewayProvider(env.AI_GATEWAY_MODEL)],
    ]);
  }

  /** Production inference is Gateway-only. Missing configuration fails closed. */
  private chain(opts?: { only?: AIProviderName; allowedProviders?: readonly AIProviderName[]; fallbackOrder?: readonly AIProviderName[] }): AIProvider[] {
    denyIsolatedExternalIO();assertOnlineAIDispatch();
    const gateway = this.providers.get("vercel_gateway");
    if (!gateway?.isConfigured()) return [];
    if (opts?.only && opts.only !== "vercel_gateway") return [];
    if (opts?.allowedProviders && !opts.allowedProviders.includes("vercel_gateway")) return [];
    return [gateway];
  }

  private optionsForProvider(provider: AIProvider, options?: AIRequestOptions & { only?: AIProviderName }): AIRequestOptions | undefined {
    const model = effectiveGatewayModel({
      model: options?.model,
      modelSelection: options?.modelSelections?.[provider.name],
      defaultModel: provider.defaultModel,
    });
    if (!gatewayModelOutputBoundVerified(model)) {
      throw new AIProviderError({ provider: "vercel_gateway", kind: "bad_response", message: "Gateway aggregate output bound is unverified", retryable: false });
    }
    // Pin the checked effective model, including managed defaults, so the
    // provider cannot resolve a different default after this boundary.
    return { ...options, model };
  }

  status(): ProviderStatusRow[] {
    return PROVIDER_PRIORITY.map((name, i) => {
      const p = this.providers.get(name)!;
      return { provider: name, configured: p.isConfigured(), defaultModel: p.defaultModel, priority: i };
    });
  }

  /** True only for the configured service Gateway. */
  isServiceProviderAvailable(name: AIProviderName): boolean {
    return name === "vercel_gateway" && this.providers.get(name)?.isConfigured() === true;
  }

  envSnapshot(): AIEnvSnapshot {
    const e = process.env;
    return {
      AI_GATEWAY_AUTH: Boolean(e.AI_GATEWAY_API_KEY || e.VERCEL_OIDC_TOKEN),
      AI_GATEWAY_MODEL: Boolean(e.AI_GATEWAY_MODEL),
      OPENAI_API_KEY: Boolean(e.OPENAI_API_KEY),
      ANTHROPIC_API_KEY: Boolean(e.ANTHROPIC_API_KEY),
      XAI_API_KEY: Boolean(e.XAI_API_KEY),
      GITHUB_TOKEN: Boolean(e.GITHUB_TOKEN),
      GROQ_API_KEY: Boolean(e.GROQ_API_KEY),
      HUGGINGFACE_API_KEY: Boolean(e.HUGGINGFACE_API_KEY),
      OPENROUTER_API_KEY: Boolean(e.OPENROUTER_API_KEY),
      GEMINI_API_KEY: Boolean(e.GEMINI_API_KEY),
      CLOUDFLARE_ACCOUNT_ID: Boolean(e.CLOUDFLARE_ACCOUNT_ID),
      CLOUDFLARE_API_TOKEN: Boolean(e.CLOUDFLARE_API_TOKEN),
      OLLAMA_BASE_URL: e.OLLAMA_BASE_URL ? "set" : "default(11434)",
      LM_STUDIO_BASE_URL: e.LM_STUDIO_BASE_URL ? "set" : "default(1234)",
    };
  }

  async generateText(prompt: string, options?: AIRequestOptions & { only?: AIProviderName }): Promise<AITextResponse> {
    requireAdmittedWorkspaceCall(options);
    // Governance boundary: this is the one place every production call
    // path funnels through before a prompt leaves the service for an
    // external provider (Anthropic, OpenAI, etc.). Scrub known secret/
    // credential patterns here — not just at the logging layer — so an
    // accidentally-pasted key or connection string in a user prompt, or
    // in auto-generated release/incident context, never reaches a
    // third-party API unredacted.
    const safePrompt = safeForModel(prompt);
    const out = await runWithFallback<AITextResponse>(
      this.chain({ only: options?.only, allowedProviders: options?.allowedProviders, fallbackOrder: options?.fallbackOrder }),
      (p) => p.generateText(safePrompt, this.optionsForProvider(p, options)),
      { task: "generate_text", correlationId: options?.correlationId, organizationId: options?.organizationId },
    );
    return out.result;
  }

  async generateLeadTextOnce(prompt: string, options: AIRequestOptions): Promise<AITextResponse> {
    requireAdmittedWorkspaceCall(options);
    const gateway = this.admittedGateway(options);
    const out = await runWithFallback<AITextResponse>(
      [gateway],
      () => gateway.generateTextOnce(safeForModel(prompt), this.optionsForProvider(gateway, options)),
      { task: "generate_text", correlationId: options.correlationId, organizationId: options.organizationId },
    );
    return out.result;
  }

  async summarize(text: string, options?: AIRequestOptions & { only?: AIProviderName }): Promise<AITextResponse> {
    requireAdmittedWorkspaceCall(options);
    const safeText = safeForModel(text);
    const out = await runWithFallback<AITextResponse>(
      this.chain({ only: options?.only, allowedProviders: options?.allowedProviders, fallbackOrder: options?.fallbackOrder }),
      (p) => p.summarize(safeText, this.optionsForProvider(p, options)),
      { task: "summarize", correlationId: options?.correlationId, organizationId: options?.organizationId },
    );
    return out.result;
  }

  async classify(text: string, labels: readonly string[], options?: AIRequestOptions & { only?: AIProviderName }): Promise<AIClassifyResponse> {
    requireAdmittedWorkspaceCall(options);
    const safeText = safeForModel(text);
    const out = await runWithFallback<AIClassifyResponse>(
      this.chain({ only: options?.only, allowedProviders: options?.allowedProviders, fallbackOrder: options?.fallbackOrder }),
      (p) => p.classify(safeText, labels, this.optionsForProvider(p, options)),
      { task: "classify", correlationId: options?.correlationId, organizationId: options?.organizationId },
    );
    return out.result;
  }

  async extractStructuredData<T = unknown>(
    text: string,
    schemaHint: string,
    options?: AIRequestOptions & { only?: AIProviderName },
  ): Promise<AIStructuredResponse<T>> {
    requireAdmittedWorkspaceCall(options);
    const safeText = safeForModel(text);
    const out = await runWithFallback<AIStructuredResponse<T>>(
      this.chain({ only: options?.only, allowedProviders: options?.allowedProviders, fallbackOrder: options?.fallbackOrder }),
      (p) => p.extractStructuredData<T>(safeText, schemaHint, this.optionsForProvider(p, options)),
      { task: "extract_structured_data", correlationId: options?.correlationId, organizationId: options?.organizationId },
    );
    if (options?.organizationId && out.result.provider === "vercel_gateway") {
      const usage = out.result.usage;
      const recorded = await recordAIUsageEvent({
        organizationId: options.organizationId,
        provider: out.result.provider,
        model: out.result.model,
        inputTokens: usage?.promptTokens ?? 0,
        outputTokens: usage?.completionTokens ?? 0,
        externalUsageId: out.result.gatewayGenerationId,
        correlationId: options.correlationId,
        metadata: { task: "extract_structured_data" },
      });
      if (!recorded.recorded) {
        throw new AIProviderError({
          provider: "vercel_gateway",
          kind: "bad_response",
          message: "AI Gateway usage could not be reserved for settlement",
          retryable: true,
        });
      }
    }
    return out.result;
  }

  /** Shared single-attempt provider selection; unknown cost never permits a
   * second provider/fallback under an already consumed admission. */
  private admittedGateway(options: AIRequestOptions & { only?: AIProviderName }): VercelGatewayProvider {
    const chain = this.chain({ only: options.only, allowedProviders: options.allowedProviders, fallbackOrder: options.fallbackOrder });
    const gateway = chain[0];
    if (chain.length !== 1 || !(gateway instanceof VercelGatewayProvider) || gateway.name !== "vercel_gateway") {
      throw new AIProviderError({ provider: "vercel_gateway", kind: "not_configured", message: "governed generation requires one admitted Gateway attempt" });
    }
    return gateway;
  }

  async generateTextWithAdmission(
    prompt: string,
    options: AIRequestOptions & { only?: AIProviderName },
    admission: GovernedAIAdmission,
  ): Promise<AITextResponse> {
    let gateway: VercelGatewayProvider;
    let payload: ReturnType<typeof boundedAIInput>;
    let preparedOptions: AIRequestOptions;
    try {
      gateway = this.admittedGateway(options);
      const gatewayOptions = this.optionsForProvider(gateway, options);
      payload = boundedAIInput(prompt, gatewayOptions?.system);
      // Use the same canonical full payload at admission and final provider entry.
      // Strip an explicitly undefined caller system so absent and empty stay distinct.
      const { system: _unpreparedSystem, ...pinnedOptions } = gatewayOptions ?? options;
      preparedOptions = { ...pinnedOptions, ...(payload.system === undefined ? {} : { system: payload.system }) };
    } catch (error) {
      // Preparation refusal never releases funding or leaves reusable admission.
      discardGovernedAIAdmission(admission);
      throw error;
    }
    const authority = consumeGovernedTextAdmission(admission, preparedOptions, payload);
    const out = await runWithFallback<AITextResponse>(
      [gateway],
      async () => {
        await authority.assertCurrentPolicy();
        return gateway.generateTextOnce(payload.prompt, { ...preparedOptions, ...(authority.codingDispatch ? { codingDispatch: authority.codingDispatch } : {}) });
      },
      { task: "generate_text", correlationId: options.correlationId, organizationId: options.organizationId },
    );
    await authority.record(out.result);
    return out.result;
  }

  /** Internal display-text stream using the same one-use text admission.
   * Completion is exposed only after the existing durable usage writer links
   * the hold. Partial output, disconnects and write failures retain uncertainty;
   * there is no eager writer, provider fallback or second SDK attempt.
   * Transport disconnect must abort options.abortSignal immediately: generator
   * return() alone queues behind any pending next() and cannot interrupt it. */
  async *streamTextWithAdmission(
    prompt: string,
    options: AIRequestOptions & { only?: AIProviderName; abortSignal?: AbortSignal },
    admission: GovernedAIAdmission,
  ): AsyncGenerator<AIStreamChunk, void, unknown> {
    const gateway = this.admittedGateway(options);
    const gatewayOptions = this.optionsForProvider(gateway, options);
    const authority = consumeGovernedTextAdmission(admission, gatewayOptions ?? options);
    await authority.assertCurrentPolicy();
    for await (const chunk of gateway.streamTextOnce(safeForModel(prompt), {
      ...gatewayOptions, abortSignal: options.abortSignal,
    })) {
      if (!chunk.done) {
        yield chunk;
      } else {
        await authority.record(chunk.response);
        yield { text: "", done: true, finishReason: chunk.response.finishReason };
      }
    }
  }

  /**
   * Starter lane: one free action on the fixed open-weights starter model, run through the
   * Gateway on V19's own DeepInfra key and restricted to DeepInfra. The caller must have
   * claimed a starter action first. Model, provider and key are server-fixed, never taken
   * from the caller, and nothing is billed to the workspace.
   */
  async extractStructuredDataStarter<T = unknown>(
    text: string,
    schemaHint: string,
    options: { organizationId: string; correlationId: string },
  ): Promise<AIStructuredResponse<T>> {
    if (!starterLaneConfigured()) throw new AIProviderError({ provider: "vercel_gateway", kind: "not_configured", message: "starter lane is not configured", retryable: false });
    const gateway = this.admittedGateway({ only: "vercel_gateway" });
    const response = await gateway.generateStructuredTextOnce(safeForModel(text), schemaHint, {
      organizationId: options.organizationId, correlationId: options.correlationId,
      model: STARTER.model, maxTokens: STARTER.maxOutputTokens, temperature: 0.1,
      byok: { [STARTER.provider]: [{ apiKey: process.env.DEEPINFRA_API_KEY!.trim() }] },
      gatewayOnly: [STARTER.provider],
    });
    return parseAccountedDecision<T>(response);
  }

  /** Server-internal governed path. The opaque, one-use authority is minted
   * after a committed ledger claim, never sent to the provider or a client.
   * Exactly one provider attempt can consume this hold; uncertainty is not a
   * fallback/retry grant. Ordinary extraction above keeps its eager writer. */
  /** One governed web search on an admitted, credit-held Gateway call. Usage (and the search
   * fee inside the generation's cost) is recorded exactly like a decision call. */
  async searchWebWithAdmission(
    query: string,
    options: AIRequestOptions & { only?: AIProviderName; abortSignal?: AbortSignal },
    admission: GovernedExtractAdmission,
  ): Promise<unknown> {
    const gateway = this.admittedGateway(options);
    const gatewayOptions = this.optionsForProvider(gateway, options);
    const selected = gatewayOptions?.model;
    const model = selected && selected !== "service-default" ? selected : gateway.defaultModel;
    const authority = consumeGovernedExtractAdmission(admission, { ...options, model }, { text: query, schemaHint: "web_search" });
    const { output, response } = await gateway.searchWebOnce(query, { ...gatewayOptions, model, abortSignal: options.abortSignal });
    await authority.record(response);
    return output;
  }

  async transcribeWithAdmission(
    audio: Uint8Array,
    mediaType: string,
    model: string,
    options: AIRequestOptions & { only?: AIProviderName; abortSignal?: AbortSignal; transcriptionPrompt?: string },
    admission: GovernedExtractAdmission,
  ): Promise<string> {
    const gateway = this.admittedGateway(options);
    const gatewayOptions = this.optionsForProvider(gateway, options);
    const authority = consumeGovernedExtractAdmission(admission, { ...options, model }, { text: `audio:${mediaType}:${audio.byteLength}`, schemaHint: "transcription" });
    const { text, response } = await gateway.transcribeOnce(audio, model, { ...gatewayOptions, abortSignal: options.abortSignal, ...(options.transcriptionPrompt ? { prompt: options.transcriptionPrompt } : {}) });
    await authority.record(response);
    return text;
  }

  async extractStructuredDataWithAdmission<T = unknown>(
    text: string,
    schemaHint: string,
    options: AIRequestOptions & { only?: AIProviderName },
    admission: GovernedExtractAdmission,
  ): Promise<AIStructuredResponse<T>> {
    let response: AITextResponse;
    try {
      const gateway = this.admittedGateway(options);
      const gatewayOptions = this.optionsForProvider(gateway, options);
      const authority = consumeGovernedExtractAdmission(admission, { ...options, model: gatewayOptions?.model ?? gateway.defaultModel }, { text, schemaHint, ...(options.images?.length ? { images: options.images } : {}) });
      const out = await runWithFallback<AITextResponse>(
        [gateway],
        () => gateway.generateStructuredTextOnce(safeForModel(text), schemaHint, { ...gatewayOptions, ...(authority.smallAgentDispatch ? { smallAgentDispatch: authority.smallAgentDispatch } : {}), ...(authority.smallAgent55Dispatch ? {smallAgent55Dispatch:authority.smallAgent55Dispatch}: {}) }),
        { task: "extract_structured_data", correlationId: options.correlationId, organizationId: options.organizationId },
      );
      await authority.record(out.result);
      response = out.result;
    } catch {
      // Legacy JSON clients have the same one-attempt budget boundary as
      // streams. An unknown dispatch/accounting outcome is never a repair grant.
      throw new AgentStreamInterrupted();
    }
    // A fully accounted malformed envelope may receive a separately admitted
    // repair; keep parsing outside the uncertainty boundary above.
    return parseAccountedDecision<T>(response);
  }

  /** Streaming Agent decisions stay display-only until the complete envelope
   * is accounted, parsed and checked by the existing decision loop. */
  async extractStructuredDataStreamingWithAdmission<T = unknown>(
    text: string, schemaHint: string,
    options: AIRequestOptions & { only?: AIProviderName; abortSignal?: AbortSignal },
    admission: GovernedExtractAdmission,
    onDraft: (message: string) => void,
  ): Promise<AIStructuredResponse<T>> {
    let raw = "", draft = "", response: AITextResponse | undefined;
    try {
      const gateway = this.admittedGateway(options);
      onDraft("");
      const gatewayOptions = this.optionsForProvider(gateway, options);
      const selectedModel = gatewayOptions?.model;
      const model = selectedModel && selectedModel !== "service-default" ? selectedModel : gateway.defaultModel;
      const authority = consumeGovernedExtractAdmission(admission, { ...options, model }, { text, schemaHint, ...(options.images?.length ? { images: options.images } : {}) });
      // Formatting compatibility only: never grants dispatch authority or relaxes parsing.
      // Exact, bounded server-side opt-in preserves unverified model routes by default.
      const jsonModels = process.env.AXIOM_GATEWAY_STRUCTURED_JSON_MODELS ?? "";
      const jsonMode = jsonModels.length <= 4096 && jsonModels.split(",").some(id => id.trim() === model);
      for await (const chunk of gateway.streamTextOnce(safeForModel(text), {
        ...gatewayOptions, abortSignal: options.abortSignal,
        ...(authority.smallAgentDispatch ? { smallAgentDispatch: authority.smallAgentDispatch } : {}), ...(authority.smallAgent55Dispatch ? {smallAgent55Dispatch:authority.smallAgent55Dispatch}: {}),
        system: `Return valid JSON only. The required shape is: ${schemaHint}`,
      }, jsonMode && !authority.smallAgentDispatch && !authority.smallAgent55Dispatch ? "json" : undefined)) {
        if (chunk.done) {
          await authority.record(chunk.response);
          response = { ...chunk.response, text: raw };
        } else {
          raw += chunk.text;
          if (raw.length > 131_072) throw new AgentStreamInterrupted();
          const next = streamedDecisionMessage(raw);
          if (next !== draft && next.startsWith(draft)) { draft = next; onDraft(draft); }
        }
      }
      options.abortSignal?.throwIfAborted();
      if (!response) throw new AgentStreamInterrupted();
    } catch { throw new AgentStreamInterrupted(); }
    // Only a fully accounted malformed JSON envelope can receive the existing
    // separately admitted repair. Stream/write uncertainty above never can.
    return parseAccountedDecision<T>(response);
  }

  async *streamText(prompt: string, options?: AIRequestOptions & { only?: AIProviderName }): AsyncIterable<AIStreamChunk> {
    if (options?.organizationId && publicBillingPolicyEnabled()) {
      yield { text: "", done: true, finishReason: "error" };
      return;
    }
    // Streaming uses the first configured provider; we don't try to
    // re-stream from a fallback mid-stream. If it fails before yielding,
    // we surface a single error chunk and end.
    const chain = this.chain({ only: options?.only, allowedProviders: options?.allowedProviders, fallbackOrder: options?.fallbackOrder });
    const head = chain[0];
    // A workspace-governed request has no mock fallback. If the policy
    // resolves to no live provider, end the stream honestly instead of
    // dereferencing an empty chain or fabricating a response.
    if (!head) {
      yield { text: "", done: true, finishReason: "error" };
      return;
    }
    const t0 = Date.now();
    try {
      for await (const chunk of head.streamText(safeForModel(prompt), this.optionsForProvider(head, options))) {
        yield chunk;
      }
      recordUsage({
        provider: head.name, model: options?.model ?? head.defaultModel,
        task: "stream_text", latencyMs: Date.now() - t0, status: "ok", correlationId: options?.correlationId, organizationId: options?.organizationId,
      });
    } catch (err) {
      const e = err instanceof AIProviderError ? err : new AIProviderError({ provider: head.name, kind: "unknown", message: "stream failed" });
      recordUsage({
        provider: head.name, model: head.defaultModel, task: "stream_text",
        latencyMs: e.latencyMs || Date.now() - t0, status: "error", errorKind: e.kind, correlationId: options?.correlationId, organizationId: options?.organizationId,
      });
      yield { text: "", done: true, finishReason: "error" };
    }
  }

  async healthCheckAll(allowedProviders?: readonly AIProviderName[]): Promise<AIHealthCheck[]> {
    denyIsolatedExternalIO();assertOnlineAIDispatch();
    const rows: AIHealthCheck[] = [];
    const allowed = allowedProviders ? new Set(allowedProviders) : null;
    for (const name of PROVIDER_PRIORITY) {
      if (allowed && !allowed.has(name)) continue;
      const p = this.providers.get(name)!;
      try {
        rows.push(await p.healthCheck(this.optionsForProvider(p, { timeoutMs: 8_000 })));
      } catch (err) {
        const e = err as AIProviderError;
        rows.push({ ok: false, provider: p.name, model: p.defaultModel, latencyMs: e?.latencyMs ?? 0, reason: e?.kind ?? "unknown" });
      }
    }
    return rows;
  }
}

export function getAIProviderManager(): AIProviderManager {
  if (SINGLETON === null) SINGLETON = new AIProviderManager();
  return SINGLETON;
}

/** Tests-only: discard the cached singleton (e.g. after env mutation). */
export function _resetAIProviderManagerForTests(): void {
  SINGLETON = null;
}
