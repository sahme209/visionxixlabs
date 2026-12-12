import { describe, expect, it } from "vitest";
import { directOpenAIModel, openaiByokHoldCents, openaiListCostCents, openaiListCostMicroUsd } from "../openaiByokPricing";

describe("direct OpenAI BYOK pricing", () => {
  it("maps only listed Gateway ids", () => {
    expect(directOpenAIModel("openai/gpt-6.2-sol")?.apiModel).toBe("gpt-6.2-sol");
    expect(directOpenAIModel("openai/gpt-6.2-sol-fast")).toBeUndefined();
    expect(directOpenAIModel("anthropic/claude-opus-5.5")).toBeUndefined();
    expect(directOpenAIModel("constructor")).toBeUndefined();
  });
  it("prices cached, written and long-context input", () => {
    const sol = directOpenAIModel("openai/gpt-6.2-sol")!;
    // 10K input ($2/M) + 500 output ($10/M) = 2.5¢ → 3¢.
    expect(openaiListCostCents(sol, { inputTokens: 10_000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 500 })).toBe(3);
    expect(openaiListCostMicroUsd(sol, { inputTokens: 10_000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 500 })).toBe(25_000);
    // 1M cached reads at $0.10/M.
    expect(openaiListCostCents(sol, { inputTokens: 1_000_000, cachedTokens: 1_000_000, cacheWriteTokens: 0, outputTokens: 0 })).toBe(20);
    // Long context doubles input and 1.5x output: 300K × $4/M = $1.20.
    expect(openaiListCostCents(sol, { inputTokens: 300_000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })).toBe(120);
    expect(() => openaiListCostCents(sol, { inputTokens: 10, cachedTokens: 11, cacheWriteTokens: 0, outputTokens: 0 })).toThrow();
  });
  it("holds 10% of the worst case, at least 1 cent", () => {
    const sol = directOpenAIModel("openai/gpt-6.2-sol")!;
    expect(openaiByokHoldCents(sol, 0)).toBe(1);
    // (200,000 + 8,192) × $2.50/M + 4,096 × $10/M = $0.5614 → 57¢ → 6¢.
    expect(openaiByokHoldCents(sol, 200_000)).toBe(6);
    expect(() => openaiByokHoldCents(sol, -1)).toThrow();
  });
});
