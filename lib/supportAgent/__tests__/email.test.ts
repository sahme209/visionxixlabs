import { describe, expect, it } from "vitest";
import { isAutomatedSender, latestReplyText, parseAddress, plainTextHtml } from "../email";

describe("support email helpers", () => {
  it("parses named and bare addresses", () => {
    expect(parseAddress('"Jane Doe" <Jane@Example.com>')).toEqual({ email: "jane@example.com", name: "Jane Doe" });
    expect(parseAddress("ops@example.com")).toEqual({ email: "ops@example.com", name: null });
    expect(parseAddress("not an address")).toBeNull();
  });
  it("keeps only the newest part of a reply", () => {
    expect(latestReplyText("Still broken.\n\nOn Mon, Dec 1, 2026 at 9:00 AM V19 Support wrote:\n> Hi there")).toBe("Still broken.");
  });
  it("never answers robots, lists or itself", () => {
    expect(isAutomatedSender("noreply@x.com", {})).toBe(true);
    expect(isAutomatedSender("a@x.com", { "Auto-Submitted": "auto-replied" })).toBe(true);
    expect(isAutomatedSender("a@x.com", { "X-V19-Support": "ai-assistant" })).toBe(true);
    expect(isAutomatedSender("a@x.com", { "List-Id": "news" })).toBe(true);
    expect(isAutomatedSender("a@x.com", {})).toBe(false);
  });
  it("renders plain text as escaped HTML", () => {
    expect(plainTextHtml("<b>hi</b>\n\nnext")).toBe("<p>&lt;b&gt;hi&lt;/b&gt;</p><p>next</p>");
  });
});
