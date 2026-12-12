import { describe, expect, it } from "vitest";
import { contactSuggestion, suggestionQuery } from "../contactSuggestion";

describe("contact form suggestion", () => {
  it("asks only for messages long enough to mean something", () => {
    expect(suggestionQuery("help")).toBeNull();
    expect(suggestionQuery("  How do I   reset my password for V19?  ")).toBe("How do I reset my password for V19?");
    expect(suggestionQuery("x".repeat(1001))).toBeNull();
  });
  it("shows only confident answers", () => {
    expect(contactSuggestion({ status: "suggestions", answer: "Here are the closest", sources: [] })).toBeNull();
    expect(contactSuggestion({ status: "guarded", answer: "Don't paste secrets", sources: [] })).toBeNull();
    expect(contactSuggestion(null)).toBeNull();
  });
  it("keeps internal links, drops the contact page and shortens long answers", () => {
    const s = contactSuggestion({
      status: "answered",
      answer: "a ".repeat(400),
      sources: [{ title: "Reset", href: "/docs/reset" }, { title: "Contact", href: "/contact" }, { title: "Out", href: "https://evil.example" }],
    });
    expect(s?.links).toEqual([{ title: "Reset", href: "/docs/reset" }]);
    expect(s?.answer.length).toBeLessThanOrEqual(320);
    expect(s?.answer.endsWith("…")).toBe(true);
  });
});
