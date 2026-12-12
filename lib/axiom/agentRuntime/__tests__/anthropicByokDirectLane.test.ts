import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ byok: vi.fn(), credit: vi.fn(), load: vi.fn(), policy: vi.fn(), admission: vi.fn(), directAdmission: vi.fn(), consume: vi.fn(), record: vi.fn(), send: vi.fn(), extract: vi.fn(), stream: vi.fn(), catalog: vi.fn(), rejected: vi.fn() }));
vi.mock("@/lib/ai/workspaceByokHealth", () => ({ recordByokKeyRejected: m.rejected }));
vi.mock("@/lib/ai/workspaceByok", () => ({ readWorkspaceByokCredentials: m.byok }));
vi.mock("@/lib/ai/AIProviderManager", () => ({ getAIProviderManager: () => ({ status: () => [{ configured: true, provider: "vercel_gateway" }], isServiceProviderAvailable: () => true, extractStructuredDataWithAdmission: m.extract, extractStructuredDataStreamingWithAdmission: m.stream }) }));
vi.mock("@/lib/ai/workspaceProviderPolicy", () => ({ loadWorkspaceAIProviderPolicyWithState: m.load, resolveWorkspaceAIProviderPolicy: m.policy, gatewayPolicyModelIds: () => ["anthropic/claude-sonnet-5.5"] }));
vi.mock("@/lib/billing/checkWorkspaceAICredits", () => ({ checkWorkspaceAICredits: m.credit }));
vi.mock("@/lib/billing/governedExtractAdmission", () => ({ admitGovernedExtract: m.admission, admitByokDirectExtract: m.directAdmission, consumeByokDirectAdmission: m.consume }));
vi.mock("@/lib/ai/gatewayModelCatalog", async original => ({ ...await original<typeof import("@/lib/ai/gatewayModelCatalog")>(), loadGatewayModelCatalog: m.catalog }));
vi.mock("@/lib/ai/providers/anthropicByokDirect", async original => ({ ...await original<typeof import("@/lib/ai/providers/anthropicByokDirect")>(), sendAnthropicByokMessage: m.send }));
import { resolveGovernedAiCall } from "../governedAiCall";
import { AnthropicByokCallFailed } from "@/lib/ai/providers/anthropicByokDirect";
import { AICreditAdmissionRefusal } from "@/lib/billing/aiCreditAdmissionRefusal";

const MODEL = "anthropic/claude-sonnet-5.5";
const usage = { inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe("own Anthropic key goes straight to Anthropic with a fee-sized hold", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete process.env.AXIOM_BYOK_ANTHROPIC_DIRECT;
    m.credit.mockResolvedValue({ kind: "allow" });
    m.load.mockResolvedValue({ storageState: "ready", policy: {} });
    m.policy.mockReturnValue({ enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: MODEL }, fallbackOrder: ["vercel_gateway"] });
    m.catalog.mockResolvedValue([{ id: MODEL }]);
    m.byok.mockResolvedValue({ anthropic: [{ apiKey: "sk-ant-synthetic" }] });
    m.directAdmission.mockResolvedValue({ direct: true });
    m.consume.mockReturnValue({ record: m.record });
    m.record.mockResolvedValue(undefined);
    m.send.mockResolvedValue({ text: '{"action":"respond","message":"hi"}', messageId: "msg_01abc", gatewayModel: MODEL, finishReason: "stop", usage, latencyMs: 5 });
  });

  it("holds only the fee, calls Anthropic with the workspace key and settles the fee from real usage", async () => {
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    const result = await governed.extract<{ action: string }>("prompt", "schema", "request:d1");
    expect(result.data).toEqual({ action: "respond", message: "hi" });
    const [scope, hold] = m.directAdmission.mock.calls[0];
    expect(scope).toEqual({ organizationId: "org", userId: "actor", correlationId: "request:d1" });
    // A tiny prompt: at most ~8K input + 4,096 output tokens of Sonnet 5.5 ≈ 6¢ list, so a 1¢ fee hold.
    expect(hold).toBe(1);
    expect(m.send.mock.calls[0][0]).toMatchObject({ apiKey: "sk-ant-synthetic", gatewayModel: MODEL, prompt: "prompt" });
    // 10,000 × $2/M + 500 × $10/M = 2.5¢ list, rounded up to 3¢.
    expect(m.record).toHaveBeenCalledWith({ provider: "anthropic", messageId: "msg_01abc", gatewayModel: MODEL, inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 0, listCostCents: 3, listCostMicroUsd: 25_000 });
    expect(m.admission).not.toHaveBeenCalled();
    expect(m.extract).not.toHaveBeenCalled();
  });

  it("streams the reply draft while the step runs", async () => {
    m.send.mockImplementation(async (input: { onText?: (raw: string) => void }) => {
      input.onText?.('{"action":"respond","message":"Work');
      input.onText?.('{"action":"respond","message":"Working on it"}');
      return { text: '{"action":"respond","message":"Working on it"}', messageId: "msg_02", gatewayModel: MODEL, finishReason: "stop", usage, latencyMs: 5 };
    });
    const drafts: string[] = [];
    const governed = await resolveGovernedAiCall("org", undefined, "actor", undefined, { abortSignal: new AbortController().signal, onDraft: draft => drafts.push(draft) });
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:d2");
    expect(drafts.at(-1)).toBe("Working on it");
  });

  it("tells the user when Anthropic rejects their key, and never retries on V19's keys", async () => {
    m.send.mockRejectedValue(new AnthropicByokCallFailed("auth"));
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("prompt", "schema", "request:d3")).rejects.toMatchObject({ name: "GovernedAiCallRefusal", code: "workspace_ai_byok_key_failed" });
    expect(m.admission).not.toHaveBeenCalled();
    expect(m.extract).not.toHaveBeenCalled();
    expect(m.record).not.toHaveBeenCalled();
    expect(m.rejected).toHaveBeenCalledWith({ organizationId: "org", userId: "actor", correlationId: "request:d3", kind: "auth", provider: "anthropic" });
  });

  it("refuses with the credit message when even the fee can't be held", async () => {
    m.directAdmission.mockRejectedValue(new AICreditAdmissionRefusal("ai_credit_pool_exhausted"));
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("prompt", "schema", "request:d4")).rejects.toMatchObject({ code: "workspace_ai_credit_pool_exhausted" });
    expect(m.send).not.toHaveBeenCalled();
  });

  it("keeps the Gateway path when the ledger can't use the direct lane, without a key, or when switched off", async () => {
    m.admission.mockResolvedValue({});
    m.extract.mockResolvedValue({ data: { action: "respond" }, usage: {} });
    m.directAdmission.mockResolvedValue(undefined);
    let governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:d5");
    expect(m.send).not.toHaveBeenCalled();
    expect(m.extract).toHaveBeenCalledTimes(1);

    m.byok.mockResolvedValue(null);
    await governed.extract("prompt", "schema", "request:d6");
    expect(m.directAdmission).toHaveBeenCalledTimes(1);

    m.byok.mockResolvedValue({ anthropic: [{ apiKey: "sk-ant-synthetic" }] });
    process.env.AXIOM_BYOK_ANTHROPIC_DIRECT = "off";
    governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await governed.extract("prompt", "schema", "request:d7");
    expect(m.directAdmission).toHaveBeenCalledTimes(1);
    expect(m.extract).toHaveBeenCalledTimes(3);
  });

  it("returns a malformed reply as an accounted decision so the loop can repair it", async () => {
    m.send.mockResolvedValue({ text: "not json", messageId: "msg_03", gatewayModel: MODEL, finishReason: "stop", usage, latencyMs: 5 });
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("prompt", "schema", "request:d8")).rejects.toMatchObject({ name: "AccountedDecisionMalformed" });
    expect(m.record).toHaveBeenCalledTimes(1);
  });
  it("reads the decision when Claude wraps the JSON in a sentence or a code fence", async () => {
    const replies = [
      'I\'ll read that file first.\n\n```json\n{"action":"call_tool","message":"Reading it","toolName":"read_github_file","args":{"path":"a.ts"}}\n```',
      'Here is my answer: {"action":"respond","message":"Done {ok}"} Let me know if you need more.',
    ];
    for (const [index, text] of replies.entries()) {
      m.send.mockResolvedValueOnce({ text, messageId: `msg_wrap${index}`, gatewayModel: MODEL, finishReason: "stop", usage, latencyMs: 5 });
    }
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    expect((await governed.extract("prompt", "schema", "request:w1")).data).toEqual({ action: "call_tool", message: "Reading it", toolName: "read_github_file", args: { path: "a.ts" } });
    expect((await governed.extract("prompt", "schema", "request:w2")).data).toEqual({ action: "respond", message: "Done {ok}" });
  });

  it("still refuses a reply with no JSON object, after accounting its usage", async () => {
    m.send.mockResolvedValueOnce({ text: "I can't decide.", messageId: "msg_nojson", gatewayModel: MODEL, finishReason: "stop", usage, latencyMs: 5 });
    const governed = await resolveGovernedAiCall("org", undefined, "actor");
    if (!governed.ok) throw new Error("fixture unavailable");
    await expect(governed.extract("prompt", "schema", "request:w3")).rejects.toMatchObject({ name: "AccountedDecisionMalformed" });
    expect(m.record).toHaveBeenCalled();
  });
});
