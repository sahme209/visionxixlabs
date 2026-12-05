import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { frontierModelChoices, isFrontierGatewayModel } from "../gatewayModelCatalog";

describe("frontier model choices", () => {
  const catalog = [
    { id: "deepseek/deepseek-v4" }, { id: "xai/grok-5" }, { id: "openai/gpt-6" },
    { id: "meta/llama-5" }, { id: "anthropic/claude-opus-5.5" }, { id: "google/gemini-3-pro" },
  ];

  it("offers the leading labs in a fixed order", () => {
    expect(frontierModelChoices(catalog).map(model => model.id)).toEqual([
      "anthropic/claude-opus-5.5", "openai/gpt-6", "google/gemini-3-pro", "xai/grok-5",
    ]);
  });

  it("keeps a model the workspace already approved", () => {
    expect(frontierModelChoices(catalog, ["deepseek/deepseek-v4"]).map(model => model.id)).toContain("deepseek/deepseek-v4");
    expect(isFrontierGatewayModel("meta/llama-5")).toBe(false);
  });
});
