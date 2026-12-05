import { beforeEach, describe, expect, it, vi } from "vitest";

const { generate, parallelSearch } = vi.hoisted(() => ({ generate: vi.fn(), parallelSearch: vi.fn((config: unknown) => ({ tool: "parallel", config })) }));
vi.mock("ai", () => ({
  generateText: generate,
  streamText: vi.fn(),
  isStepCount: (n: number) => ({ stepCount: n }),
  gateway: { tools: { parallelSearch } },
}));

import { VercelGatewayProvider } from "../providers/VercelGatewayProvider";

describe("VercelGatewayProvider.searchWebOnce", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AI_GATEWAY_API_KEY = "gateway-test-key";
    delete process.env.VERCEL_OIDC_TOKEN;
  });

  it("forces exactly one fast Parallel search with workspace attribution and returns its output", async () => {
    const output = { search_id: "s", results: [{ url: "https://nodejs.org", title: "Node", excerpts: ["LTS"] }] };
    generate.mockResolvedValue({
      content: [{ type: "tool-call", toolName: "web_search" }, { type: "tool-result", toolName: "web_search", output }],
      usage: { inputTokens: 40, outputTokens: 12, totalTokens: 52 },
      providerMetadata: { gateway: { generationId: "gen_search" } },
    });
    const result = await new VercelGatewayProvider("anthropic/claude-sonnet-5.5").searchWebOnce("current node lts", { organizationId: "org-1", correlationId: "c1" });
    expect(result.output).toBe(output);
    expect(result.response).toMatchObject({ gatewayGenerationId: "gen_search", usage: { promptTokens: 40, completionTokens: 12, totalTokens: 52 } });
    expect(parallelSearch).toHaveBeenCalledWith({ mode: "fast", maxResults: 8, excerpts: { maxCharsPerResult: 1_200 } });
    const call = generate.mock.calls[0][0];
    expect(call).toMatchObject({
      toolChoice: { type: "tool", toolName: "web_search" },
      stopWhen: { stepCount: 1 },
      maxRetries: 0,
      maxOutputTokens: 400,
      providerOptions: { gateway: { user: "org-1", tags: ["product:axiom-agent", "tool:web_search", "correlation:c1"] } },
    });
    expect(call.prompt).toContain("current node lts");
  });

  it("refuses a search the Gateway cannot meter", async () => {
    generate.mockResolvedValue({ content: [], usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, providerMetadata: {} });
    await expect(new VercelGatewayProvider("m/x").searchWebOnce("q q", { organizationId: "o" })).rejects.toMatchObject({ kind: "bad_response" });
  });

  it("maps transport failures to a non-retryable provider error", async () => {
    generate.mockRejectedValue(new Error("socket hang up"));
    await expect(new VercelGatewayProvider("m/x").searchWebOnce("q q", { organizationId: "o" })).rejects.toMatchObject({ kind: "network", retryable: false });
  });
});
