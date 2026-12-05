import { beforeEach, describe, expect, it, vi } from "vitest";

const { transcribe } = vi.hoisted(() => ({ transcribe: vi.fn() }));
vi.mock("ai", () => ({
  generateText: vi.fn(),
  streamText: vi.fn(),
  transcribe,
  isStepCount: (n: number) => ({ stepCount: n }),
  gateway: { tools: { parallelSearch: vi.fn() } },
}));

import { VercelGatewayProvider } from "../providers/VercelGatewayProvider";

describe("VercelGatewayProvider.transcribeOnce", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AI_GATEWAY_API_KEY = "gateway-test-key";
    delete process.env.VERCEL_OIDC_TOKEN;
  });

  it("sends one attributed, non-retried transcription and returns its text with metering evidence", async () => {
    transcribe.mockResolvedValue({ text: "add a login page", providerMetadata: { gateway: { generationId: "gen_dictation" } } });
    const audio = new Uint8Array([1, 2, 3]);
    const result = await new VercelGatewayProvider("anthropic/claude-sonnet-5.5").transcribeOnce(audio, "openai/gpt-4o-mini-transcribe", { organizationId: "org-1", correlationId: "dictation:1" });
    expect(result.text).toBe("add a login page");
    expect(result.response).toMatchObject({ gatewayGenerationId: "gen_dictation", model: "openai/gpt-4o-mini-transcribe", usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } });
    const call = transcribe.mock.calls[0][0];
    expect(call).toMatchObject({
      model: "openai/gpt-4o-mini-transcribe",
      audio,
      maxRetries: 0,
      providerOptions: { gateway: { user: "org-1", tags: ["product:axiom-agent", "tool:dictation", "correlation:dictation:1"] } },
    });
    expect(call.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("adds the draft's end as the transcription prompt only when one is given", async () => {
    transcribe.mockResolvedValue({ text: "x", providerMetadata: { gateway: { generationId: "g" } } });
    await new VercelGatewayProvider("m/x").transcribeOnce(new Uint8Array([1]), "openai/gpt-4o-transcribe", { organizationId: "o", prompt: "Plan: add" });
    expect(transcribe.mock.calls[0][0].providerOptions.openai).toEqual({ prompt: "Plan: add" });
    await new VercelGatewayProvider("m/x").transcribeOnce(new Uint8Array([1]), "openai/gpt-4o-transcribe", { organizationId: "o" });
    expect(transcribe.mock.calls[1][0].providerOptions.openai).toBeUndefined();
  });

  it("forwards the workspace's own provider key only when one is given", async () => {
    transcribe.mockResolvedValue({ text: "x", providerMetadata: { gateway: { generationId: "g" } } });
    const byok = { openai: [{ apiKey: "sk-synthetic" }] };
    await new VercelGatewayProvider("m/x").transcribeOnce(new Uint8Array([1]), "openai/gpt-4o-mini-transcribe", { organizationId: "o", byok } as never);
    expect(transcribe.mock.calls[0][0].providerOptions.gateway.byok).toBe(byok);
  });

  it("refuses a transcription the Gateway cannot meter", async () => {
    transcribe.mockResolvedValue({ text: "hello", providerMetadata: {} });
    await expect(new VercelGatewayProvider("m/x").transcribeOnce(new Uint8Array([1]), "openai/gpt-4o-mini-transcribe", { organizationId: "o" })).rejects.toMatchObject({ kind: "bad_response" });
  });

  it("maps transport failures to a non-retryable provider error", async () => {
    transcribe.mockRejectedValue(new Error("socket hang up"));
    await expect(new VercelGatewayProvider("m/x").transcribeOnce(new Uint8Array([1]), "openai/gpt-4o-mini-transcribe", { organizationId: "o" })).rejects.toMatchObject({ kind: "network", retryable: false });
  });
});
