import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn(), stream: vi.fn(), consume: vi.fn() }));
vi.mock("ai", () => ({ generateText: m.generate, streamText: m.stream, Output: { json: () => ({}) } }));
vi.mock("@/lib/billing/smallSonnet55Request", () => ({ consumeSmallSonnet55Dispatch: m.consume }));
import { VercelGatewayProvider } from "../providers/VercelGatewayProvider";
import { sendSmallSonnet55Messages } from "../providers/sonnet55Messages";

const image = { name: "screen.png", mediaType: "image/png" as const, data: "iVBORw0KGgo=" };
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("AI_GATEWAY_API_KEY", "synthetic-key"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("sends images as image parts after the text in one user message", async () => {
  m.generate.mockResolvedValue({ text: "{}", finishReason: "stop", usage: { inputTokens: 1600, outputTokens: 2, totalTokens: 1602 }, providerMetadata: { gateway: { generationId: "gen_image" } } });
  await new VercelGatewayProvider("provider/model").generateStructuredTextOnce("What is on screen?", "{}", { organizationId: "org", images: [image] });
  const call = m.generate.mock.calls[0][0];
  expect(call).not.toHaveProperty("prompt");
  expect(call.system).toMatch(/Return valid JSON only/);
  expect(call.messages).toEqual([{ role: "user", content: [{ type: "text", text: "What is on screen?" }, { type: "image", image: image.data, mediaType: "image/png" }] }]);
});

it("keeps text-only requests on the unchanged prompt shape", async () => {
  m.generate.mockResolvedValue({ text: "{}", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, providerMetadata: { gateway: { generationId: "gen_text" } } });
  await new VercelGatewayProvider("provider/model").generateStructuredTextOnce("hello", "{}", { organizationId: "org" });
  expect(m.generate.mock.calls[0][0]).toMatchObject({ prompt: "hello" });
  expect(m.generate.mock.calls[0][0]).not.toHaveProperty("messages");
});

it("refuses images on the text-only exact Sonnet 5 dispatch before any request", async () => {
  await expect(new VercelGatewayProvider("anthropic/claude-sonnet-5").generateStructuredTextOnce("x", "{}", { organizationId: "org", images: [image], smallAgentDispatch: {} as never })).rejects.toMatchObject({ kind: "bad_response" });
  expect(m.generate).not.toHaveBeenCalled();
});

it("sends images to Sonnet 5.5 as base64 image blocks bound into the admitted quote", async () => {
  m.consume.mockReturnValue({ wireContract: "anthropic_messages_v1", model: "anthropic/claude-sonnet-5.5", maxTokens: 4096, thinking: { type: "between_tools" }, outputConfig: { effort: "low" }, gateway: { only: ["anthropic"] } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "gen_x", model: "anthropic/claude-sonnet-5.5", type: "message", role: "assistant", content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", usage: { input_tokens: 1700, output_tokens: 3 }, provider_metadata: { gateway: { generationId: "gen_x" } } }))));
  await sendSmallSonnet55Messages("Look", { model: "anthropic/claude-sonnet-5.5", maxTokens: 4096, system: "Return JSON", organizationId: "org", correlationId: "c", smallAgent55Dispatch: {} as never, images: [image] });
  expect(m.consume.mock.calls[0][1]).toMatchObject({ images: [image] });
  const sent = JSON.parse((fetch as unknown as { mock: { calls: [string, { body: string }][] } }).mock.calls[0][1].body);
  expect(sent.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Look" }, { type: "image", source: { type: "base64", media_type: "image/png", data: image.data } }] }]);
});
