import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ starterBalance: vi.fn(), starterClaim: vi.fn(), starterExtract: vi.fn(), byok: vi.fn(async (_organizationId: string) => null as unknown), credit: vi.fn(), load: vi.fn(), policy: vi.fn(), admission: vi.fn(), extract: vi.fn(), stream: vi.fn(), catalog: vi.fn(), search: vi.fn(), transcribe: vi.fn(), logged: vi.fn() }));
vi.mock("@/lib/ai/workspaceByok", () => ({ readWorkspaceByokCredentials: (organizationId: string) => m.byok(organizationId) }));
vi.mock("@/lib/ai/AIProviderManager", () => ({ getAIProviderManager: () => ({ status: () => [{ configured: true, provider: "vercel_gateway" }], isServiceProviderAvailable: (provider: string) => provider === "vercel_gateway", extractStructuredDataWithAdmission: m.extract, extractStructuredDataStreamingWithAdmission: m.stream, extractStructuredDataStarter: m.starterExtract, searchWebWithAdmission: m.search, transcribeWithAdmission: m.transcribe }) }));
vi.mock("@/lib/billing/starterActionStore", () => ({ readStarterBalance: m.starterBalance, claimStarterAction: m.starterClaim }));
vi.mock("@/lib/ai/workspaceProviderPolicy", () => ({ loadWorkspaceAIProviderPolicyWithState: m.load, resolveWorkspaceAIProviderPolicy: m.policy }));
vi.mock("../agentCallLog", () => ({ loggedAgentCall: async (organizationId: string, note: Record<string, unknown>, run: () => Promise<unknown>) => { try { return await run(); } finally { m.logged(organizationId, { ...note }); } } }));
vi.mock("@/lib/billing/checkWorkspaceAICredits", () => ({ checkWorkspaceAICredits: m.credit }));
vi.mock("@/lib/billing/governedExtractAdmission", () => ({ admitGovernedExtract: m.admission }));
vi.mock("@/lib/ai/gatewayModelCatalog", async original => ({ ...await original<typeof import("@/lib/ai/gatewayModelCatalog")>(), loadGatewayModelCatalog: m.catalog }));
vi.mock("../agentIdentityPolicy", () => ({ readWorkspaceAgentIdentity: async () => ({ enabled: true, allowedTools: ["list_environments"] }) }));
import { resolveGovernedAiCall } from "../governedAiCall";

describe("governed extraction per-call admission", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    m.credit.mockResolvedValue({ kind: "allow" }); m.load.mockResolvedValue({ storageState: "ready", policy: {} });
    m.policy.mockReturnValue({ enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: "vendor/model" }, fallbackOrder: ["vercel_gateway"] });
    m.admission.mockImplementation(async scope => ({ scope }));
    m.catalog.mockResolvedValue([{ id: "vendor/model" }]);
    m.extract.mockResolvedValue({ data: { action: "respond" }, usage: { promptTokens: 1, completionTokens: 1 } });
    m.byok.mockResolvedValue(null);
  });
  describe("starter lane when the workspace has no credit", () => {
    beforeEach(() => { process.env.DEEPINFRA_API_KEY = "di_" + "x".repeat(30); process.env.AXIOM_STARTER_ACTIONS_FUNDED = "true"; process.env.AXIOM_STARTER_GLOBAL_MONTHLY_CAP = "1000"; m.credit.mockResolvedValue({ kind: "block" }); m.starterBalance.mockResolvedValue({ total: 10 }); m.starterClaim.mockResolvedValue(true); m.starterExtract.mockResolvedValue({ data: { action: "respond" }, usage: {} }); });
    afterEach(() => { delete process.env.DEEPINFRA_API_KEY; delete process.env.AXIOM_STARTER_ACTIONS_FUNDED; delete process.env.AXIOM_STARTER_GLOBAL_MONTHLY_CAP; });
    it("claims one starter action per call and never creates a credit hold", async () => {
      const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
      if (!governed.ok) throw new Error("starter lane unavailable");
      await governed.extract("prompt", "schema", "request:s1");
      expect(m.starterClaim).toHaveBeenCalledWith({ organizationId: "org", userId: "trusted-actor", correlationId: "request:s1" });
      expect(m.starterExtract).toHaveBeenCalledWith("prompt", "schema", { organizationId: "org", correlationId: "request:s1" });
      expect(m.admission).not.toHaveBeenCalled();
      expect(m.extract).not.toHaveBeenCalled();
    });
    it("refuses when no starter actions are left", async () => {
      m.starterBalance.mockResolvedValue({ total: 0 });
      await expect(resolveGovernedAiCall("org", undefined, "trusted-actor")).resolves.toEqual({ ok: false, error: "workspace_ai_credit_pool_exhausted" });
      m.starterBalance.mockResolvedValue({ total: 1 });
      m.starterClaim.mockResolvedValue(false);
      const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
      if (!governed.ok) throw new Error("starter lane unavailable");
      await expect(governed.extract("prompt", "schema", "request:s2")).rejects.toMatchObject({ name: "GovernedAiCallRefusal" });
      expect(m.starterExtract).not.toHaveBeenCalled();
    });
    it("stays off without the DeepInfra key, and respects the workspace AI switch", async () => {
      delete process.env.DEEPINFRA_API_KEY;
      await expect(resolveGovernedAiCall("org", undefined, "trusted-actor")).resolves.toEqual({ ok: false, error: "workspace_ai_credit_pool_exhausted" });
      process.env.DEEPINFRA_API_KEY = "di_" + "x".repeat(30);
      m.policy.mockReturnValue({ enabled: false, allowedProviders: [], modelSelections: {}, fallbackOrder: [] });
      await expect(resolveGovernedAiCall("org", undefined, "trusted-actor")).resolves.toMatchObject({ ok: false });
      expect(m.starterClaim).not.toHaveBeenCalled();
    });
  });
  it("runs each web search on its own fixed credit hold and masks secret-looking text", async () => {
    m.search.mockResolvedValue({ results: [] });
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok || !governed.search) throw new Error("search unavailable");
    await governed.search("deploy error with key AKIAABCDEFGHIJKLMNOP", "request:search:1");
    expect(m.admission).toHaveBeenCalledWith({ organizationId: "org", userId: "trusted-actor", correlationId: "request:search:1" });
    const [query, options, admission] = m.search.mock.calls[0];
    expect(query).not.toContain("AKIAABCDEFGHIJKLMNOP");
    expect(options).toMatchObject({ organizationId: "org", correlationId: "request:search:1", model: "vendor/model" });
    expect(admission).toEqual({ scope: { organizationId: "org", userId: "trusted-actor", correlationId: "request:search:1" } });
  });
  it("refuses a web search without dispatching when the credit hold is refused", async () => {
    const { AICreditAdmissionRefusal } = await import("@/lib/billing/aiCreditAdmissionRefusal");
    m.admission.mockRejectedValue(new AICreditAdmissionRefusal("ai_credit_pool_exhausted"));
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok || !governed.search) throw new Error("search unavailable");
    await expect(governed.search("node lts", "request:search:2")).rejects.toMatchObject({ name: "GovernedAiCallRefusal", code: "workspace_ai_credit_pool_exhausted" });
    expect(m.search).not.toHaveBeenCalled();
  });
  it("turns a dictation clip into text on its own fixed credit hold", async () => {
    m.transcribe.mockResolvedValue("add a login page");
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok || !governed.transcribe) throw new Error("transcription unavailable");
    const audio = new Uint8Array([1, 2, 3]);
    await expect(governed.transcribe(audio, "audio/webm", "openai/gpt-4o-mini-transcribe", "dictation:1")).resolves.toBe("add a login page");
    expect(m.admission).toHaveBeenCalledWith({ organizationId: "org", userId: "trusted-actor", correlationId: "dictation:1" });
    const [sent, mediaType, model, options, admission] = m.transcribe.mock.calls[0];
    expect(sent).toBe(audio);
    expect([mediaType, model]).toEqual(["audio/webm", "openai/gpt-4o-mini-transcribe"]);
    expect(options).toMatchObject({ organizationId: "org", correlationId: "dictation:1" });
    expect(admission).toEqual({ scope: { organizationId: "org", userId: "trusted-actor", correlationId: "dictation:1" } });
  });
  it("passes a live segment's draft context to the transcription only when given", async () => {
    m.transcribe.mockResolvedValue("then ship");
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok || !governed.transcribe) throw new Error("transcription unavailable");
    await governed.transcribe(new Uint8Array([1]), "audio/webm", "openai/gpt-4o-transcribe", "dictation:3", "Plan: add a login page.");
    expect(m.transcribe.mock.calls[0][3]).toMatchObject({ transcriptionPrompt: "Plan: add a login page." });
    await governed.transcribe(new Uint8Array([1]), "audio/webm", "openai/gpt-4o-transcribe", "dictation:4");
    expect(m.transcribe.mock.calls[1][3]).not.toHaveProperty("transcriptionPrompt");
  });
  it("refuses a dictation clip without dispatching when the credit hold is refused", async () => {
    const { AICreditAdmissionRefusal } = await import("@/lib/billing/aiCreditAdmissionRefusal");
    m.admission.mockRejectedValue(new AICreditAdmissionRefusal("ai_credit_pool_exhausted"));
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok || !governed.transcribe) throw new Error("transcription unavailable");
    await expect(governed.transcribe(new Uint8Array([1]), "audio/webm", "openai/gpt-4o-mini-transcribe", "dictation:2")).rejects.toMatchObject({ name: "GovernedAiCallRefusal", code: "workspace_ai_credit_pool_exhausted" });
    expect(m.transcribe).not.toHaveBeenCalled();
  });
  it("passes the workspace's own provider key to the manager only when one is stored", async () => {
    const byok = { anthropic: [{ apiKey: "sk-ant-synthetic" }] };
    m.byok.mockResolvedValue(byok);
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:byok");
    expect(m.byok).toHaveBeenCalledWith("org");
    expect(m.extract.mock.calls[0][2]).toMatchObject({ byok });
    m.byok.mockResolvedValue(null);
    await governed.extract("prompt", "schema", "request:plain");
    expect(m.extract.mock.calls[1][2]).not.toHaveProperty("byok");
  });
  it("refuses before any credit hold when a stored key cannot be read", async () => {
    m.byok.mockRejectedValue(new Error("decrypt failed"));
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("prompt", "schema", "request:0")).rejects.toMatchObject({ name: "GovernedAiCallRefusal" });
    expect(m.admission).not.toHaveBeenCalled();
    expect(m.extract).not.toHaveBeenCalled();
  });
  it.each([false,true])("passes exact approved55 payload into its distinct admission and bounded output (stream=%s)",async streaming=>{
    const model="anthropic/claude-sonnet-5.5";
    m.policy.mockReturnValue({enabled:true,allowedProviders:["vercel_gateway"],modelSelections:{vercel_gateway:model},fallbackOrder:["vercel_gateway"]});m.catalog.mockResolvedValue([{id:model}]);m.stream.mockResolvedValue({data:{message:"bounded"},usage:{}});
    const options=streaming?{abortSignal:new AbortController().signal,onDraft:vi.fn()}:undefined;
    const governed=await resolveGovernedAiCall("org","vercel_gateway","trusted-actor",undefined,options);if(!governed.ok)throw Error("fixture unavailable");await governed.extract("short prompt","schema","request:55");
    expect(m.admission).toHaveBeenCalledWith({organizationId:"org",userId:"trusted-actor",correlationId:"request:55"},{model,text:"short prompt",schemaHint:"schema"},options?.abortSignal);
    expect((streaming?m.stream:m.extract).mock.calls[0][2]).toMatchObject({model,maxTokens:4096});expect(m.admission).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("rejects oversized non-Sonnet context before admission (stream=%s)", async streaming => {
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor", undefined, streaming ? { abortSignal: new AbortController().signal, onDraft: vi.fn() } : undefined);
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("🙂".repeat(32769), "schema", "request:0")).rejects.toThrow();
    expect(m.admission).not.toHaveBeenCalled();
    expect(m.extract).not.toHaveBeenCalled();
    expect(m.stream).not.toHaveBeenCalled();
  });
  it("requires the trusted actor and reserves each iteration and repair independently", async () => {
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:0");
    await governed.extract("repair", "schema", "request:0:repair");
    expect(m.admission.mock.calls).toEqual([[{ organizationId: "org", userId: "trusted-actor", correlationId: "request:0" }], [{ organizationId: "org", userId: "trusted-actor", correlationId: "request:0:repair" }]]);
    expect(m.extract).toHaveBeenCalledTimes(2);
    expect(m.extract.mock.calls.every(call => call[2].maxTokens === 4096)).toBe(true);
    expect(m.admission.mock.invocationCallOrder[0]).toBeLessThan(m.extract.mock.invocationCallOrder[0]);
  });
  it("puts each hosted Agent call in the AI call log with its model, and marks a refused one as never sent", async () => {
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:log");
    expect(m.logged).toHaveBeenLastCalledWith("org", { lane: "agent_chat", model: "vendor/model", sent: true });
    m.admission.mockRejectedValueOnce(new Error("meter down"));
    await expect(governed.extract("prompt", "schema", "request:log2")).rejects.toThrow();
    expect(m.logged).toHaveBeenLastCalledWith("org", expect.objectContaining({ sent: false }));
  });
  it("denied admission and a missing actor never dispatch", async () => {
    await expect(resolveGovernedAiCall("org", undefined, "")).resolves.toMatchObject({ ok: false });
    expect(m.credit).not.toHaveBeenCalled();
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    m.admission.mockRejectedValue(new Error("reused or uncertain"));
    await expect(governed.extract("prompt", "schema", "request:0")).rejects.toThrow();
    expect(m.extract).not.toHaveBeenCalled();
  });
  it("uses the same policy-bound extraction admission for the streaming manager", async () => {
    const streaming = { abortSignal: new AbortController().signal, onDraft: vi.fn() };
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor", undefined, streaming);
    if (!governed.ok) throw new Error("fixture unavailable");
    m.stream.mockResolvedValue({ data: { action: "respond" }, usage: {} });
    await governed.extract("prompt", "schema", "request:0");
    expect(m.stream).toHaveBeenCalledWith("prompt", "schema", expect.objectContaining({ organizationId: "org", maxTokens: 4096, abortSignal: streaming.abortSignal }), expect.anything(), streaming.onDraft);
    expect(m.extract).not.toHaveBeenCalled();
  });
  it("classifies uncertain or denied streaming admission as non-repairable", async () => {
    const governed = await resolveGovernedAiCall("org", undefined, "trusted-actor", undefined, { abortSignal: new AbortController().signal, onDraft: () => undefined });
    if (!governed.ok) throw new Error("fixture unavailable");
    m.admission.mockRejectedValue(new Error("claim response lost"));
    await expect(governed.extract("prompt", "schema", "request:0")).rejects.toMatchObject({ name: "AgentStreamInterrupted" });
    expect(m.admission).toHaveBeenCalledOnce(); expect(m.stream).not.toHaveBeenCalled();
  });

  it.each([false, true])("actual decision loop makes no paid repair after uncertain claim (streaming=%s)", async streaming => {
    const { runDecisionLoop } = await import("../decisionLoop");
    m.admission.mockRejectedValue(new Error("claim response lost"));
    const execute = vi.fn();
    await expect(runDecisionLoop({ organizationId: "org", userId: "trusted-actor", correlationId: "request", transcript: [{ role: "user", content: "Inspect" }],
      executeReadOnlyTool: execute, isProdEnvironmentTarget: async () => false,
      ...(streaming ? { streaming: { abortSignal: new AbortController().signal, onDraft: () => undefined } } : {}),
    })).rejects.toMatchObject({ name: "AgentStreamInterrupted" });
    expect(m.admission).toHaveBeenCalledOnce(); expect(m.stream).not.toHaveBeenCalled(); expect(m.extract).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
  });

  it("rereads caller-specific authority after current model policy and before admission", async () => {
    const beforeAdmission=vi.fn().mockRejectedValue(new Error("membership revoked"));
    const governed=await resolveGovernedAiCall("org",undefined,"trusted-actor",undefined,{abortSignal:new AbortController().signal,onDraft:()=>{},beforeAdmission});
    if(!governed.ok)throw new Error("fixture unavailable");
    await expect(governed.extract("prompt","schema","request:0")).rejects.toThrow("membership revoked");
    expect(beforeAdmission).toHaveBeenCalledTimes(1);expect(m.admission).not.toHaveBeenCalled();expect(m.stream).not.toHaveBeenCalled();
  });

  it("refuses a revoked caller after delayed admission without consuming it or dispatching", async () => {
    const beforeAdmission=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("source changed during admission"));
    const governed=await resolveGovernedAiCall("org",undefined,"trusted-actor",undefined,{abortSignal:new AbortController().signal,onDraft:()=>{},beforeAdmission});
    if(!governed.ok)throw new Error("fixture unavailable");
    await expect(governed.extract("prompt","schema","request:0")).rejects.toThrow("source changed during admission");
    expect(beforeAdmission).toHaveBeenCalledTimes(2);expect(m.admission).toHaveBeenCalledTimes(1);expect(m.stream).not.toHaveBeenCalled();expect(m.extract).not.toHaveBeenCalled();
  });

});
