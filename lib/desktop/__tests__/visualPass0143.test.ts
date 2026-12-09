import { describe, expect, it } from "vitest";
import { shortConversationTitle } from "../../../desktop/src/views/AgentChatView";
import { auditOutcomeWords } from "../../../desktop/src/views/WelcomeView";

describe("visual pass on 0.1.43", () => {
  it("shortens long conversation titles with an ellipsis at a word", () => {
    expect(shortConversationTitle("Add a GET /health endpoint to this service and test it")).toBe("Add a GET /health endpoint to this…");
    expect(shortConversationTitle("Short title")).toBe("Short title");
    expect(shortConversationTitle("")).toBe("New conversation");
  });
  it("says audit outcomes in words, never a raw ok", () => {
    expect(auditOutcomeWords("ok")).toBe("Done");
    expect(auditOutcomeWords("rejected")).toBe("Refused");
    expect(auditOutcomeWords("unknown")).toBe("Outcome not recorded");
    expect(auditOutcomeWords("needs_review")).toBe("Needs review");
  });
});
