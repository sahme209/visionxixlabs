import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ byok: vi.fn(), credit: vi.fn(), load: vi.fn(), policy: vi.fn(), admission: vi.fn(), directAdmission: vi.fn(), consume: vi.fn(), record: vi.fn(), send: vi.fn(), extract: vi.fn(), stream: vi.fn(), catalog: vi.fn(), rejected: vi.fn() }));
vi.mock("@/lib/ai/workspaceByokHealth", () => ({ recordByokKeyRejected: m.rejected }));
vi.mock("@/lib/ai/workspaceByok", () => ({ readWorkspaceByokCredentials: m.byok }));
vi.mock("@/lib/ai/AIProviderManager", () => ({ getAIProviderManager: () => ({ status: () => [{ configured: true, provider: "vercel_gateway" }], isServiceProviderAvailable: () => true, extractStructuredDataWithAdmission: m.extract, extractStructuredDataStreamingWithAdmission: m.stream }) }));
vi.mock("@/lib/ai/workspaceProviderPolicy", () => ({ loadWorkspaceAIProviderPolicyWithState: m.load, resolveWorkspaceAIProviderPolicy: m.policy, gatewayPolicyModelIds: () => ["openai/gpt-6.2-sol"] }));
vi.mock("@/lib/billing/checkWorkspaceAICredits", () => ({ checkWorkspaceAICredits: m.credit }));
vi.mock("@/lib/billing/governedExtractAdmission", () => ({ admitGovernedExtract: m.admission, admitByokDirectExtract: m.directAdmission, consumeByokDirectAdmission: m.consume }));
vi.mock("@/lib/ai/gatewayModelCatalog", async original => ({ ...await original<typeof import("@/lib/ai/gatewayModelCatalog")>(), loadGatewayModelCatalog: m.catalog }));
vi.mock("@/lib/ai/providers/openaiByokDirect", async original => ({ ...await original<typeof import("@/lib/ai/providers/openaiByokDirect")>(), sendOpenAIByokMessage: m.send }));

import { resolveGovernedAiCall } from "../governedAiCall";
import { OpenAIByokCallFailed } from "@/lib/ai/providers/openaiByokDirect";

const MODEL = "openai/gpt-6.2-sol";
const usage = { inputTokens: 10_000, cachedTokens: 4_000, cacheWriteTokens: 0, outputTokens: 500 };

describe("own OpenAI key goes straight to OpenAI with a fee-sized hold", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete process.env.AXIOM_BYOK_OPENAI_DIRECT;
    m.credit.mockResolvedValue({ kind: "allow" });
    m.load.mockResolvedValue({ storageState: "ready", policy: {} });
    m.policy.mockReturnValue({ enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: MODEL }, fallbackOrder: ["vercel_gateway"] });
    m.catalog.mockResolvedValue([{ id: MODEL }]);
    m.byok.mockResolvedValue({ openai: [{ apiKey: "sk-synthetic" }] });
    m.directAdmission.mockResolvedValue({ direct: true });
    m.consume.mockReturnValue({ record: m.record });
    m.record.mockResolvedValue(undefined);
    m.send.mockResolvedValue({ text: '{"action":"respond","message":"hi"}', responseId: "resp_01abc", gatewayModel: MODEL, finishReason: "stop", usage, latencyMs: 5 });
  });

  it("calls OpenAI on the workspace key and settles from its receipt", async () => {
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    expect((await governed.extract<{ action: string }>("prompt", "schema", "request:o1")).data).toEqual({ action: "respond", message: "hi" });
    expect(m.send.mock.calls[0][0]).toMatchObject({ apiKey: "sk-synthetic", gatewayModel: MODEL, prompt: "prompt" });
    // 6,000 × $2/M + 4,000 × $0.10/M + 500 × $10/M = 1.74¢ → 2¢.
    expect(m.record).toHaveBeenCalledWith({ provider: "openai", messageId: "resp_01abc", gatewayModel: MODEL, inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 4_000, listCostCents: 2, listCostMicroUsd: 17_400 });
    expect(m.admission).not.toHaveBeenCalled();
    expect(m.extract).not.toHaveBeenCalled();
  });

  it("stops on a rejected key, notes it, and never retries on V19's keys", async () => {
    m.send.mockRejectedValue(new OpenAIByokCallFailed("auth"));
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("prompt", "schema", "request:o2")).rejects.toMatchObject({ code: "workspace_ai_byok_key_failed" });
    expect(m.rejected).toHaveBeenCalledWith({ organizationId: "org", userId: "actor", correlationId: "request:o2", kind: "auth", provider: "openai" });
    expect(m.extract).not.toHaveBeenCalled();
  });

  it("keeps the Gateway path when switched off", async () => {
    process.env.AXIOM_BYOK_OPENAI_DIRECT = "off";
    m.admission.mockResolvedValue({});
    m.extract.mockResolvedValue({ data: { ok: true } });
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:o3");
    expect(m.send).not.toHaveBeenCalled();
    expect(m.extract).toHaveBeenCalled();
  });
});
