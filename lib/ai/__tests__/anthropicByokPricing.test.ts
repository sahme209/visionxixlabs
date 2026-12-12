import { describe, expect, it } from "vitest";
import { anthropicByokHoldCents, anthropicListCostCents, anthropicListCostMicroUsd, directAnthropicModel } from "../anthropicByokPricing";

describe("direct Anthropic BYOK pricing", () => {
  it("maps only listed Gateway model ids to Anthropic API ids", () => {
    expect(directAnthropicModel("anthropic/claude-sonnet-5.5")).toMatchObject({ apiModel: "claude-sonnet-5-5", thinking: "between_tools" });
    expect(directAnthropicModel("anthropic/claude-opus-5.5")?.apiModel).toBe("claude-opus-5-5");
    expect(directAnthropicModel("openai/gpt-5")).toBeUndefined();
    expect(directAnthropicModel("anthropic/claude-unknown")).toBeUndefined();
    expect(directAnthropicModel("toString")).toBeUndefined();
    expect(directAnthropicModel(undefined)).toBeUndefined();
  });

  it("holds 10% of the most a call can cost, never less than 1 cent", () => {
    const sonnet = directAnthropicModel("anthropic/claude-sonnet-5.5")!;
    expect(anthropicByokHoldCents(sonnet, 0)).toBe(1);
    // 200 KB prompt at the cache-write rate: (200,000 + 8,192) × $2.50/M + 4,096 × $10/M = $0.5614 → 57¢ list → 6¢ fee.
    expect(anthropicByokHoldCents(sonnet, 200_000)).toBe(6);
    // Images add a fixed token estimate each.
    const fable = directAnthropicModel("anthropic/claude-fable-5.2")!;
    expect(anthropicByokHoldCents(fable, 0)).toBe(3);
    expect(anthropicByokHoldCents(fable, 0, 4)).toBe(4);
    expect(() => anthropicByokHoldCents(sonnet, -1)).toThrow();
  });

  it("prices a finished call at list price, rounding up to whole cents", () => {
    const sonnet = directAnthropicModel("anthropic/claude-sonnet-5.5")!;
    expect(anthropicListCostCents(sonnet, { inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(3);
    expect(anthropicListCostCents(sonnet, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(0);
    // Sonnet 5.5 cache reads $0.10/M, writes 1.25x input: 1M reads = 10¢, 1M writes = 250¢.
    expect(anthropicListCostCents(sonnet, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 })).toBe(260);
    // Models without their own read price fall back to 0.1x input (Sonnet 5: 20¢ per 1M reads).
    expect(anthropicListCostCents(directAnthropicModel("anthropic/claude-sonnet-5")!, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 })).toBe(20);
    // Exact totals in millionths of a dollar: a cached step is a fraction of a cent.
    expect(anthropicListCostMicroUsd(sonnet, { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20_000, cacheWriteTokens: 0 })).toBe(2_700);
    expect(() => anthropicListCostCents(sonnet, { inputTokens: 1.5, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toThrow();
  });
});
