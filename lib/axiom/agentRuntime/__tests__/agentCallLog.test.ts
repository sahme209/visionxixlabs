import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { agentCallLogRow } from "../agentCallLogRow";
import { loggedAgentCall, type AgentCallNote } from "../agentCallLog";
import { aiEngineLabel } from "@/lib/ai/aiCallPresentation";
import type { AiCallLogRepo } from "@/lib/releaseops/aiCallLogResponder";

const named = (name: string) => Object.assign(new Error("provider said: sk-secret-detail"), { name });

function repo() {
  const rows: Record<string, unknown>[] = [];
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => { rows.push(data); return { id: "c1", startedAt: new Date(0), ...data }; });
  return { rows, create, repo: { aiCallLog: { create } } as unknown as AiCallLogRepo };
}

describe("agentCallLogRow", () => {
  it("records a finished call with the lane as the feature and the provider's token counts", () => {
    expect(agentCallLogRow({ organizationId: "org1", lane: "agent_chat_own_key", model: "anthropic/claude-sonnet-5.5", latencyMs: 6123.4,
      outcome: { ok: true, usage: { promptTokens: 900, completionTokens: 100 } } })).toEqual({
      organizationId: "org1", engineName: "agent_chat_own_key", model: "anthropic/claude-sonnet-5.5", outcome: "ok", errorMessage: null,
      latencyMs: 6123, promptTokens: 900, completionTokens: 100, totalTokens: 1000,
    });
  });

  it("says tokens were not reported rather than inventing zeroes", () => {
    const row = agentCallLogRow({ organizationId: "org1", lane: "agent_chat", model: null, latencyMs: 10, outcome: { ok: true, usage: undefined } });
    expect(row).toMatchObject({ promptTokens: null, completionTokens: null, totalTokens: null });
  });

  it("leaves out a person's Stop and a refusal before the call", () => {
    for (const name of ["AbortError", "GovernedAiCallRefusal"]) {
      expect(agentCallLogRow({ organizationId: "org1", lane: "agent_chat", model: "m", latencyMs: 5, outcome: { ok: false, error: named(name) } })).toBeNull();
    }
  });

  it("records a model failure with fixed wording, never the provider's text", () => {
    const row = agentCallLogRow({ organizationId: "org1", lane: "agent_chat", model: "m", latencyMs: 5, outcome: { ok: false, error: named("AgentStreamInterrupted") } });
    expect(row).toMatchObject({ outcome: "error", errorMessage: "The model call did not finish" });
    expect(JSON.stringify(row)).not.toContain("sk-secret-detail");
    expect(agentCallLogRow({ organizationId: "org1", lane: "agent_chat", model: "m", latencyMs: 5, outcome: { ok: false, error: named("AccountedDecisionMalformed") } }))
      .toMatchObject({ errorMessage: "The model's answer could not be read" });
  });
});

describe("loggedAgentCall", () => {
  it("writes one row for a finished call, with the lane and model set during the call", async () => {
    const r = repo();
    const note: AgentCallNote = { lane: "agent_chat", model: null, sent: false };
    let t = 1000;
    const result = await loggedAgentCall("org1", note, async () => {
      note.lane = "agent_chat_own_key"; note.model = "anthropic/claude-sonnet-5.5"; note.sent = true; t = 7000;
      return { data: { a: 1 }, usage: { promptTokens: 5, completionTokens: 7, totalTokens: 12 } };
    }, { repo: r.repo, now: () => t });
    expect(result.data).toEqual({ a: 1 });
    expect(r.rows).toEqual([expect.objectContaining({ engineName: "agent_chat_own_key", model: "anthropic/claude-sonnet-5.5", outcome: "ok", latencyMs: 6000, totalTokens: 12 })]);
  });

  it("rethrows the same error and logs it only when the request had left for the model", async () => {
    const r = repo();
    const before = named("AgentStreamInterrupted");
    await expect(loggedAgentCall("org1", { lane: "agent_chat", model: null, sent: false }, async () => { throw before; }, { repo: r.repo })).rejects.toBe(before);
    expect(r.rows).toHaveLength(0);
    const note: AgentCallNote = { lane: "agent_chat", model: "m", sent: false };
    const after = named("AgentStreamInterrupted");
    await expect(loggedAgentCall("org1", note, async () => { note.sent = true; throw after; }, { repo: r.repo })).rejects.toBe(after);
    expect(r.rows).toEqual([expect.objectContaining({ outcome: "error" })]);
  });

  it("returns the answer when the log cannot be written", async () => {
    const failing = { aiCallLog: { create: vi.fn(async () => { throw new Error("db down"); }) } } as unknown as AiCallLogRepo;
    await expect(loggedAgentCall("org1", { lane: "agent_chat", model: "m", sent: true }, async () => ({ data: 1 }), { repo: failing })).resolves.toEqual({ data: 1 });
  });
});

describe("AI call log labels", () => {
  it("names the three Agent lanes in plain words", () => {
    expect(aiEngineLabel("agent_chat")).toBe("Agent");
    expect(aiEngineLabel("agent_chat_own_key")).toBe("Agent on your own Anthropic key");
    expect(aiEngineLabel("agent_chat_starter")).toBe("Agent on free starter actions");
  });
});
