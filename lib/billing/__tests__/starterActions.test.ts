import { beforeEach, describe, expect, it, vi } from "vitest";

const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("ai", () => ({ generateText: generate, streamText: vi.fn(), gateway: {} }));
vi.mock("server-only", () => ({}));

import { STARTER, starterBalance, starterLaneConfigured } from "../starterActions";

describe("starter action balance", () => {
  it("starts with 50 this month plus the 500 bank", () => {
    expect(starterBalance([], "2026-11")).toEqual({ monthlyRemaining: 50, bankRemaining: 500, total: 550 });
  });
  it("uses the month's 50 before the bank, and refills the 50 next month", () => {
    expect(starterBalance([{ month: "2026-11", count: 30 }], "2026-11")).toEqual({ monthlyRemaining: 20, bankRemaining: 500, total: 520 });
    expect(starterBalance([{ month: "2026-11", count: 80 }], "2026-11")).toEqual({ monthlyRemaining: 0, bankRemaining: 470, total: 470 });
    expect(starterBalance([{ month: "2026-11", count: 80 }], "2026-12")).toEqual({ monthlyRemaining: 50, bankRemaining: 470, total: 520 });
  });
  it("never refills the bank", () => {
    expect(starterBalance([{ month: "2026-10", count: 400 }, { month: "2026-11", count: 250 }], "2026-11")).toEqual({ monthlyRemaining: 0, bankRemaining: 0, total: 0 });
    expect(starterBalance([{ month: "2026-10", count: 400 }, { month: "2026-11", count: 250 }], "2026-12").total).toBe(50);
  });
  it("is on only with a DeepInfra key and not switched off", () => {
    const funded = { AXIOM_STARTER_ACTIONS_FUNDED: "true", AXIOM_STARTER_GLOBAL_MONTHLY_CAP: "5000" };
    expect(starterLaneConfigured({ DEEPINFRA_API_KEY: "k".repeat(32), ...funded })).toBe(true);
    // Off by default: a key alone never spends money.
    expect(starterLaneConfigured({ DEEPINFRA_API_KEY: "k".repeat(32) })).toBe(false);
    expect(starterLaneConfigured({ DEEPINFRA_API_KEY: "k".repeat(32), AXIOM_STARTER_ACTIONS_FUNDED: "true" })).toBe(false);
    expect(starterLaneConfigured({ DEEPINFRA_API_KEY: "k".repeat(32), AXIOM_STARTER_ACTIONS_FUNDED: "true", AXIOM_STARTER_GLOBAL_MONTHLY_CAP: "0" })).toBe(false);
    expect(starterLaneConfigured({})).toBe(false);
    expect(starterLaneConfigured({ DEEPINFRA_API_KEY: "short" })).toBe(false);
    expect(starterLaneConfigured({ DEEPINFRA_API_KEY: "k".repeat(32), ...funded, AXIOM_STARTER_ACTIONS_DISABLED: "true" })).toBe(false);
  });
});

describe("starter lane in the AI manager", () => {
  beforeEach(() => { vi.clearAllMocks(); process.env.AI_GATEWAY_API_KEY = "gateway-test-key"; process.env.AI_GATEWAY_MODEL = "anthropic/claude-sonnet-5.5"; });

  it("runs only the fixed open model, restricted to DeepInfra on V19's key", async () => {
    process.env.DEEPINFRA_API_KEY = "di_" + "x".repeat(30); process.env.AXIOM_STARTER_ACTIONS_FUNDED = "true"; process.env.AXIOM_STARTER_GLOBAL_MONTHLY_CAP = "1000";
    generate.mockResolvedValue({ text: '{"message":"hi"}', finishReason: "stop", usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 }, providerMetadata: { gateway: { generationId: "gen_starter" } } });
    const { AIProviderManager } = await import("@/lib/ai/AIProviderManager");
    const out = await new AIProviderManager().extractStructuredDataStarter<{ message: string }>("hello", "{message:string}", { organizationId: "org", correlationId: "c1" });
    expect(out.data).toEqual({ message: "hi" });
    const call = generate.mock.calls[0][0];
    expect(call.model).toBe(STARTER.model);
    expect(call.maxRetries).toBe(0);
    expect(call.providerOptions.gateway).toMatchObject({ only: ["deepinfra"], byok: { deepinfra: [{ apiKey: process.env.DEEPINFRA_API_KEY }] }, user: "org" });
  });

  it("refuses when the starter lane is not configured", async () => {
    delete process.env.DEEPINFRA_API_KEY; delete process.env.AXIOM_STARTER_ACTIONS_FUNDED;
    const { AIProviderManager } = await import("@/lib/ai/AIProviderManager");
    await expect(new AIProviderManager().extractStructuredDataStarter("hello", "{}", { organizationId: "org", correlationId: "c1" })).rejects.toMatchObject({ kind: "not_configured" });
    expect(generate).not.toHaveBeenCalled();
  });
});
