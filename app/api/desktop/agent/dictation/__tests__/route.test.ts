import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ session: vi.fn(), governed: vi.fn(), transcribe: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.session }));
vi.mock("@/lib/axiom/agentRuntime/governedAiCall", () => ({ resolveGovernedAiCall: mocks.governed }));

import { POST } from "../route";
import { GovernedAiCallRefusal } from "@/lib/axiom/agentRuntime/governedAiCallRefusal";

const clip = () => { const b = new Uint8Array(1024); b.set([0x1a, 0x45, 0xdf, 0xa3]); return Buffer.from(b).toString("base64"); };
const post = (body: unknown) => POST(new NextRequest("https://visionxixlabs.com/api/desktop/agent/dictation", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

describe("POST /api/desktop/agent/dictation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue({ id: "s", userId: "user-1", organizationId: "org-1", credentialKind: "desktop_session" });
    mocks.governed.mockResolvedValue({ ok: true, extract: vi.fn(), transcribe: mocks.transcribe });
    mocks.transcribe.mockResolvedValue("  add a login page ");
  });

  it("needs a desktop session and never accepts API keys", async () => {
    mocks.session.mockResolvedValue(null);
    const response = await post({ audio: clip(), mediaType: "audio/webm" });
    expect(response.status).toBe(401);
    expect(mocks.session.mock.calls[0][1]).toMatchObject({ allowApiKey: false });
    expect(mocks.governed).not.toHaveBeenCalled();
  });

  it("rejects a bad clip before any AI policy or credit work", async () => {
    expect((await post({ audio: clip(), mediaType: "audio/flac" })).status).toBe(400);
    expect((await post({ nope: true })).status).toBe(400);
    expect(mocks.governed).not.toHaveBeenCalled();
  });

  it("returns the cleaned transcript from one governed call as the signed-in person", async () => {
    const response = await post({ audio: clip(), mediaType: "audio/webm;codecs=opus" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { text: "add a login page" } });
    expect(mocks.governed).toHaveBeenCalledWith("org-1", undefined, "user-1");
    const [audio, mediaType, model, correlation] = mocks.transcribe.mock.calls[0];
    expect(audio).toBeInstanceOf(Uint8Array);
    expect([mediaType, model]).toEqual(["audio/webm", "openai/gpt-4o-transcribe"]);
    expect(correlation).toMatch(/^dictation:/);
  });

  it("passes the end of the draft so a live segment continues it", async () => {
    await post({ audio: clip(), mediaType: "audio/webm", context: "Plan: add a login page." });
    expect(mocks.transcribe.mock.calls[0][4]).toBe("Plan: add a login page.");
    await post({ audio: clip(), mediaType: "audio/webm" });
    expect(mocks.transcribe.mock.calls[1]).toHaveLength(4);
  });

  it("explains when AI is off, credits ran out, or only a local model is available", async () => {
    mocks.governed.mockResolvedValue({ ok: false, error: "workspace_ai_disabled" });
    expect(await (await post({ audio: clip(), mediaType: "audio/webm" })).json()).toEqual({ ok: false, error: "workspace_ai_disabled" });
    mocks.governed.mockResolvedValue({ ok: true, extract: vi.fn() });
    const local = await post({ audio: clip(), mediaType: "audio/webm" });
    expect(local.status).toBe(402);
    expect(await local.json()).toEqual({ ok: false, error: "dictation_needs_hosted_model" });
    mocks.governed.mockResolvedValue({ ok: true, extract: vi.fn(), transcribe: mocks.transcribe });
    mocks.transcribe.mockRejectedValue(new GovernedAiCallRefusal("workspace_ai_credit_pool_exhausted"));
    const refused = await post({ audio: clip(), mediaType: "audio/webm" });
    expect(refused.status).toBe(402);
    expect(await refused.json()).toEqual({ ok: false, error: "workspace_ai_credit_pool_exhausted" });
  });

  it("reports a provider failure without leaking details", async () => {
    mocks.transcribe.mockRejectedValue(new Error("socket hang up at 10.0.0.1"));
    const response = await post({ audio: clip(), mediaType: "audio/webm" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false, error: "dictation_failed" });
  });
});
