import { describe, expect, it } from "vitest";
import { isAgentMessageReply } from "../agentMessageStreamProtocol";

describe("continuable Agent replies", () => {
  it("accepts a plain continuable reply and rejects it beside a proposal, an issue or a non-true value", () => {
    expect(isAgentMessageReply({ reply: "Out of steps", proposal: null, continuable: true })).toBe(true);
    expect(isAgentMessageReply({ reply: "x", proposal: null, continuable: false })).toBe(false);
    expect(isAgentMessageReply({ reply: "x", proposal: null, issue: "request_failed", continuable: true })).toBe(false);
    expect(isAgentMessageReply({ reply: "x", proposal: { id: "p", toolName: "t", argsJson: {}, riskLevel: "low", status: "proposed" }, continuable: true })).toBe(false);
  });
});
