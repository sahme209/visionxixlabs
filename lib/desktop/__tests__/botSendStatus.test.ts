import { describe, expect, it } from "vitest";
import { botSendStatus, type BotSendFacts } from "../../../desktop/src/lib/botSendStatus";

const ready: BotSendFacts = { sending: false, preparingSend: false, loading: false, enabled: true, uncertain: false, checking: false, hasModel: true, blocked: false, conflict: false, busy: false };

describe("botSendStatus", () => {
  it("says ready only when Send can actually run", () => {
    expect(botSendStatus(ready)).toBe("Instruction ready");
  });
  it("never says ready while Send is disabled", () => {
    expect(botSendStatus({ ...ready, hasModel: false })).toBe("Choose an available model above to send");
    expect(botSendStatus({ ...ready, uncertain: true })).toBe("Waiting on the last send · its status is below");
    // Mac re-test 0.1.43: an old unconfirmed send held Send back and the way out was hard to find.
    expect(botSendStatus({ ...ready, uncertain: true, unconfirmed: true })).toBe("An earlier send's result is unconfirmed · press Keep record below to send again");
    expect(botSendStatus({ ...ready, blocked: true })).toBe("This task has an unconfirmed earlier send");
    expect(botSendStatus({ ...ready, conflict: true })).toBe("Changed elsewhere · reopen the runbook to send");
    expect(botSendStatus({ ...ready, enabled: false })).toBe("Draft · AI sending is not set up");
    expect(botSendStatus({ ...ready, loading: true })).toBe("Checking AI setup…");
  });
  it("puts the active step first", () => {
    expect(botSendStatus({ ...ready, sending: true, uncertain: true })).toBe("Sending…");
    expect(botSendStatus({ ...ready, preparingSend: true, hasModel: false })).toBe("Saving exact instruction…");
  });
});
